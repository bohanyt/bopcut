// Voice isolation. Without a separation tool, bopcut learns the music where nobody speaks (see pause-separate);
// a model the person installs (BOPENCUT_SEPARATE) parts them cleaner. bopcut ships none. ffmpeg cuts the chosen range of a file to a WAV (the track the file is heard on), the
// command or bopcut splits it into the voice and the rest of the sound (game, music, room) as two WAVs of the same
// length, and both are saved under AGENT_FILES_ROOT/separated/, lined up with the range: second 0 of each
// is the range's start.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Cancelled } from "@/retrieval/jobs";
import { runHeavyTool, withToolScratch } from "@/retrieval/process";
import { commandFromSetting, type Runner, toolsFromEnv } from "@/retrieval/server";
import { renameWithRetry } from "@/services/storage/server/files";
import { NEEDS_PROJECT, NEEDS_WORDS, separateByPauses } from "./pause-separate-server";
import type { ListenTo } from "./sound-map-server";
import { exists, hasOneSource, toolFailure, toolSourceFile } from "./tool-source";
import { agentFilesFolder, relativeOut, wavDuration } from "./voice";

export const separateName = /^[\w-]{1,64}$/;
/** The longest range one run separates (a WAV keeps its size in 32 bits; long takes go in parts). */
export const MAX_SEPARATE_SECONDS = 3 * 60 * 60;
/** How far the two parts' lengths may be from the range's before they would not line up. */
export const SEPARATE_LENGTH_SLACK = 0.1;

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

/**
 * Splits the voice from the rest of the sound in a range of a file with the configured command
 * (BOPENCUT_SEPARATE), called as `<BOPENCUT_SEPARATE> --in IN.wav --voice VOICE.wav --background BACKGROUND.wav`,
 * or without one by its pauses, for a project's media whose words are stored.
 * A failed, cancelled or timed-out run leaves earlier files of the same name as they were.
 */
export async function separateCommand(input: SeparateInput, filesRoot: string, signal: AbortSignal, {
	setting = process.env.BOPENCUT_SEPARATE, runner = runHeavyTool, ffmpeg = toolsFromEnv().ffmpeg, listen,
}: { setting?: string; runner?: Runner; ffmpeg?: string[]; listen?: ListenTo } = {}) {
	if (!separateName.test(input.name)) throw new Error("Pass --name with 1-64 letters, digits, - or _.");
	const tool = setting?.trim() ? commandFromSetting(setting, "") : [];
	if (!hasOneSource(input)) {
		throw new Error("Pass a file under AGENT_FILES_ROOT (--file), or a project's media (--project-id with --media).");
	}
	const start = input.start ?? 0;
	if (!(Number.isFinite(start) && start >= 0) || (input.end !== undefined && !(Number.isFinite(input.end) && input.end > start))) {
		throw new Error("Pass --start from 0 and an --end after it, in seconds of the source.");
	}
	if (input.end !== undefined && input.end - start > MAX_SEPARATE_SECONDS) throw new Error(`Separate at most ${MAX_SEPARATE_SECONDS / 3600} hours at a time: pass --start and --end.`);

	const source = await toolSourceFile(input, filesRoot);
	if (!tool[0] && !source.words?.length) throw new Error(input.file ? NEEDS_PROJECT : NEEDS_WORDS);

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
				"-t", String(length), "-map", `0:a:${source.audioTrack}`, "-vn", ...(tool[0] ? [] : ["-af", "aformat=channel_layouts=mono|stereo"]), "-c:a", "pcm_s16le", "-y", range], active, filesRoot);
		} catch (error) {
			if (error instanceof Cancelled || active.aborted) throw error;
			throw toolFailure(ffmpeg[0], error, "ffmpeg run that reads the range", "BOPENCUT_FFMPEG");
		}
		const seconds = await wavSeconds(range);
		if (!seconds) throw new Error(`No sound in ${source.label}${input.start !== undefined || input.end !== undefined ? " in that range" : ""}.`);
		if (input.end === undefined && seconds >= MAX_SEPARATE_SECONDS - 1) throw new Error(`Separate at most ${MAX_SEPARATE_SECONDS / 3600} hours at a time: pass --start and --end.`);
		if (!tool[0]) await separateByPauses({ file: range, words: source.words!.filter((word) => word.end > start && word.start < start + seconds).map((word) => ({ ...word, start: word.start - start, end: word.end - start })), ...out, signal: active, listen });
		else try {
			await runner(tool[0], [...tool.slice(1), "--in", range, "--voice", out.voice, "--background", out.background], active, filesRoot);
		} catch (error) {
			if (error instanceof Cancelled || active.aborted) throw error;
			throw toolFailure(tool[0], error, "voice separation command", "BOPENCUT_SEPARATE");
		}
		for (const part of ["voice", "background"] as const) {
			const made = await wavSeconds(out[part]);
			if (made === null) throw new Error(`The voice separation command finished without writing a WAV file to --${part}.`);
			if (Math.abs(made - seconds) > SEPARATE_LENGTH_SLACK) {
				throw new Error(`The voice separation command wrote ${Math.round(made * 100) / 100} s of ${part} for ${Math.round(seconds * 100) / 100} s of sound: the parts would not line up with the source.`);
			}
		}
		// Into the files root only now, so a failed or cancelled run leaves the earlier files in place. The
		// two parts go in one after the other: the earlier voice is kept aside until the background is in
		// too, and put back when it is not, so the voice and background on disk always belong together.
		const id = randomUUID();
		const staged = { voice: `${targets.voice}.${id}.tmp`, background: `${targets.background}.${id}.tmp` };
		const earlierVoice = `${targets.voice}.${id}.earlier`;
		let keptAside = false;
		let voiceIn = false;
		try {
			await fs.copyFile(out.voice, staged.voice);
			await fs.copyFile(out.background, staged.background);
			// Only a voice that is not there is not kept aside: any other failure ends the run here.
			keptAside = await renameWithRetry(targets.voice, earlierVoice, active).then(() => true, (error) => {
				if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
				throw error;
			});
			await renameWithRetry(staged.voice, targets.voice, active);
			voiceIn = true;
			await renameWithRetry(staged.background, targets.background, active);
		} catch (error) {
			// Put back even when the run was cancelled: the signal is not passed.
			if (keptAside) {
				keptAside = false;
				const putBack = await renameWithRetry(earlierVoice, targets.voice).then(() => true, () => false);
				if (!putBack) {
					// The new voice does not stay beside the earlier background; the earlier voice is named.
					await fs.rm(targets.voice, { force: true }).catch(() => {});
					const message = error instanceof Error ? error.message : String(error);
					throw new Error(`${message} The earlier voice could not be put back: it is ${relativeOut(base, earlierVoice)}.`, { cause: error });
				}
			} else if (voiceIn) await fs.rm(targets.voice, { force: true }).catch(() => {});
			throw error;
		} finally {
			await fs.rm(staged.voice, { force: true }).catch(() => {});
			await fs.rm(staged.background, { force: true }).catch(() => {});
			// The run is done once both parts are in: the earlier voice is let go of as well as can be.
			if (keptAside) await fs.rm(earlierVoice, { force: true }).catch(() => {});
		}
		const voice = relativeOut(base, targets.voice), background = relativeOut(base, targets.background);
		const round = (value: number) => Math.round(value * 1000) / 1000;
		return {
			voice, background,
			source: source.label, start: round(start), end: round(start + seconds), duration: round(seconds), by: tool[0] ? "command" as const : "pauses" as const,
			assets: {
				voice: { path: voice, type: "audio" as const, name: `${input.name} voice` },
				background: { path: background, type: "audio" as const, name: `${input.name} background` },
			},
		};
	});
}
