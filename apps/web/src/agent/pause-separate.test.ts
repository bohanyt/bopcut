import { afterAll, beforeAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pauseSeparator } from "./pause-separate";
import { NEEDS_PAUSE, separateByPauses, speechSpans } from "./pause-separate-server";
import type { ListenTo } from "./sound-map-server";

const RATE = 8000, SECONDS = 12, LENGTH = RATE * SECONDS;
const SPOKEN: [number, number][] = [[2, 4], [5, 7.5], [9, 11]];
const busy = (second: number) => SPOKEN.some(([start, end]) => second > start - 0.1 && second < end + 0.1);
/** Three notes that come back every 1.5 seconds. */
const music = Float32Array.from({ length: LENGTH }, (_, i) => 0.12 * Math.sin((2 * Math.PI * [262, 392, 523][Math.floor(i / RATE / 0.5) % 3] * i) / RATE));
/** A gliding voice with overtones, only where words are. */
let phase = 0;
const voice = Float32Array.from({ length: LENGTH }, (_, i) => {
	const second = i / RATE;
	phase += (2 * Math.PI * (140 + 25 * Math.sin(second * 7))) / RATE;
	return SPOKEN.some(([start, end]) => second > start && second < end) ? 0.1 * [1, 2, 3, 4, 5, 6].reduce((sum, n) => sum + Math.sin(phase * n) / n, 0) : 0;
});
/** How far below the voice everything else in `heard` is, in dB. */
function clean(heard: (i: number) => number, wanted: Float32Array = voice) {
	let both = 0, power = 0, rest = 0;
	for (let i = 0; i < LENGTH; i++) { both += heard(i) * wanted[i]; power += wanted[i] ** 2; }
	for (let i = 0; i < LENGTH; i++) rest += (heard(i) - (both / power) * wanted[i]) ** 2;
	return 10 * Math.log10((both / power) ** 2 * power / rest);
}
function parted(channels: 1 | 2, sample: (i: number, channel: number) => number, isBusy = busy) {
	const parts = pauseSeparator({ rate: RATE, channels, length: LENGTH, busy: isBusy, read: (from, count) => Float32Array.from({ length: count * channels }, (_, n) => {
		const i = from + Math.floor(n / channels);
		return i < 0 || i >= LENGTH ? 0 : sample(i, n % channels);
	}) });
	if (!parts) return null;
	const out = new Float32Array(LENGTH * channels);
	let at = 0;
	for (const part of parts.voice()) if (part) { out.set(part, at); at += part.length; }
	expect(at).toBe(out.length);
	return { out, centred: parts.centred() };
}

test("music that plays on in the pauses is taken from under the voice", () => {
	const before = clean((i) => voice[i] + music[i]);
	const { out } = parted(1, (i) => voice[i] + music[i])!;
	expect(clean((i) => out[i])).toBeGreaterThan(before + 6);
	// Where nobody speaks, the music is nearly gone.
	let left = 0, was = 0;
	for (let i = RATE / 2; i < 1.7 * RATE; i++) { left += out[i] ** 2; was += music[i] ** 2; }
	expect(left).toBeLessThan(was / 30);
});

test("a voice alone stays as it is", () => {
	const { out } = parted(1, (i) => voice[i])!;
	expect(clean((i) => out[i])).toBeGreaterThan(30);
});

test("in stereo the sides go too when the voice is in the middle, and a voice on one side is kept", () => {
	// New at every moment, so no pause tells of it: only its place does.
	const wide = Float32Array.from({ length: LENGTH }, (_, i) => 0.12 * Math.sin((2 * Math.PI * (300 + 60 * (i / RATE)) * i) / RATE));
	const middle = parted(2, (i, channel) => voice[i] + (channel ? -wide[i] : wide[i]))!;
	expect(middle.centred).toBe(true);
	expect(clean((i) => middle.out[i * 2])).toBeGreaterThan(clean((i) => voice[i] + wide[i]) + 8);
	const left = parted(2, (i, channel) => (channel ? 0 : voice[i] + music[i]))!;
	expect(left.centred).toBe(false);
	expect(clean((i) => left.out[i * 2])).toBeGreaterThan(clean((i) => voice[i] + music[i]) + 6);
});

test("without a moment in which nobody speaks there is nothing to learn from", () => {
	expect(parted(1, (i) => voice[i], () => true)).toBeNull();
});

test("a laugh without a word belongs to the voice, unless the music is what sounds like one", () => {
	const words = [{ text: "so", start: 1, end: 2 }], spans = [{ start: 3, end: 4, kind: "voice" as const }, { start: 5, end: 7, kind: "silent" as const }];
	expect(speechSpans(words, { spans, music: false })).toEqual([[0.88, 2.12], [2.88, 4.12]]);
	expect(speechSpans(words, { spans, music: true })).toEqual([[0.88, 2.12]]);
});

let folder = "";
beforeAll(async () => { folder = await fs.mkdtemp(path.join(os.tmpdir(), "pause-separate-")); });
afterAll(() => fs.rm(folder, { recursive: true, force: true }));

test("the two files are as long as the sound and add up to it", async () => {
	const samples = Int16Array.from(voice, (value, i) => Math.round((value + music[i]) * 32768)), head = Buffer.alloc(44);
	head.write("RIFF", 0); head.writeUInt32LE(36 + samples.byteLength, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
	head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(samples.byteLength, 40);
	const files = { file: path.join(folder, "in.wav"), voice: path.join(folder, "voice.wav"), background: path.join(folder, "background.wav") };
	await fs.writeFile(files.file, Buffer.concat([head, Buffer.from(samples.buffer)]));
	const words = SPOKEN.map(([start, end]) => ({ text: "la", start, end })), signal = new AbortController().signal;
	const listen: ListenTo = async () => ({ spans: [], music: false });
	await separateByPauses({ ...files, words, signal, listen });
	const [said, rest] = await Promise.all([files.voice, files.background].map(async (file) => {
		const bytes = await fs.readFile(file);
		expect(bytes.subarray(0, 44)).toEqual(head);
		return new Int16Array(bytes.buffer.slice(bytes.byteOffset + 44, bytes.byteOffset + bytes.length));
	}));
	expect(said.every((value, i) => value + rest[i] === samples[i])).toBe(true);
	expect(clean((i) => said[i])).toBeGreaterThan(clean((i) => samples[i]) + 6);
	// Listening for laughs can fail; the words are enough.
	await separateByPauses({ ...files, words, signal, listen: async () => { throw new Error("no ffmpeg"); } });
	await expect(separateByPauses({ ...files, words: [{ text: "la", start: 0, end: SECONDS }], signal, listen })).rejects.toThrow(NEEDS_PAUSE);
});
