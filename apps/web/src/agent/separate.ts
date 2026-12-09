// Voice isolation through an optional separation tool the person installs (BOPENCUT_SEPARATE). bopcut
// ships no model. ffmpeg cuts the chosen range of a file to a WAV (the track the file is heard on), the
// command splits it into the voice and the rest of the sound (game, music, room) as two WAVs of the same
// length, and both are saved under AGENT_FILES_ROOT/separated/, lined up with the range: second 0 of each
// is the range's start.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Cancelled } from "@/retrieval/jobs";
import { runProcess, withToolScratch } from "@/retrieval/process";
import { commandFromSetting, type Runner, toolsFromEnv } from "@/retrieval/server";
import { projectDir, renameWithRetry, storedMediaFile } from "@/services/storage/server/files";
import { fileInside } from "./inside";
import { agentFilesFolder, relativeOut, wavDuration } from "./voice";

export const separateName = /^[\w-]{1,64}$/;
/** The longest range one run separates (a WAV keeps its size in 32 bits; long takes go in parts). */
export const MAX_SEPARATE_SECONDS = 3 * 60 * 60;
/** How far the two parts' lengths may be from the range's before they would not line up. */
export const SEPARATE_LENGTH_SLACK = 0.1;
const MEDIA_ID = /^[\w-]{1,128}$/;
const PROJECT_ID = /^[a-zA-Z0-9_-]{1,128}$/;

export type SeparateInput = {
	/** Names the two files: separated/<name>.voice.wav and separated/<name>.background.wav. */
	name: string;
	/** A file under AGENT_FILES_ROOT, or a project's stored media (by name or ID). */
	file?: string;
	projectId?: string;
	media?: string;
	/** Source seconds of the range (default: the whole file). */
	start?: number;
	end?: number;
	replace: boolean;
};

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

async function exists(file: string) {
	return fs.lstat(file).then(() => true, () => false);
}

/** A WAV's length from its header, or null when the file is missing, empty or no WAV. */
async function wavSeconds(file: string): Promise<number | null> {
	const stat = await fs.stat(file).catch(() => null);
	if (!stat?.isFile() || stat.size === 0) return null;
	const handle = await fs.open(file, "r");
	try {
		const header = new Uint8Array(Math.min(stat.size, 1024 * 1024));
		await handle.read(header, 0, header.length, 0);
		return wavDuration(header, stat.size);
	} finally {
		await handle.close();
	}
}

function failure(tool: string, error: unknown, what: string, setting: string): Error {
	const e = error as NodeJS.ErrnoException & { stderr?: string };
	if (e.code === "ENOENT") return new Error(`The ${what} was not found: ${tool}. Check ${setting}.`);
	const lines = (e.stderr || e.message || "").trim().split(/\r?\n/).filter((line) => line.trim());
	return new Error(`The ${what} failed: ${lines.slice(-3).join(" ") || "no message"}`);
}

/**
 * Splits the voice from the rest of the sound in a range of a file with the configured command
 * (BOPENCUT_SEPARATE), called as `<BOPENCUT_SEPARATE> --in IN.wav --voice VOICE.wav --background BACKGROUND.wav`.
 * A failed, cancelled or timed-out run leaves earlier files of the same name as they were.
 */
export async function separateCommand(input: SeparateInput, filesRoot: string, signal: AbortSignal, {
	setting = process.env.BOPENCUT_SEPARATE, runner = runProcess, ffmpeg = toolsFromEnv().ffmpeg,
}: { setting?: string; runner?: Runner; ffmpeg?: string[] } = {}) {
	if (!separateName.test(input.name)) throw new Error("Pass --name with 1-64 letters, digits, - or _.");
	const tool = setting?.trim() ? commandFromSetting(setting, "") : [];
	if (!tool[0]) throw new Error("Set BOPENCUT_SEPARATE to a voice separation command first (see AGENT.md, voice isolation).");
	if ((input.file === undefined) === (input.media === undefined) || (input.media !== undefined && input.projectId === undefined)) {
		throw new Error("Pass a file under AGENT_FILES_ROOT (--file), or a project's media (--project-id with --media).");
	}
	const start = input.start ?? 0;
	if (!(Number.isFinite(start) && start >= 0) || (input.end !== undefined && !(Number.isFinite(input.end) && input.end > start))) {
		throw new Error("Pass --start from 0 and an --end after it, in seconds of the source.");
	}
	if (input.end !== undefined && input.end - start > MAX_SEPARATE_SECONDS) throw new Error(`Separate at most ${MAX_SEPARATE_SECONDS / 3600} hours at a time: pass --start and --end.`);

	let source: { file: string; audioTrack: number; label: string };
	if (input.file !== undefined) {
		const file = await fileInside(filesRoot, input.file);
		if (!file) throw new Error(`No file at ${input.file} under AGENT_FILES_ROOT.`);
		source = { file, audioTrack: 0, label: input.file };
	} else source = await projectMedia(input.projectId!, input.media!);

	const { base, folder } = await agentFilesFolder(filesRoot, "separated");
	const targets = { voice: path.join(folder, `${input.name}.voice.wav`), background: path.join(folder, `${input.name}.background.wav`) };
	if (!input.replace && (await exists(targets.voice) || await exists(targets.background))) {
		throw new Error(`separated/${input.name} already exists. Pass --replace to make it again, or choose another --name.`);
	}

	return withToolScratch(signal, filesRoot, async (scratch, active) => {
		const range = path.join(scratch, "in.wav");
		const out = { voice: path.join(scratch, "voice.wav"), background: path.join(scratch, "background.wav") };
		const length = input.end === undefined ? MAX_SEPARATE_SECONDS : input.end - start;
		try {
			await runner(ffmpeg[0], [...ffmpeg.slice(1), "-nostdin", "-hide_banner", "-loglevel", "error", "-ss", String(start), "-i", source.file,
				"-t", String(length), "-map", `0:a:${source.audioTrack}`, "-vn", "-c:a", "pcm_s16le", "-y", range], active, filesRoot);
		} catch (error) {
			if (error instanceof Cancelled || active.aborted) throw error;
			throw failure(ffmpeg[0], error, "ffmpeg run that reads the range", "BOPENCUT_FFMPEG");
		}
		const seconds = await wavSeconds(range);
		if (!seconds) throw new Error(`No sound in ${source.label}${input.start !== undefined || input.end !== undefined ? " in that range" : ""}.`);
		if (input.end === undefined && seconds >= MAX_SEPARATE_SECONDS - 1) throw new Error(`Separate at most ${MAX_SEPARATE_SECONDS / 3600} hours at a time: pass --start and --end.`);
		try {
			await runner(tool[0], [...tool.slice(1), "--in", range, "--voice", out.voice, "--background", out.background], active, filesRoot);
		} catch (error) {
			if (error instanceof Cancelled || active.aborted) throw error;
			throw failure(tool[0], error, "voice separation command", "BOPENCUT_SEPARATE");
		}
		for (const part of ["voice", "background"] as const) {
			const made = await wavSeconds(out[part]);
			if (made === null) throw new Error(`The voice separation command finished without writing a WAV file to --${part}.`);
			if (Math.abs(made - seconds) > SEPARATE_LENGTH_SLACK) {
				throw new Error(`The voice separation command wrote ${Math.round(made * 100) / 100} s of ${part} for ${Math.round(seconds * 100) / 100} s of sound: the parts would not line up with the source.`);
			}
		}
		// Into the files root only now, so a failed or cancelled run leaves the earlier files in place.
		const staged = { voice: `${targets.voice}.${randomUUID()}.tmp`, background: `${targets.background}.${randomUUID()}.tmp` };
		try {
			await fs.copyFile(out.voice, staged.voice);
			await fs.copyFile(out.background, staged.background);
			await renameWithRetry(staged.voice, targets.voice, active);
			await renameWithRetry(staged.background, targets.background, active);
		} finally {
			await fs.rm(staged.voice, { force: true });
			await fs.rm(staged.background, { force: true });
		}
		const voice = relativeOut(base, targets.voice), background = relativeOut(base, targets.background);
		const round = (value: number) => Math.round(value * 1000) / 1000;
		return {
			voice, background,
			source: source.label, start: round(start), end: round(start + seconds), duration: round(seconds),
			assets: {
				voice: { path: voice, type: "audio" as const, name: `${input.name} voice` },
				background: { path: background, type: "audio" as const, name: `${input.name} background` },
			},
		};
	});
}
