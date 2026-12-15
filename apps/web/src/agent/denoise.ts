// Noise reduction with FFmpeg's own afftdn filter: nothing to install. ffmpeg cuts the chosen range of a
// file to a WAV; its quietest half second (a pause between words) is the noise sample, as Audacity's "Get
// noise profile" step: the filter learns the noise there, then takes it out of the whole range at the
// chosen strength. The filter puts its sound out a little late (25 ms in FFmpeg 9), so that delay is measured
// once per FFmpeg and sample rate and cut off again. The strength "ai" runs the voice noise reduction command
// the person installs instead (BOPENCUT_DENOISE_AI, see denoise-ai). The result is saved as denoised/<name>.wav
// under AGENT_FILES_ROOT, lined up with the range to the sample: second 0 is the range's start.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Cancelled } from "@/retrieval/jobs";
import { runProcess, withToolScratch } from "@/retrieval/process";
import { commandFromSetting, type Runner, toolsFromEnv } from "@/retrieval/server";
import { renameWithRetry } from "@/services/storage/server/files";
import { AI_LENGTH_SLACK, readLayout, soundLag, writeAligned } from "./denoise-ai";
import { exists, hasOneSource, toolFailure, toolSourceFile } from "./tool-source";
import { agentFilesFolder, relativeOut, wavDuration } from "./voice";

export const denoiseName = /^[\w-]{1,64}$/;
/** The longest range one run cleans (a WAV keeps its size in 32 bits; long takes go in parts). */
export const MAX_DENOISE_SECONDS = 3 * 60 * 60;
/** How much (dB) each strength takes off the noise, at most. */
export const DENOISE_STRENGTHS = { light: 6, medium: 12, strong: 20 } as const;
export type DenoiseStrength = keyof typeof DENOISE_STRENGTHS;
export const isDenoiseStrength = (value: unknown): value is DenoiseStrength => typeof value === "string" && Object.hasOwn(DENOISE_STRENGTHS, value);
/** The voice noise reduction command the person installs (BOPENCUT_DENOISE_AI), in place of FFmpeg's filter. */
export const DENOISE_AI = "ai";
/** FFmpeg's strengths, or the installed model. */
export type DenoiseChoice = DenoiseStrength | typeof DENOISE_AI;
export const isDenoiseChoice = (value: unknown): value is DenoiseChoice => value === DENOISE_AI || isDenoiseStrength(value);
export const DENOISE_AI_MISSING = "Set BOPENCUT_DENOISE_AI to a voice noise reduction command first (see AGENT.md, noise reduction).";

/** Frames the level is read in (s). */
const FRAME_SECONDS = 0.05;
/** The noise sample's length (s), shorter for a short range. */
const SAMPLE_SECONDS = 0.5;
/** Frames quieter than this (dBFS) are digital silence: nothing to learn from. */
const SILENCE_DB = -90;
/** A quiet part must sit this far (dB) under the range's loud parts to be noise and not speech. */
const MIN_GAP_DB = 12;
/** The filter's noise floor sits this far (dB) over the sample's level: it then takes the noise down by the strength's dB. */
const FLOOR_OVER_SAMPLE_DB = 10;
const FLOOR_MIN = -80;
const FLOOR_MAX = -20;

export type DenoiseInput = {
	/** Names the file: denoised/<name>.wav. */
	name: string;
	/** A file under AGENT_FILES_ROOT, or a project's stored media (by name or ID). */
	file?: string;
	projectId?: string;
	media?: string;
	/** Source seconds of the range (default: the whole file). */
	start?: number;
	end?: number;
	/** light, medium or strong (FFmpeg), or ai (the BOPENCUT_DENOISE_AI command). */
	strength?: DenoiseChoice;
	/** Seconds of the range (from its start) to learn the noise from, instead of its quietest half second (FFmpeg only). */
	noiseStart?: number;
	noiseEnd?: number;
	replace: boolean;
};

/** Where the samples of a 16-bit PCM WAV are, from its header; null for anything else. */
export function wavLayout(header: Uint8Array, fileSize: number): { channels: number; sampleRate: number; dataOffset: number; dataBytes: number } | null {
	const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
	const tag = (at: number) => String.fromCharCode(...header.subarray(at, at + 4));
	if (header.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
	let format: { channels: number; sampleRate: number; bits: number; code: number } | null = null;
	for (let offset = 12; offset + 8 <= header.length;) {
		const id = tag(offset);
		const size = view.getUint32(offset + 4, true);
		if (id === "fmt " && size >= 16 && offset + 24 <= header.length) {
			format = { code: view.getUint16(offset + 8, true), channels: view.getUint16(offset + 10, true), sampleRate: view.getUint32(offset + 12, true), bits: view.getUint16(offset + 22, true) };
		}
		if (id === "data") {
			// PCM, or WAVE_FORMAT_EXTENSIBLE (its subformat is PCM as ffmpeg writes it).
			if (!format || (format.code !== 1 && format.code !== 0xfffe) || format.bits !== 16 || !format.channels || !format.sampleRate) return null;
			const available = fileSize - offset - 8;
			const dataBytes = size === 0 || size === 0xffffffff || size > available ? available : size;
			return { channels: format.channels, sampleRate: format.sampleRate, dataOffset: offset + 8, dataBytes };
		}
		offset += 8 + size + (size % 2);
	}
	return null;
}

/** Mean square level of each 50 ms frame of a 16-bit WAV (all channels averaged), read in chunks, with its sample rate and length in samples. */
export async function frameLevels(file: string): Promise<{ levels: Float64Array; frameSeconds: number; sampleRate: number; samples: number } | null> {
	const stat = await fs.stat(file);
	const handle = await fs.open(file, "r");
	try {
		const header = new Uint8Array(Math.min(stat.size, 64 * 1024));
		await handle.read(header, 0, header.length, 0);
		const layout = wavLayout(header, stat.size);
		if (!layout) return null;
		const frameSamples = Math.max(1, Math.round(layout.sampleRate * FRAME_SECONDS));
		const frameBytes = frameSamples * layout.channels * 2;
		const count = Math.floor(layout.dataBytes / frameBytes);
		const levels = new Float64Array(count);
		// About 1 MiB at a time, whole frames.
		const framesPerRead = Math.max(1, Math.floor((1024 * 1024) / frameBytes));
		const buffer = Buffer.alloc(framesPerRead * frameBytes);
		for (let frame = 0; frame < count; frame += framesPerRead) {
			const frames = Math.min(framesPerRead, count - frame);
			const { bytesRead } = await handle.read(buffer, 0, frames * frameBytes, layout.dataOffset + frame * frameBytes);
			for (let f = 0; f < frames && (f + 1) * frameBytes <= bytesRead; f++) {
				let sum = 0;
				for (let at = f * frameBytes; at < (f + 1) * frameBytes; at += 2) {
					const sample = buffer.readInt16LE(at) / 32768;
					sum += sample * sample;
				}
				levels[frame + f] = sum / (frameSamples * layout.channels);
			}
		}
		return { levels, frameSeconds: frameSamples / layout.sampleRate, sampleRate: layout.sampleRate, samples: Math.floor(layout.dataBytes / (layout.channels * 2)) };
	} finally {
		await handle.close();
	}
}

const db = (meanSquare: number) => (meanSquare > 0 ? 10 * Math.log10(meanSquare) : -Infinity);

/**
 * The quietest stretch of a range to learn its noise from: the window of frames with the lowest mean
 * level, leaving out digital silence. Null when there is no such stretch, or when it is not clearly
 * quieter than the loud parts (no pause: it would be speech).
 */
export function quietestWindow(levels: Float64Array, frameSeconds: number): { start: number; end: number; levelDb: number } | null {
	const seconds = levels.length * frameSeconds;
	const size = Math.max(1, Math.round(Math.min(SAMPLE_SECONDS, seconds / 4) / frameSeconds));
	if (levels.length < size) return null;
	const silent = (level: number) => db(level) < SILENCE_DB;
	let best = -1;
	let bestLevel = Infinity;
	let sum = 0;
	let silentFrames = 0;
	for (let i = 0; i < levels.length; i++) {
		sum += levels[i];
		if (silent(levels[i])) silentFrames++;
		if (i >= size) {
			sum -= levels[i - size];
			if (silent(levels[i - size])) silentFrames--;
		}
		if (i >= size - 1 && silentFrames === 0 && sum / size < bestLevel) {
			bestLevel = sum / size;
			best = i - size + 1;
		}
	}
	if (best < 0) return null;
	// The loud parts: the level 5% of the frames reach.
	const sorted = Float64Array.from(levels).sort();
	const loud = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
	if (db(loud) - db(bestLevel) < MIN_GAP_DB) return null;
	return { start: best * frameSeconds, end: (best + size) * frameSeconds, levelDb: db(bestLevel) };
}

/** The level (dBFS) of a stretch of frames. */
export function stretchLevel(levels: Float64Array, frameSeconds: number, start: number, end: number): number {
	const from = Math.max(0, Math.floor(start / frameSeconds));
	const to = Math.min(levels.length, Math.ceil(end / frameSeconds));
	let sum = 0;
	for (let i = from; i < to; i++) sum += levels[i];
	return to > from ? db(sum / (to - from)) : -Infinity;
}

const round3 = (value: number) => Math.round(value * 1000) / 1000;

/**
 * The filter graph, in samples of the range: with a noise sample, the sample is played first so the filter
 * learns the noise from it (sample_noise on, then off), then the whole range is cleaned; without one, the
 * filter follows the noise as it goes. The range is padded with silence for the filter's `delay`, and its
 * output from `delay` samples after the range's start is kept, exactly `samples` long.
 */
export function denoiseFilter({ strength, sample, floorDb, sampleRate, samples, delay }: {
	strength: DenoiseStrength; sample: { from: number; to: number } | null; floorDb: number;
	sampleRate: number; samples: number; delay: number;
}): string {
	const floor = Math.round(Math.max(FLOOR_MIN, Math.min(FLOOR_MAX, floorDb)));
	const reduction = DENOISE_STRENGTHS[strength];
	// Some silence past the delay, so the filter has played the range's last samples out.
	const pad = `apad=pad_len=${delay + Math.round(sampleRate * 0.1)}`;
	const keep = (from: number) => `atrim=start_sample=${from}:end_sample=${from + samples},asetpts=N/SR/TB[out]`;
	if (!sample) return `[0:a]${pad},afftdn=nr=${reduction}:nf=${floor}:tn=1,${keep(delay)}`;
	const length = sample.to - sample.from;
	return `[0:a]asplit[s][r];[s]atrim=start_sample=${sample.from}:end_sample=${sample.to},asetpts=N/SR/TB[noise];[r]${pad},asetpts=N/SR/TB[range];` +
		`[noise][range]concat=n=2:v=0:a=1,asendcmd=c='0 afftdn sn start;${round3(length / sampleRate)} afftdn sn stop',afftdn=nr=${reduction}:nf=${floor},` +
		keep(length + delay);
}

/** The filter's delay (samples) per FFmpeg command and sample rate: it does not change while the server runs. */
const filterDelays = new Map<string, number>();
/** The test tone of the delay measurement starts here (s). */
const TONE_AT = 0.5;

/**
 * How many samples late afftdn puts its sound out: a tone that starts at 0.5 s goes through it, and the
 * delay is how much later it starts in the result.
 */
async function filterDelay(run: (args: string[], what: string) => Promise<void>, scratch: string, sampleRate: number, key: string): Promise<number> {
	const known = filterDelays.get(`${key}|${sampleRate}`);
	if (known !== undefined) return known;
	const probe = path.join(scratch, "delay.wav");
	await run(["-f", "lavfi", "-i", `aevalsrc=exprs='if(gte(t,${TONE_AT}),0.5*sin(2*PI*1000*t),0)':s=${sampleRate}:d=1`,
		"-af", "afftdn=nr=12:nf=-50", "-c:a", "pcm_s16le", "-y", probe], "ffmpeg run that measures the noise filter's delay");
	// The first sample over half the tone's height, in the tone itself and in the result.
	let expected = Math.ceil(TONE_AT * sampleRate);
	while (Math.abs(0.5 * Math.sin((2 * Math.PI * 1000 * expected) / sampleRate)) <= 0.25) expected++;
	const bytes = await fs.readFile(probe);
	const layout = wavLayout(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), bytes.length);
	let found = -1;
	if (layout) {
		const frame = layout.channels * 2;
		for (let at = 0; (at + 1) * frame <= layout.dataBytes; at++) {
			if (Math.abs(bytes.readInt16LE(layout.dataOffset + at * frame)) / 32768 > 0.25) {
				found = at;
				break;
			}
		}
	}
	const delay = found - expected;
	if (found < 0 || delay < 0 || delay > sampleRate * 0.4) throw new Error("The noise filter's delay could not be measured, so its sound would not line up. Check BOPENCUT_FFMPEG.");
	filterDelays.set(`${key}|${sampleRate}`, delay);
	return delay;
}

/** How far the result's length may be from the range's before it would not line up. */
export const DENOISE_LENGTH_SLACK = 0.05;

/**
 * Takes the noise out of a range of a file with FFmpeg, or with the voice noise reduction command for the
 * strength "ai" (`setting`, BOPENCUT_DENOISE_AI, called as `<command> --in IN.wav --out OUT.wav`), and saves
 * denoised/<name>.wav; earlier files of the name stay until the new one is done.
 */
export async function denoiseCommand(input: DenoiseInput, filesRoot: string, signal: AbortSignal, {
	runner = runProcess, ffmpeg = toolsFromEnv().ffmpeg, setting = process.env.BOPENCUT_DENOISE_AI,
}: { runner?: Runner; ffmpeg?: string[]; setting?: string } = {}) {
	if (!denoiseName.test(input.name)) throw new Error("Pass --name with 1-64 letters, digits, - or _.");
	if (!hasOneSource(input)) throw new Error("Pass a file under AGENT_FILES_ROOT (--file), or a project's media (--project-id with --media).");
	const strength = input.strength ?? "medium";
	if (!isDenoiseChoice(strength)) throw new Error("Pass a strength of light, medium, strong or ai.");
	const tool = strength === DENOISE_AI && setting?.trim() ? commandFromSetting(setting, "") : [];
	if (strength === DENOISE_AI && !tool[0]) throw new Error(DENOISE_AI_MISSING);
	const start = input.start ?? 0;
	if (!(Number.isFinite(start) && start >= 0) || (input.end !== undefined && !(Number.isFinite(input.end) && input.end > start))) {
		throw new Error("Pass --start from 0 and an --end after it, in seconds of the source.");
	}
	if (input.end !== undefined && input.end - start > MAX_DENOISE_SECONDS) throw new Error(`Clean at most ${MAX_DENOISE_SECONDS / 3600} hours at a time: pass --start and --end.`);
	const chosen = input.noiseStart !== undefined || input.noiseEnd !== undefined;
	if (chosen && strength === DENOISE_AI) throw new Error("The ai strength learns the noise itself: leave out --noise-start and --noise-end.");
	if (chosen && !(typeof input.noiseStart === "number" && typeof input.noiseEnd === "number" && input.noiseStart >= 0 && input.noiseEnd - input.noiseStart >= 0.1)) {
		throw new Error("Pass --noise-start and --noise-end together, at least 0.1 s apart, in seconds from the range's start.");
	}

	const source = await toolSourceFile(input, filesRoot);
	const { base, folder } = await agentFilesFolder(filesRoot, "denoised");
	const target = path.join(folder, `${input.name}.wav`);
	if (!input.replace && await exists(target)) {
		throw new Error(`denoised/${input.name}.wav already exists. Pass --replace to make it again, or choose another --name.`);
	}

	return withToolScratch(signal, filesRoot, async (scratch, active) => {
		const range = path.join(scratch, "in.wav");
		const out = path.join(scratch, "out.wav");
		// A second over the most, to tell a file of exactly 3 hours from a longer one.
		const length = input.end === undefined ? MAX_DENOISE_SECONDS + 1 : input.end - start;
		const run = async (args: string[], what: string) => {
			try {
				await runner(ffmpeg[0], [...ffmpeg.slice(1), "-nostdin", "-hide_banner", "-loglevel", "error", ...args], active, filesRoot);
			} catch (error) {
				if (error instanceof Cancelled || active.aborted) throw error;
				throw toolFailure(ffmpeg[0], error, what, "BOPENCUT_FFMPEG");
			}
		};
		await run(["-ss", String(start), "-i", source.file, "-t", String(length), "-map", `0:a:${source.audioTrack}`, "-vn", "-c:a", "pcm_s16le", "-y", range], "ffmpeg run that reads the range");
		const read = await frameLevels(range);
		const exact = await wavSeconds(range);
		if (!read || !exact) throw new Error(`No sound in ${source.label}${input.start !== undefined || input.end !== undefined ? " in that range" : ""}.`);
		if (input.end === undefined && exact > MAX_DENOISE_SECONDS) throw new Error(`Clean at most ${MAX_DENOISE_SECONDS / 3600} hours at a time: pass --start and --end.`);

		if (strength === DENOISE_AI) {
			const late = await cleanWithModel({ tool, range, out, scratch, exact, read, run: async (command, args) => {
				try {
					await runner(command[0], [...command.slice(1), ...args], active, filesRoot);
				} catch (error) {
					if (error instanceof Cancelled || active.aborted) throw error;
					throw toolFailure(command[0], error, "voice noise reduction command", "BOPENCUT_DENOISE_AI");
				}
			}, ffmpegRun: run });
			const result = await keep(out);
			return { ...result, noise: null, delay: late === null ? null : round3(late) };
		}

		let sample: { start: number; end: number; levelDb: number } | null;
		if (chosen) {
			const noiseEnd = Math.min(input.noiseEnd!, exact);
			if (noiseEnd - input.noiseStart! < 0.1) throw new Error("The noise sample is outside the range.");
			sample = { start: input.noiseStart!, end: noiseEnd, levelDb: stretchLevel(read.levels, read.frameSeconds, input.noiseStart!, noiseEnd) };
			if (!(sample.levelDb >= SILENCE_DB)) throw new Error("The noise sample is silent: choose a stretch where the noise plays.");
		} else {
			sample = quietestWindow(read.levels, read.frameSeconds);
		}
		// Without a pause to learn from, the filter follows the noise under the quietest tenth of the range.
		const floorDb = (sample?.levelDb ?? quietLevel(read.levels)) + FLOOR_OVER_SAMPLE_DB;
		const { sampleRate, samples } = read;
		const delay = await filterDelay(run, scratch, sampleRate, ffmpeg.join("\u0000"));
		const at = (seconds: number) => Math.min(samples, Math.round(seconds * sampleRate));
		const filter = denoiseFilter({
			strength, sample: sample && Number.isFinite(sample.levelDb) ? { from: at(sample.start), to: at(sample.end) } : null,
			floorDb: Number.isFinite(floorDb) ? floorDb : FLOOR_MIN, sampleRate, samples, delay,
		});
		await run(["-i", range, "-filter_complex", filter, "-map", "[out]", "-c:a", "pcm_s16le", "-y", out], "ffmpeg noise reduction");
		const result = await keep(out);
		return {
			...result,
			noise: sample && Number.isFinite(sample.levelDb) ? { start: round3(sample.start), end: round3(sample.end), level: Math.round(sample.levelDb * 10) / 10 } : null,
		};

		/** Checks the cleaned sound's length and moves it into the files root. */
		async function keep(cleaned: string) {
			const made = await wavSeconds(cleaned);
			if (made === null) throw new Error("The noise reduction finished without writing a WAV file.");
			if (Math.abs(made - exact!) > DENOISE_LENGTH_SLACK) {
				throw new Error(`The noise reduction wrote ${Math.round(made * 100) / 100} s for ${Math.round(exact! * 100) / 100} s of sound: it would not line up with the source.`);
			}
			// Into the files root only now, so a failed or cancelled run leaves the earlier file in place.
			const staged = `${target}.${randomUUID()}.tmp`;
			try {
				await fs.copyFile(cleaned, staged);
				await renameWithRetry(staged, target, active);
			} finally {
				await fs.rm(staged, { force: true }).catch(() => {});
			}
			const denoised = relativeOut(base, target);
			return {
				denoised, source: source.label, strength,
				start: round3(start), end: round3(start + exact!), duration: round3(exact!),
				assets: { denoised: { path: denoised, type: "audio" as const, name: `${input.name} denoised` } },
			};
		}
	});
}

/**
 * Runs the voice noise reduction command on the range and writes `out`: the command's result in the range's
 * own layout (FFmpeg converts it when its rate or channels differ), lined up with the range to the sample and
 * exactly as long. Answers how many seconds late the command's sound was (cut off again), or null when its
 * sound did not match the range clearly enough to tell (it is then kept as it is).
 */
async function cleanWithModel({ tool, range, out, scratch, exact, read, run, ffmpegRun }: {
	tool: string[]; range: string; out: string; scratch: string; exact: number;
	read: { levels: Float64Array; frameSeconds: number; sampleRate: number; samples: number };
	run: (command: string[], args: string[]) => Promise<void>;
	ffmpegRun: (args: string[], what: string) => Promise<void>;
}): Promise<number | null> {
	const cleaned = path.join(scratch, "model.wav");
	await run(tool, ["--in", range, "--out", cleaned]);
	const written = await wavSeconds(cleaned);
	if (written === null) throw new Error("The voice noise reduction command finished without writing a WAV file to --out.");
	if (Math.abs(written - exact) > AI_LENGTH_SLACK) {
		throw new Error(`The voice noise reduction command wrote ${Math.round(written * 100) / 100} s for ${Math.round(exact * 100) / 100} s of sound: it would not line up with the source.`);
	}
	const rangeLayout = await readLayout(range);
	if (!rangeLayout) throw new Error("The range could not be read.");
	// In the range's own layout (16-bit, its rate and channels), so the two can be compared sample by sample.
	let same = cleaned;
	let layout = await readLayout(cleaned);
	if (!layout || layout.sampleRate !== rangeLayout.sampleRate || layout.channels !== rangeLayout.channels) {
		same = path.join(scratch, "model-same.wav");
		await ffmpegRun(["-i", cleaned, "-ar", String(rangeLayout.sampleRate), "-ac", String(rangeLayout.channels), "-c:a", "pcm_s16le", "-y", same], "ffmpeg run that reads the cleaned sound");
		layout = await readLayout(same);
		if (!layout) throw new Error("The voice noise reduction command's WAV file could not be read.");
	}
	const found = await soundLag({ file: range, layout: rangeLayout }, { file: same, layout }, read);
	await writeAligned(same, out, layout, found?.lag ?? 0, read.samples);
	return found ? found.lag / read.sampleRate : null;
}

/** The level (dBFS) under which the quietest tenth of the non-silent frames sit. */
function quietLevel(levels: Float64Array): number {
	const heard = Float64Array.from(levels.filter((level) => db(level) >= SILENCE_DB)).sort();
	return heard.length ? db(heard[Math.floor(heard.length * 0.1)]) : -Infinity;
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
