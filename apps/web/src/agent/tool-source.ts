// What the optional tools (voice separation, subject cutout) read and how their failures read: a file
// under AGENT_FILES_ROOT, or a project's stored media named by its ID or its name in the media bin.
import { promises as fs } from "node:fs";
import path from "node:path";
import { Cancelled } from "@/retrieval/jobs";
import type { Runner } from "@/retrieval/server";
import { projectDir, storedMediaFile } from "@/services/storage/server/files";
import { parseSourceWords, type SourceWord } from "@/media/words";
import { fileInside } from "./inside";

const MEDIA_ID = /^[\w-]{1,128}$/;
const PROJECT_ID = /^[a-zA-Z0-9_-]{1,128}$/;

/** A file under AGENT_FILES_ROOT (`file`), or a project's stored media (`projectId` with `media`). */
export type ToolSource = { file?: string; projectId?: string; media?: string };

/** Exactly one of a file and a project's media. */
export function hasOneSource(input: ToolSource): boolean {
	return (input.file === undefined) !== (input.media === undefined) && (input.media === undefined || input.projectId !== undefined);
}

/** The words stored with a project's media, if any. */
const storedWords = (projectId: string, id: string) => fs.readFile(path.join(projectDir(projectId), "media", "_metadata", `${id}.json`), "utf8")
	.then((text) => parseSourceWords((JSON.parse(text) as { words?: unknown }).words) ?? undefined, () => undefined);

/** The name a project's media has in the media bin; undefined for one that has none. */
export const mediaName = (projectId: string, id: string): Promise<string | undefined> => (!PROJECT_ID.test(projectId) || !MEDIA_ID.test(id) ? Promise.resolve(undefined)
	: fs.readFile(path.join(projectDir(projectId), "media", "_metadata", `${id}.json`), "utf8").then((text) => {
		const { name } = JSON.parse(text) as { name?: unknown };
		return typeof name === "string" && name ? name : undefined;
	}).catch(() => undefined));

/** The stored file and track of a project's media, named by its ID or its name in the media bin. */
async function projectMedia(projectId: string, media: string) {
	if (!PROJECT_ID.test(projectId)) throw new Error("Pass a valid project ID.");
	const byId = MEDIA_ID.test(media) ? await storedMediaFile(projectId, media) : null;
	if (byId) return { ...byId, label: media, words: await storedWords(projectId, media) };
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
	return { ...stored, label: media, words: await storedWords(projectId, named[0]) };
}

/** The file to read, the audio track it is heard on, how answers name it, and the words stored with a project's media. */
export async function toolSourceFile(input: ToolSource, filesRoot: string): Promise<{ file: string; audioTrack: number; label: string; words?: SourceWord[] }> {
	if (input.file !== undefined) {
		const file = await fileInside(filesRoot, input.file).catch(() => null);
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

export type Probed = { width: number; height: number; seconds: number | null; still: boolean };

/** A file's picture size, its length, and whether it is a still picture; null when it has no picture. */
export async function probePicture(ffprobe: string[], file: string, runner: Runner, signal: AbortSignal, filesRoot: string): Promise<Probed | null> {
	const stat = await fs.stat(file).catch(() => null);
	if (!stat?.isFile() || stat.size === 0) return null;
	let stdout: string;
	try {
		({ stdout } = await runner(ffprobe[0], [...ffprobe.slice(1), "-v", "error", "-select_streams", "v:0",
			"-show_entries", "stream=width,height,duration:format=duration,format_name", "-of", "json", file], signal, filesRoot));
	} catch (error) {
		if (error instanceof Cancelled || signal.aborted) throw error;
		if ((error as NodeJS.ErrnoException).code === "ENOENT") throw toolFailure(ffprobe[0], error, "ffprobe", "BOPENCUT_FFPROBE");
		return null;
	}
	let info: { streams?: { width?: number; height?: number; duration?: string }[]; format?: { duration?: string; format_name?: string } };
	try {
		info = JSON.parse(stdout);
	} catch {
		return null;
	}
	const stream = info.streams?.[0];
	if (!stream?.width || !stream.height) return null;
	// ffmpeg reads a still picture through an image demuxer: png_pipe, jpeg_pipe, webp_pipe, image2…
	const still = /(^|,)(image2|\w+_pipe)(,|$)/.test(info.format?.format_name ?? "");
	const seconds = Number(stream.duration ?? info.format?.duration);
	return { width: stream.width, height: stream.height, seconds: !still && seconds > 0 ? seconds : null, still };
}
