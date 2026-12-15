// Noise reduction for voice through an optional command the person installs (BOPENCUT_DENOISE_AI), such as
// DeepFilterNet: a trained model also takes out noise that changes (keyboard clicks, traffic, dishes), which
// FFmpeg's filter cannot. bopcut ships no model. The command is called as `<BOPENCUT_DENOISE_AI> --in IN.wav
// --out OUT.wav` and writes a WAV of the same length. A model can put its sound out a little late (its
// look-ahead), so the result is lined up with the range to the sample: the delay is found by comparing the
// result with the range where the result (the voice) is loudest, and cut off again. Node only: used by
// agent/denoise.
import { promises as fs } from "node:fs";
import { checkCancelled } from "@/retrieval/jobs";
import { type WavLayout, wavLayout } from "./wav-layout";

export type { WavLayout };

/** The most a model's output may be late or early (s): more is not looked for. */
export const MAX_AI_LAG_SECONDS = 0.4;
/** How far the command's result may be from the range's length (s) before it would not line up. */
export const AI_LENGTH_SLACK = 0.5;
/** The stretch compared to find the delay (s): where the model's sound is loudest. */
const WINDOW_SECONDS = 3;
/** A match weaker than this (correlation) is not trusted: the result is then kept as it is. */
const MIN_MATCH = 0.3;

/** A 16-bit PCM WAV's layout, or null for anything else. */
export async function readLayout(file: string): Promise<WavLayout | null> {
	const stat = await fs.stat(file).catch(() => null);
	if (!stat?.isFile()) return null;
	const handle = await fs.open(file, "r");
	try {
		const header = new Uint8Array(Math.min(stat.size, 64 * 1024));
		await handle.read(header, 0, header.length, 0);
		return wavLayout(header, stat.size);
	} finally {
		await handle.close();
	}
}

/** `count` mono samples (the channels' mean, -1 to 1) of a 16-bit WAV from sample `from`; zeros outside the file. */
export async function readMono(file: string, layout: WavLayout, from: number, count: number): Promise<Float32Array> {
	const out = new Float32Array(Math.max(0, count));
	const frameBytes = layout.channels * 2;
	const total = Math.floor(layout.dataBytes / frameBytes);
	const first = Math.max(0, from);
	const last = Math.min(total, from + count);
	if (last <= first) return out;
	const handle = await fs.open(file, "r");
	try {
		const buffer = Buffer.alloc((last - first) * frameBytes);
		const { bytesRead } = await handle.read(buffer, 0, buffer.length, layout.dataOffset + first * frameBytes);
		for (let frame = 0; (frame + 1) * frameBytes <= bytesRead; frame++) {
			let sum = 0;
			for (let channel = 0; channel < layout.channels; channel++) sum += buffer.readInt16LE(frame * frameBytes + channel * 2);
			out[first - from + frame] = sum / layout.channels / 32768;
		}
		return out;
	} finally {
		await handle.close();
	}
}

/**
 * The lag (in steps) at which `candidate` best matches `reference`, and how well (Pearson correlation):
 * `candidate[i + reach + lag]` lines up with `reference[i]`, for lags from `from` to `to`. `candidate` holds
 * `reach` steps more than `reference` on each side.
 */
export function bestLag(reference: Float32Array, candidate: Float32Array, reach: number, from = -reach, to = reach): { lag: number; match: number } {
	const n = reference.length;
	let referenceSum = 0;
	let referenceSquares = 0;
	for (let i = 0; i < n; i++) {
		referenceSum += reference[i];
		referenceSquares += reference[i] * reference[i];
	}
	const referenceSpread = referenceSquares - (referenceSum * referenceSum) / n;
	let best = { lag: 0, match: -Infinity };
	for (let lag = Math.max(-reach, from); lag <= Math.min(reach, to); lag++) {
		const offset = reach + lag;
		let sum = 0;
		let squares = 0;
		let products = 0;
		for (let i = 0; i < n; i++) {
			const value = candidate[offset + i];
			sum += value;
			squares += value * value;
			products += value * reference[i];
		}
		const spread = squares - (sum * sum) / n;
		const match = referenceSpread > 0 && spread > 0 ? (products - (referenceSum * sum) / n) / Math.sqrt(referenceSpread * spread) : 0;
		if (match > best.match) best = { lag, match };
	}
	return best;
}

/** The mean loudness of each step of `size` samples. */
function envelope(samples: Float32Array, size: number): Float32Array {
	const out = new Float32Array(Math.floor(samples.length / size));
	for (let step = 0; step < out.length; step++) {
		let sum = 0;
		for (let i = step * size; i < (step + 1) * size; i++) sum += Math.abs(samples[i]);
		out[step] = sum / size;
	}
	return out;
}

/** Where the window of `size` samples with the most sound starts. */
function loudestStart(samples: Float32Array, size: number): number {
	if (samples.length <= size) return 0;
	let sum = 0;
	for (let i = 0; i < size; i++) sum += samples[i] * samples[i];
	let best = 0;
	let bestSum = sum;
	for (let i = size; i < samples.length; i++) {
		sum += samples[i] * samples[i] - samples[i - size] * samples[i - size];
		if (sum > bestSum) {
			bestSum = sum;
			best = i - size + 1;
		}
	}
	return best;
}

/**
 * How many samples late (negative: early) `result` is against `range`, two 16-bit WAVs of one sample rate,
 * found where `result` is loudest (from its frame levels): the model keeps only the voice, so there the range
 * is mostly voice too, even when music is louder elsewhere. First by loudness in 1 ms steps, then sample by
 * sample around it. Null when they do not match clearly enough to tell (the result is then kept as it is).
 */
export async function soundLag(
	range: { file: string; layout: WavLayout },
	result: { file: string; layout: WavLayout },
	{ levels, frameSeconds }: { levels: Float64Array; frameSeconds: number },
): Promise<{ lag: number; match: number } | null> {
	const layout = range.layout;
	const rate = layout.sampleRate;
	const total = Math.floor(layout.dataBytes / (layout.channels * 2));
	const reach = Math.round(MAX_AI_LAG_SECONDS * rate);
	// The result's loudest stretch.
	const frames = Math.max(1, Math.min(levels.length, Math.round(WINDOW_SECONDS / frameSeconds)));
	let sum = 0;
	let bestFrame = 0;
	let bestSum = -Infinity;
	for (let i = 0; i < levels.length; i++) {
		sum += levels[i];
		if (i >= frames) sum -= levels[i - frames];
		if (i >= frames - 1 && sum > bestSum) {
			bestSum = sum;
			bestFrame = i - frames + 1;
		}
	}
	const start = Math.round(bestFrame * frameSeconds * rate);
	const length = Math.min(total - start, Math.round(frames * frameSeconds * rate));
	if (length < rate * 0.2) return null;
	const reference = await readMono(range.file, layout, start, length);
	const candidate = await readMono(result.file, result.layout, start - reach, length + 2 * reach);
	// In 1 ms steps, by loudness: cheap over the whole reach.
	const step = Math.max(1, Math.round(rate / 1000));
	const steps = Math.floor(reach / step);
	const rough = bestLag(envelope(reference, step), envelope(candidate.subarray(reach - steps * step), step), steps);
	if (!(rough.match >= MIN_MATCH)) return null;
	// Then sample by sample, within two steps of it, over the result's loudest second.
	const second = Math.min(length, rate);
	const at = loudestStart(candidate.subarray(reach, reach + length), second);
	const fine = bestLag(reference.subarray(at, at + second), candidate.subarray(at, at + second + 2 * reach), reach, rough.lag * step - 2 * step, rough.lag * step + 2 * step);
	return fine.match >= MIN_MATCH ? fine : null;
}

/**
 * Writes `source` (a 16-bit WAV) to `target` moved `lag` samples earlier (later when negative) and exactly
 * `samples` long, padded with silence: sample i of the target is sample i + lag of the source.
 */
export async function writeAligned(source: string, target: string, layout: WavLayout, lag: number, samples: number, signal?: AbortSignal): Promise<void> {
	const frameBytes = layout.channels * 2;
	const total = Math.floor(layout.dataBytes / frameBytes);
	const bytes = samples * frameBytes;
	const header = Buffer.alloc(44);
	header.write("RIFF", 0);
	header.writeUInt32LE(36 + bytes, 4);
	header.write("WAVE", 8);
	header.write("fmt ", 12);
	header.writeUInt32LE(16, 16);
	header.writeUInt16LE(1, 20);
	header.writeUInt16LE(layout.channels, 22);
	header.writeUInt32LE(layout.sampleRate, 24);
	header.writeUInt32LE(layout.sampleRate * frameBytes, 28);
	header.writeUInt16LE(frameBytes, 32);
	header.writeUInt16LE(16, 34);
	header.write("data", 36);
	header.writeUInt32LE(bytes, 40);
	const input = await fs.open(source, "r");
	const output = await fs.open(target, "w").catch(async (error: unknown) => {
		await input.close();
		throw error;
	});
	try {
		await output.write(header, 0, header.length, 0);
		let written = 0;
		const chunkFrames = Math.max(1, Math.floor((1024 * 1024) / frameBytes));
		const buffer = Buffer.alloc(chunkFrames * frameBytes);
		while (written < samples) {
			checkCancelled(signal, "lining up the cleaned sound");
			const frames = Math.min(chunkFrames, samples - written);
			buffer.fill(0, 0, frames * frameBytes);
			// The source frames that land in this chunk.
			const from = written + lag;
			const first = Math.max(0, from);
			const last = Math.min(total, from + frames);
			if (last > first) {
				await input.read(buffer, (first - from) * frameBytes, (last - first) * frameBytes, layout.dataOffset + first * frameBytes);
			}
			await output.write(buffer, 0, frames * frameBytes, 44 + written * frameBytes);
			written += frames;
		}
	} finally {
		await input.close();
		await output.close();
	}
}
