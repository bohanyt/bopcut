import { afterAll, beforeAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Cancelled } from "@/retrieval/jobs";
import { frameLevels } from "./denoise";
import { readLayout, soundLag, writeAligned } from "./denoise-ai";

const RATE = 8000;
let dir: string;
beforeAll(async () => {
	dir = await fs.mkdtemp(path.join(os.tmpdir(), "denoise-ai-"));
});
afterAll(async () => {
	await fs.rm(dir, { recursive: true, force: true });
});

/** A 16-bit PCM WAV of `samples` (interleaved when stereo), written to `name`. */
async function writeWav(name: string, samples: Int16Array, channels = 1) {
	const out = Buffer.alloc(44 + samples.length * 2);
	out.write("RIFF", 0); out.writeUInt32LE(36 + samples.length * 2, 4); out.write("WAVE", 8); out.write("fmt ", 12); out.writeUInt32LE(16, 16);
	out.writeUInt16LE(1, 20); out.writeUInt16LE(channels, 22); out.writeUInt32LE(RATE, 24); out.writeUInt32LE(RATE * channels * 2, 28); out.writeUInt16LE(channels * 2, 32);
	out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(samples.length * 2, 40);
	for (let i = 0; i < samples.length; i++) out.writeInt16LE(samples[i], 44 + i * 2);
	const file = path.join(dir, name);
	await fs.writeFile(file, out);
	return file;
}

async function samplesOf(file: string) {
	const bytes = await fs.readFile(file);
	return Int16Array.from({ length: (bytes.length - 44) / 2 }, (_, i) => bytes.readInt16LE(44 + i * 2));
}

test("the delay is found where the model's sound is loudest, also when music is louder elsewhere in the range", async () => {
	const count = 20 * RATE;
	let seed = 3;
	const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
	const music = (i: number) => Math.sin((2 * Math.PI * 220 * i) / RATE) + 0.5 * Math.sin((2 * Math.PI * 330 * i) / RATE);
	const voice = new Float64Array(count);
	for (let i = 10 * RATE, left = 0, gain = 0, on = false; i < count; i++) {
		if (left-- <= 0) {
			on = !on;
			left = Math.round((on ? 0.15 + random() * 0.2 : 0.05 + random() * 0.15) * RATE);
			gain = on ? 3000 + random() * 6000 : 0;
		}
		voice[i] = (random() * 2 - 1) * gain;
	}
	// Loud music alone for 10 s, then the voice over soft music; the model keeps only the voice, 50 samples late.
	const range = Int16Array.from({ length: count }, (_, i) => Math.round(voice[i] + music(i) * (i < 10 * RATE ? 12000 : 1500)));
	const late = 50;
	const result = Int16Array.from({ length: count }, (_, i) => (i >= late ? Math.round(voice[i - late] * 0.8) : 0));
	const rangeFile = await writeWav("music-range.wav", range);
	const resultFile = await writeWav("music-result.wav", result);
	const found = await soundLag(
		{ file: rangeFile, layout: (await readLayout(rangeFile))! },
		{ file: resultFile, layout: (await readLayout(resultFile))! },
		(await frameLevels(resultFile))!,
	);
	expect(found?.lag).toBe(late);
});

test("the cleaned sound is moved by the lag across read chunks and channels, exactly as long, padded with silence", async () => {
	// Stereo, longer than one 1 MiB chunk (262144 frames).
	const frames = 300_000;
	const source = Int16Array.from({ length: frames * 2 }, (_, i) => ((i >> 1) % 30000) * (i % 2 ? -1 : 1));
	const file = await writeWav("long.wav", source, 2);
	const layout = (await readLayout(file))!;
	for (const lag of [1000, -1000]) {
		const target = path.join(dir, `aligned${lag}.wav`);
		await writeAligned(file, target, layout, lag, frames - 10);
		const out = await samplesOf(target);
		expect(out.length).toBe((frames - 10) * 2);
		for (const at of [0, 999, 1000, 262_143, 262_144, frames - 1011, frames - 11]) {
			const from = at + lag;
			const expected = from >= 0 && from < frames ? [source[from * 2], source[from * 2 + 1]] : [0, 0];
			expect([out[at * 2], out[at * 2 + 1]]).toEqual(expected);
		}
	}
	// A cancelled run stops before writing on.
	const controller = new AbortController();
	controller.abort(new Cancelled("test"));
	await expect(writeAligned(file, path.join(dir, "cancelled.wav"), layout, 0, frames, controller.signal)).rejects.toBeInstanceOf(Cancelled);
});
