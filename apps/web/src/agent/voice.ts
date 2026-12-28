import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { parseSourceWords, type SourceWord } from "@/media/words";
import { Cancelled } from "@/retrieval/jobs";
import { runHeavyTool, withToolScratch } from "@/retrieval/process";
import { commandFromSetting, type Runner } from "@/retrieval/server";
import { atomicWrite, renameWithRetry } from "@/services/storage/server/files";
import { type HostedVoice, hostedVoice, speakHosted } from "./hosted-voice";
import { fileInside } from "./inside";
import { ownVoices } from "./own-voices";
import { MAX_VOICE_SPEED, MAX_VOICE_STYLE, MIN_VOICE_SPEED, VOICE_NAME } from "./voice-options";

export const MAX_VOICE_TEXT = 100_000;
const MAX_VOICE_BYTES = 1024 * 1024 * 1024;
export const voiceName = /^[\w-]{1,64}$/;

export type VoiceInput = {
	name: string; text?: string; textFile?: string; replace: boolean;
	/** One of the service's voices, or one the command lists. */
	voice?: string;
	/** For a hosted voice: how it should sound, in words. */
	style?: string;
	/** For a command that takes one: 1 is its own speed. */
	speed?: number;
};
/** What speaks: the command in BOPENCUT_TTS, or the service of the key saved in Setup. */
export type VoiceTool = string | HostedVoice;

/** The command when one is set, else the saved key's voice; undefined with neither. */
export function voiceTool(env: Record<string, string | undefined> = process.env): VoiceTool | undefined {
	return env.BOPENCUT_TTS?.trim() || hostedVoice(env) || undefined;
}
export const VOICE_NOT_SET_UP = "Reading aloud is not set up: paste a key of Google or OpenRouter in the Setup tab of the home page, or set BOPENCUT_TTS to a text-to-speech command (see AGENT.md, voice).";

/** Duration in seconds of a PCM or float WAV from its header, or null when the bytes are not a readable WAV. */
export function wavDuration(header: Uint8Array, fileSize: number): number | null {
	const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
	const tag = (at: number) => String.fromCharCode(...header.subarray(at, at + 4));
	if (header.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
	let byteRate = 0;
	for (let offset = 12; offset + 8 <= header.length;) {
		const id = tag(offset);
		const size = view.getUint32(offset + 4, true);
		// The byte rate sits 8 bytes into the fmt chunk, also in its old 14-byte form.
		if (id === "fmt " && size >= 12 && offset + 20 <= header.length) byteRate = view.getUint32(offset + 16, true);
		if (id === "data") {
			// Streaming writers leave the size unset; the rest of the file is then the audio.
			const available = fileSize - offset - 8;
			const bytes = size === 0 || size === 0xffffffff || size > available ? available : size;
			return byteRate > 0 && bytes > 0 ? bytes / byteRate : null;
		}
		offset += 8 + size + (size % 2);
	}
	return null;
}

export function relativeOut(root: string, file: string) {
	return path.relative(root, file).split(path.sep).join("/");
}

/** `AGENT_FILES_ROOT/<name>` (voice, separated), created when missing; a link that leads elsewhere is refused. */
export async function agentFilesFolder(filesRoot: string, name: string) {
	const base = await fs.realpath(filesRoot);
	const folder = path.join(base, name);
	await fs.mkdir(folder, { recursive: true });
	if (path.relative(base, await fs.realpath(folder)) !== name) {
		throw new Error(`AGENT_FILES_ROOT/${name} must be a folder inside AGENT_FILES_ROOT, not a link.`);
	}
	return { base, folder };
}

/**
 * Speaks a text with the configured text-to-speech command (BOPENCUT_TTS), or with the service of the key
 * saved in Setup, and saves `voice/<name>.wav`, plus `voice/<name>.wav.words.json` with the word times.
 * The command is called as `<BOPENCUT_TTS> --text-file IN --out OUT.wav --words OUT.json`, plus `--voice ID`
 * and `--speed N` when asked for and it says it takes them (own-voices), and may report the word times. A service reports none: the same key's speech-to-text listens to the take for them.
 */
export async function voiceCommand(input: VoiceInput, filesRoot: string, signal: AbortSignal,
	setting: VoiceTool | undefined = voiceTool(), { runner = runHeavyTool, fetchImpl = fetch, listen = listenForWords }: {
		runner?: Runner; fetchImpl?: typeof fetch; listen?: typeof listenForWords;
	} = {}) {
	if (!voiceName.test(input.name)) throw new Error("Pass --name with 1-64 letters, digits, - or _.");
	const hosted = typeof setting === "object" ? setting : null;
	const tool = typeof setting === "string" && setting.trim() ? commandFromSetting(setting, "") : [];
	if (!hosted && !tool[0]) throw new Error(VOICE_NOT_SET_UP);
	const { voice, style = "", speed } = input;
	if (!hosted && style.trim()) throw new Error("A style is for the hosted voices: the command in BOPENCUT_TTS takes none.");
	if (hosted && speed !== undefined) throw new Error("A speed is for a command in BOPENCUT_TTS. Say it in the style instead, such as \"a little fast\".");
	if (speed !== undefined && !(speed >= MIN_VOICE_SPEED && speed <= MAX_VOICE_SPEED)) throw new Error(`Pass a speed from ${MIN_VOICE_SPEED} to ${MAX_VOICE_SPEED}; 1 is the voice's own.`);
	if (!hosted && (voice !== undefined || speed !== undefined)) {
		const own = await ownVoices(setting as string, signal);
		if (voice !== undefined && !own.voices.some(({ id }) => id === voice)) {
			throw new Error(own.voices.length ? `The command in BOPENCUT_TTS has no voice "${voice}". It has: ${own.voices.map(({ id }) => id).join(", ")}.` : "The command in BOPENCUT_TTS lists no voices to choose from (see AGENT.md, voice).");
		}
		if (speed !== undefined && !own.speed) throw new Error("The command in BOPENCUT_TTS does not say it takes a speed (see AGENT.md, voice).");
	}
	if (hosted && voice !== undefined && !VOICE_NAME.test(voice)) throw new Error("Pass the voice as one of the service's names, such as Kore.");
	if (style.length > MAX_VOICE_STYLE) throw new Error(`Describe the style in up to ${MAX_VOICE_STYLE} characters.`);
	let text = input.text;
	if (input.textFile !== undefined) {
		const file = await fileInside(filesRoot, input.textFile).catch(() => null);
		if (!file) throw new Error(`No text file at ${input.textFile} under AGENT_FILES_ROOT.`);
		text = await fs.readFile(file, "utf8");
	}
	text = text?.trim();
	if (!text) throw new Error("Pass the words to speak with --text or --text-file.");
	if (text.length > MAX_VOICE_TEXT) throw new Error(`The text is longer than ${MAX_VOICE_TEXT} characters. Split it into parts.`);
	const { base, folder } = await agentFilesFolder(filesRoot, "voice");
	const target = path.join(folder, `${input.name}.wav`);
	const sidecar = `${target}.words.json`;
	if (!input.replace && await fs.lstat(target).then(() => true, () => false)) {
		throw new Error(`voice/${input.name}.wav already exists. Pass --replace to make it again, or choose another --name.`);
	}

	return withToolScratch(signal, filesRoot, async (scratch, active) => {
		const textFile = path.join(scratch, "text.txt");
		const out = path.join(scratch, "voice.wav");
		const wordsFile = path.join(scratch, "words.json");
		if (hosted) await fs.writeFile(out, await speakHosted(hosted, { text, voice, style: style.trim() || undefined, signal: active, fetchImpl }));
		else try {
			await fs.writeFile(textFile, text, "utf8");
			await runner(tool[0], [...tool.slice(1), "--text-file", textFile, "--out", out, "--words", wordsFile,
				...(voice !== undefined ? ["--voice", voice] : []), ...(speed !== undefined ? ["--speed", String(speed)] : [])], active, filesRoot);
		} catch (error) {
			if (error instanceof Cancelled || active.aborted) throw error;
			const e = error as NodeJS.ErrnoException & { stderr?: string };
			if (e.code === "ENOENT") throw new Error(`The text-to-speech command was not found: ${tool[0]}. Check BOPENCUT_TTS.`);
			const lines = (e.stderr || e.message || "").trim().split(/\r?\n/).filter((line) => line.trim());
			throw new Error(`The text-to-speech command failed: ${lines.slice(-3).join(" ") || "no message"}`);
		}
		const stat = await fs.stat(out).catch(() => null);
		if (!stat?.isFile() || stat.size === 0) throw new Error("The text-to-speech command finished without writing the WAV file given to --out.");
		if (stat.size > MAX_VOICE_BYTES) throw new Error("The text-to-speech output is larger than 1 GB.");
		const handle = await fs.open(out, "r");
		const header = new Uint8Array(Math.min(stat.size, 1024 * 1024));
		try {
			await handle.read(header, 0, header.length, 0);
		} finally {
			await handle.close();
		}
		const duration = wavDuration(header, stat.size);
		if (duration === null) throw new Error("The text-to-speech output is not a WAV file. Make the command write WAV to --out.");

		const warnings: string[] = [];
		let words: SourceWord[] | null = null;
		const reported = hosted ? null : await fs.readFile(wordsFile, "utf8").catch(() => null);
		if (hosted) {
			// The take is good without them.
			words = await listen(out, { filesRoot, signal: active, fetchImpl }).catch((error: unknown) => {
				if (active.aborted) throw error;
				warnings.push(`No word times: ${error instanceof Error ? error.message : String(error)}`);
				return null;
			});
		} else if (reported !== null) {
			try {
				words = parseSourceWords(JSON.parse(reported));
			} catch {
				words = null;
			}
			if (!words) warnings.push("Ignored the words file: it must be a JSON array of {text, start, end} in seconds.");
			else if (words.some((word) => word.end > duration + 0.5)) {
				warnings.push("Some word times end after the audio. Check the command's word timing.");
			}
		}

		// Into the files root only now, so a failed or cancelled run leaves the previous take in place.
		const staged = `${target}.${randomUUID()}.tmp`;
		try {
			await fs.copyFile(out, staged);
			await renameWithRetry(staged, target, active);
		} finally {
			await fs.rm(staged, { force: true });
		}
		if (words) await atomicWrite(sidecar, JSON.stringify(words), active);
		else await fs.rm(sidecar, { force: true });

		const relative = relativeOut(base, target);
		return {
			path: relative,
			duration: Math.round(duration * 1000) / 1000,
			wordsFile: words ? relativeOut(base, sidecar) : null,
			...(warnings.length && { warnings }),
			asset: { path: relative, type: "audio" as const, name: input.name, ...(words && { words }) },
		};
	});
}

/** The words of a spoken take with their times, heard by the speech-to-text of the key in use; null without any. */
async function listenForWords(file: string, { filesRoot, signal, fetchImpl }: { filesRoot: string; signal: AbortSignal; fetchImpl: typeof fetch }): Promise<SourceWord[] | null> {
	const { ffmpegSpeechEncoder, hearWords, hostedWordsConfig } = await import("@/transcription/hosted-words-server");
	const config = hostedWordsConfig();
	if (!config) return null;
	const { words } = await hearWords({ file, workspace: filesRoot, config, encode: ffmpegSpeechEncoder(), fetchImpl, signal });
	return words.length ? words : null;
}
