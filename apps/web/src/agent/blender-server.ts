// Open in Blender: the editor's server starts Blender on this computer with a copy of a 3D clip's model and a
// small script (blender-script.ts). Save to bopcut there exports a GLB into the session's folder and tells the
// server, which checks it and tells the project's tab on the stream it holds; the tab imports it and its clips
// show it (editing/open-in-blender.ts). Only for a browser on the server's own computer.
import { spawn } from "node:child_process";
import { existsSync, promises as fs, readdirSync } from "node:fs";
import path from "node:path";
import { modelFormat } from "@/media/media-utils";
import { commandFromSetting } from "@/retrieval/server";
import { renameWithRetry, storedMediaFile, streamMediaFile } from "@/services/storage/server/files";
import { openScene, sceneTaken, takeScene } from "./blender-scene-server";
import { BLENDER_SCRIPT } from "./blender-script";
import { answer, type ModelSession, readSession, saveFile, sessionsRoot, startSession, writeSession } from "./blender-sessions";
import { readMadeModel } from "./model-tool";
import { isForeignOrigin, isOnThisMachine } from "./origin";
import { readJsonLimited, TOO_LARGE } from "./request-body";
import { tellOneTab } from "./wake-server";

/** The event a save sends the project's tab. */
export type BlenderSave = { session: string; save: number; mediaIds: string[] };

const ID = /^[\w-]{1,128}$/;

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

type Options = { root?: string; blender?: string[] | null; start?: typeof startProgram };

/**
 * `GET /api/agent/blender` says whether a 3D clip can be opened in Blender here, and `GET …/file` reads a save.
 * `POST` opens a project's media (`{projectId, mediaId}`); Blender's script posts `…/save`, and the tab
 * `…/replaced` once its clips show the save (so the next one replaces that). Blender's add-on posts `…/scene`
 * and `…/send`, and the tab `…/taken` (agent/blender-scene-server.ts).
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
	// A few short fields, but a camera that moves is sent frame by frame.
	const read = await readJsonLimited(req, action === "send" ? 16 * 1024 ** 2 : 64 * 1024);
	const body = (read !== TOO_LARGE && read && typeof read === "object" ? read : {}) as Record<string, unknown>;
	if (!action) return open(req, body, { root, blender, start });
	if (action === "scene") return openScene(root);
	if (action === "send") return takeScene(root, body);
	if (action === "taken") return sceneTaken(root, body);
	const found = await readSession(root, body.session);
	if (!found || "scene" in found.session) return answer({ error: "bopcut no longer knows this model. Open the clip in Blender again." }, 404);
	const { folder, session } = found;
	if (action === "save") return takeSave({ root, folder, session }, body.token);
	if (action === "replaced" && typeof body.mediaId === "string" && ID.test(body.mediaId)) {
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
	const { id, token, folder } = await startSession(root);
	const extension = path.extname(stored.file).toLowerCase();
	// Blender names an STL's or PLY's mesh after its file; here its part is called Model (model3d/formats.ts).
	const model = path.join(folder, `Model${extension === ".vrm" ? ".glb" : extension}`), script = path.join(folder, "bopcut_blender.py");
	const url = new URL(req.url);
	await fs.copyFile(stored.file, model);
	await fs.writeFile(script, BLENDER_SCRIPT);
	await writeSession(folder, {
		id, token, projectId, mediaIds: [mediaId], saves: 0,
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
async function takeSave({ root, folder, session: { id, token: expected } }: { root: string; folder: string; session: ModelSession }, token: unknown) {
	if (token !== expected) return answer({ error: "This save is not from a model bopcut opened." }, 403);
	const made = path.join(folder, "export.glb");
	try {
		await readMadeModel(made, "Blender export");
	} catch (error) {
		return answer({ error: error instanceof Error ? error.message : String(error) }, 400);
	}
	// Read again: a tab may have answered an earlier save meanwhile.
	const session = (await readSession(root, id))!.session as ModelSession;
	// Under its own name, so the next save does not change the one a tab is reading.
	const save = session.saves + 1;
	await renameWithRetry(made, saveFile(folder, save));
	await writeSession(folder, { ...session, saves: save });
	await fs.rm(saveFile(folder, save - 2), { force: true });
	const told = tellOneTab({ projectId: session.projectId, event: "blender", data: { session: session.id, save, mediaIds: session.mediaIds } satisfies BlenderSave });
	return told ? answer({ ok: true }) : answer({ error: "Open the project in bopcut to edit it, then save again." }, 409);
}
