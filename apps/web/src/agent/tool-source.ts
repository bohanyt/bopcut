// What the optional tools (voice separation, subject cutout) read and how their failures read: a file
// under AGENT_FILES_ROOT, or a project's stored media named by its ID or its name in the media bin.
import { promises as fs } from "node:fs";
import path from "node:path";
import { projectDir, storedMediaFile } from "@/services/storage/server/files";
import { fileInside } from "./inside";

const MEDIA_ID = /^[\w-]{1,128}$/;
const PROJECT_ID = /^[a-zA-Z0-9_-]{1,128}$/;

/** A file under AGENT_FILES_ROOT (`file`), or a project's stored media (`projectId` with `media`). */
export type ToolSource = { file?: string; projectId?: string; media?: string };

/** Exactly one of a file and a project's media. */
export function hasOneSource(input: ToolSource): boolean {
	return (input.file === undefined) !== (input.media === undefined) && (input.media === undefined || input.projectId !== undefined);
}

/** The stored file and track of a project's media, named by its ID or its name in the media bin. */
async function projectMedia(projectId: string, media: string) {
	if (!PROJECT_ID.test(projectId)) throw new Error("Pass a valid project ID.");
	const byId = MEDIA_ID.test(media) ? await storedMediaFile(projectId, media) : null;
	if (byId) return { ...byId, label: media };
	const folder = path.join(projectDir(projectId), "media", "_metadata");
	const entries = await fs.readdir(folder).catch(() => null);
	if (!entries) throw new Error("No such project, or it has no media.");
	const named: string[] = [];
	for (const entry of entries) {
		if (!entry.endsWith(".json")) continue;
		const meta = await fs.readFile(path.join(folder, entry), "utf8").then((text) => JSON.parse(text) as { name?: unknown }, () => null);
		if (meta?.name === media) named.push(entry.slice(0, -".json".length));
	}
	if (named.length > 1) throw new Error(`${named.length} media are named ${media}: pass one of their IDs (${named.join(", ")}).`);
	const stored = named.length && MEDIA_ID.test(named[0]) ? await storedMediaFile(projectId, named[0]) : null;
	if (!stored) throw new Error(`The project has no stored media named ${media}.`);
	return { ...stored, label: media };
}

/** The file to read, the audio track it is heard on, and how answers name it. */
export async function toolSourceFile(input: ToolSource, filesRoot: string): Promise<{ file: string; audioTrack: number; label: string }> {
	if (input.file !== undefined) {
		const file = await fileInside(filesRoot, input.file);
		if (!file) throw new Error(`No file at ${input.file} under AGENT_FILES_ROOT.`);
		return { file, audioTrack: 0, label: input.file };
	}
	return projectMedia(input.projectId!, input.media!);
}

export async function exists(file: string) {
	return fs.lstat(file).then(() => true, () => false);
}

/** A tool's failure in a line: not found (check `setting`), or the end of what it printed. */
export function toolFailure(tool: string, error: unknown, what: string, setting: string): Error {
	const e = error as NodeJS.ErrnoException & { stderr?: string };
	if (e.code === "ENOENT") return new Error(`The ${what} was not found: ${tool}. Check ${setting}.`);
	const lines = (e.stderr || e.message || "").trim().split(/\r?\n/).filter((line) => line.trim());
	return new Error(`The ${what} failed: ${lines.slice(-3).join(" ") || "no message"}`);
}
