// Open in Blender: the editor's server starts Blender on this computer with a copy of a 3D clip's model and a
// small script (blender-script.ts). Save to bopcut there exports a GLB into the session's folder and tells the
// server, which checks it and tells the project's tab on the stream it holds; the tab imports it and its clips
// show it (editing/open-in-blender.ts). A session is a folder with its session.json, so a save also works
// after the server was started again. Only for a browser on the server's own computer.
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, promises as fs, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { modelFormat } from "@/media/media-utils";
import { commandFromSetting } from "@/retrieval/server";
import { atomicWrite, renameWithRetry, storedMediaFile, streamMediaFile } from "@/services/storage/server/files";
import { BLENDER_SCRIPT } from "./blender-script";
import { readMadeModel } from "./model-tool";
import { isForeignOrigin, isOnThisMachine } from "./origin";
import { readJsonLimited, TOO_LARGE } from "./request-body";
import { tellOneTab } from "./wake-server";

/** `mediaIds`: the clip's media as it was opened, then each save that replaced it, oldest first. */
type Session = { id: string; token: string; projectId: string; mediaIds: string[]; saves: number; url: string; model: string; export: string };
/** The event a save sends the project's tab. */
export type BlenderSave = { session: string; save: number; mediaIds: string[] };

const ID = /^[\w-]{1,128}$/;
const SESSION_ID = /^[0-9a-f-]{36}$/;
/** Folders of sessions not saved for this long are removed when another model is opened. */
const KEEP_MS = 30 * 24 * 3600 * 1000;
const sessionsRoot = () => path.join(os.tmpdir(), "bopcut-blender");

type Look = { setting?: string; platform?: NodeJS.Platform; env?: Record<string, string | undefined>; exists?: (file: string) => boolean; list?: (folder: string) => string[] };

/** The command that starts Blender: BOPENCUT_BLENDER, or where it is usually installed (the newest); null when there is none. */
export function findBlender({ setting = process.env.BOPENCUT_BLENDER, platform = process.platform, env = process.env, exists = existsSync, list = readdirSync }: Look = {}): string[] | null {
	if (setting?.trim()) return commandFromSetting(setting, "", exists);
	const { join } = platform === "win32" ? path.win32 : path.posix;
	const places: string[] = [];
	if (platform === "win32") {
		const installed = join(env.ProgramFiles ?? "C:\\Program Files", "Blender Foundation");
		let folders: string[] = [];
		try {
			folders = list(installed).sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
		} catch {
			// Not installed there.
		}
		// The launcher starts Blender without a console window.
		places.push(...folders.flatMap((folder) => ["blender-launcher.exe", "blender.exe"].map((name) => join(installed, folder, name))),
			join(env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Steam", "steamapps", "common", "Blender", "blender.exe"));
	} else if (platform === "darwin") {
		places.push("/Applications/Blender.app/Contents/MacOS/Blender", join(env.HOME ?? "/", "Applications/Blender.app/Contents/MacOS/Blender"));
	}
	const name = platform === "win32" ? "blender.exe" : "blender";
	places.push(...(env.PATH ?? "").split(platform === "win32" ? ";" : ":").filter(Boolean).map((folder) => join(folder, name)));
	const found = places.find((file) => exists(file));
	return found ? [found] : null;
}

/** Starts a program that goes on without this server; rejects when it could not start. */
function startProgram(command: string[], args: string[]): Promise<void> {
	return new Promise((resolve, reject) => {
		const child = spawn(command[0], [...command.slice(1), ...args], { detached: process.platform !== "win32", windowsHide: true, stdio: "ignore" });
		child.once("error", reject);
		child.once("spawn", () => {
			child.unref();
			resolve();
		});
	});
}

async function removeOldSessions(root: string) {
	for (const name of await fs.readdir(root).catch(() => [])) {
		const folder = path.join(root, name);
		const used = await fs.stat(path.join(folder, "session.json")).catch(() => fs.stat(folder).catch(() => null));
		if (used && Date.now() - used.mtimeMs > KEEP_MS) await fs.rm(folder, { recursive: true, force: true }).catch(() => {});
	}
}

async function readSession(root: string, id: unknown): Promise<{ folder: string; session: Session } | null> {
	if (typeof id !== "string" || !SESSION_ID.test(id)) return null;
	const folder = path.join(root, id);
	const session = await fs.readFile(path.join(folder, "session.json"), "utf8").then((text) => JSON.parse(text) as Session, () => null);
	return session && { folder, session };
}
const writeSession = (folder: string, session: Session) => atomicWrite(path.join(folder, "session.json"), JSON.stringify(session));
const saveFile = (folder: string, save: number) => path.join(folder, `save-${save}.glb`);

type Options = { root?: string; blender?: string[] | null; start?: typeof startProgram };
const answer = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

/**
 * `GET /api/agent/blender` says whether a 3D clip can be opened in Blender here, and `GET …/file` reads a save.
 * `POST` opens a project's media (`{projectId, mediaId}`); Blender's script posts `…/save`, and the tab
 * `…/replaced` once its clips show the save (so the next one replaces that).
 */
export async function handleBlender(req: Request, action: string | undefined, { root = sessionsRoot(), blender = findBlender(), start = startProgram }: Options = {}): Promise<Response> {
	if (isForeignOrigin(req)) return answer({ error: "Requests must come from the editor itself" }, 403);
	const here = isOnThisMachine(req);
	if (req.method === "GET" && !action) return answer({ available: here && !!blender });
	if (!here) return answer({ error: "Blender can only be used from the computer bopcut runs on." }, 403);
	if (req.method === "GET") {
		const params = new URL(req.url).searchParams;
		const found = action === "file" ? await readSession(root, params.get("session")) : null;
		const save = Number(params.get("save"));
		if (!found || !Number.isInteger(save) || save < 1) return answer({ error: "No such save." }, 404);
		return streamMediaFile(saveFile(found.folder, save), "model/gltf-binary", req.headers.get("range"), req.signal);
	}
	// A few short fields.
	const read = await readJsonLimited(req, 64 * 1024);
	const body = (read !== TOO_LARGE && read && typeof read === "object" ? read : {}) as Record<string, unknown>;
	if (!action) return open(req, body, { root, blender, start });
	const found = await readSession(root, body.session);
	if (!found) return answer({ error: "bopcut no longer knows this model. Open the clip in Blender again." }, 404);
	if (action === "save") return takeSave({ root, ...found }, body.token);
	if (action === "replaced" && typeof body.mediaId === "string" && ID.test(body.mediaId)) {
		const { folder, session } = found;
		await writeSession(folder, { ...session, mediaIds: [...session.mediaIds.filter((id) => id !== body.mediaId), body.mediaId] });
		return answer({ ok: true });
	}
	return answer({ error: "Not found" }, 404);
}

async function open(req: Request, { projectId, mediaId }: Record<string, unknown>, { root, blender, start }: Required<Options>) {
	if (typeof projectId !== "string" || !ID.test(projectId) || typeof mediaId !== "string" || !ID.test(mediaId)) return answer({ error: "Pass projectId and mediaId." }, 400);
	if (!blender) return answer({ error: "Blender was not found. Install it, or set BOPENCUT_BLENDER to its program." }, 400);
	const stored = await storedMediaFile(projectId, mediaId);
	if (!stored) return answer({ error: "The project has no such media." }, 404);
	if (!modelFormat(stored.file)) return answer({ error: "This is not a 3D model." }, 400);
	await removeOldSessions(root);
	const id = randomUUID(), folder = path.join(root, id);
	await fs.mkdir(folder, { recursive: true, mode: 0o700 });
	const extension = path.extname(stored.file).toLowerCase();
	// Blender names an STL's or PLY's mesh after its file; here its part is called Model (model3d/formats.ts).
	const model = path.join(folder, `Model${extension === ".vrm" ? ".glb" : extension}`), script = path.join(folder, "bopcut_blender.py");
	const url = new URL(req.url);
	await fs.copyFile(stored.file, model);
	await fs.writeFile(script, BLENDER_SCRIPT);
	await writeSession(folder, {
		id, token: randomBytes(24).toString("hex"), projectId, mediaIds: [mediaId], saves: 0,
		url: `${url.protocol}//${req.headers.get("host") ?? url.host}/api/agent/blender/save`, model, export: path.join(folder, "export.glb"),
	});
	try {
		await start(blender, ["--python", script, "--", path.join(folder, "session.json")]);
	} catch (error) {
		await fs.rm(folder, { recursive: true, force: true }).catch(() => {});
		return answer({ error: `Blender could not be started (${blender[0]}): ${error instanceof Error ? error.message : String(error)}` }, 400);
	}
	return answer({ session: id });
}

/** A save from Blender's script: checked as an import checks it, then one tab of the project is told. Its errors are read in Blender. */
async function takeSave({ root, folder, session: { id, token: expected } }: { root: string; folder: string; session: Session }, token: unknown) {
	if (token !== expected) return answer({ error: "This save is not from a model bopcut opened." }, 403);
	const made = path.join(folder, "export.glb");
	try {
		await readMadeModel(made, "Blender export");
	} catch (error) {
		return answer({ error: error instanceof Error ? error.message : String(error) }, 400);
	}
	// Read again: a tab may have answered an earlier save meanwhile.
	const session = (await readSession(root, id))!.session;
	// Under its own name, so the next save does not change the one a tab is reading.
	const save = session.saves + 1;
	await renameWithRetry(made, saveFile(folder, save));
	await writeSession(folder, { ...session, saves: save });
	await fs.rm(saveFile(folder, save - 2), { force: true });
	const told = tellOneTab({ projectId: session.projectId, event: "blender", data: { session: session.id, save, mediaIds: session.mediaIds } satisfies BlenderSave });
	return told ? answer({ ok: true }) : answer({ error: "Open the project in bopcut to edit it, then save again." }, 409);
}
