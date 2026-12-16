// What goes between bopcut and Blender lies in a session's folder: its session.json, which a save finds also after
// the server was started again, and the models (save-<number>.glb). Both programs run on this computer.
import { randomBytes, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { atomicWrite } from "@/services/storage/server/files";

/** A clip's model opened in Blender. `mediaIds`: the clip's media as it was opened, then each save that replaced it, oldest first. */
export type ModelSession = { id: string; token: string; projectId: string; mediaIds: string[]; saves: number; url: string; model: string; export: string };
/** A scene Blender's add-on sends to a project. */
export type SceneSession = { id: string; token: string; projectId: string; scene: true };
type Session = ModelSession | SceneSession;

const SESSION_ID = /^[0-9a-f-]{36}$/;
/** Folders of sessions not used for this long are removed when another one starts. */
const KEEP_MS = 30 * 24 * 3600 * 1000;
export const sessionsRoot = () => path.join(os.tmpdir(), "bopcut-blender");
export const answer = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

async function removeOldSessions(root: string) {
	for (const name of await fs.readdir(root).catch(() => [])) {
		const folder = path.join(root, name);
		const used = await fs.stat(path.join(folder, "session.json")).catch(() => fs.stat(folder).catch(() => null));
		if (used && Date.now() - used.mtimeMs > KEEP_MS) await fs.rm(folder, { recursive: true, force: true }).catch(() => {});
	}
}

/** A new session's id, the secret its saves carry, and its folder (made, and only this user's). */
export async function startSession(root: string) {
	await removeOldSessions(root);
	const id = randomUUID(), folder = path.join(root, id);
	await fs.mkdir(folder, { recursive: true, mode: 0o700 });
	return { id, token: randomBytes(24).toString("hex"), folder };
}

export async function readSession(root: string, id: unknown): Promise<{ folder: string; session: Session } | null> {
	if (typeof id !== "string" || !SESSION_ID.test(id)) return null;
	const folder = path.join(root, id);
	const session = await fs.readFile(path.join(folder, "session.json"), "utf8").then((text) => JSON.parse(text) as Session, () => null);
	return session && { folder, session };
}
export const writeSession = (folder: string, session: Session) => atomicWrite(path.join(folder, "session.json"), JSON.stringify(session));
export const saveFile = (folder: string, save: number) => path.join(folder, `save-${save}.glb`);
