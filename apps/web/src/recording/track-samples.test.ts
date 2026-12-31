import { afterEach, beforeEach, expect, test } from "bun:test";
import { TrackSamples } from "./track-samples";

const RATE = 48000;
const original = { processor: Reflect.get(globalThis, "MediaStreamTrackProcessor"), now: performance.now };
/** The page's clock in ms. The stamps of the samples are on another one, `BASE` ahead. */
let clock = 0;
const BASE = 5_000_000;
let device: ReadableStreamDefaultController<AudioData>;

beforeEach(() => {
	clock = 1000;
	performance.now = () => clock;
	Reflect.set(globalThis, "MediaStreamTrackProcessor", class {
		readable = new ReadableStream<AudioData>({ start: (controller) => { device = controller; } });
	});
});
afterEach(() => {
	performance.now = original.now;
	Reflect.set(globalThis, "MediaStreamTrackProcessor", original.processor);
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
/** 10 ms of sound captured from `at` on (ms on the page's clock), every sample of a channel at its level. */
const sound = (at: number, levels = [0.5], sampleRate = RATE) => ({
	timestamp: (BASE + at) * 1000, numberOfFrames: sampleRate / 100, numberOfChannels: levels.length, sampleRate,
	copyTo: (into: Float32Array, { planeIndex }: { planeIndex: number }) => into.fill(levels[planeIndex]), close: () => {},
}) as unknown as AudioData;
/** The microphone from `from` to `to`, each sound handed over 3 ms after its end. */
async function speak(from: number, to: number, levels?: number[]) {
	for (let at = from; at < to; at += 10) {
		clock = at + 13;
		device.enqueue(sound(at, levels));
		await settle();
	}
}
const open = (onLost = () => {}) => new TrackSamples({} as MediaStreamTrack, onLost);
const length = (chunks: Int16Array[]) => chunks.reduce((sum, chunk) => sum + chunk.length, 0);

test("a take has every sample from its start to its stop, as one channel", async () => {
	const samples = open();
	await speak(1000, 1100);
	let first = 0;
	samples.start((frame) => { first = frame; });
	await speak(1100, 1300, [1, 0]);
	// The sound at 1100 got here 3 ms after it was captured.
	expect(first).toBe((1103 / 1000) * RATE);
	expect(samples.getTime()).toBe(1.303);
	clock = 1308;
	const stopping = samples.stop();
	// What was said up to the press is still on its way.
	await speak(1300, 1320, [1, 0]);
	const { chunks, complete } = await stopping;
	expect(complete).toBe(true);
	expect(length(chunks)).toBe(0.21 * RATE);
	expect(chunks.every((chunk) => chunk.every((sample) => sample === Math.round(32767 / 2)))).toBe(true);
});

test("a page that was too busy to take the samples still knows when they were spoken", async () => {
	const samples = open();
	await speak(1000, 1100);
	// Half a second of them at once.
	clock = 1620;
	for (let at = 1100; at < 1600; at += 10) device.enqueue(sound(at));
	let first = 0;
	samples.start((frame) => { first = frame; });
	await settle();
	expect(first).toBe((1103 / 1000) * RATE);
	const stopping = samples.stop();
	await speak(1600, 1630);
	const { chunks, complete } = await stopping;
	expect([length(chunks), complete]).toEqual([0.52 * RATE, true]);
});

test("samples lost on the way leave silence in their place, and the take is said to miss some", async () => {
	const samples = open();
	await speak(1000, 1050);
	samples.start(() => {});
	await speak(1050, 1100);
	await speak(1300, 1400);
	const stopping = samples.stop();
	await speak(1400, 1410);
	const { chunks, complete } = await stopping;
	expect(complete).toBe(false);
	expect(length(chunks)).toBe(0.36 * RATE);
	const all = chunks.flatMap((chunk) => [...chunk]);
	expect(all[0.1 * RATE]).toBe(0);
	expect(all[0.24 * RATE]).toBe(0);
	expect(all[0.26 * RATE]).not.toBe(0);
});

test("a take that starts again has only what comes from then on, and does not miss what was lost before", async () => {
	const samples = open();
	await speak(1000, 1050);
	let first = 0;
	const start = () => samples.start((frame) => { first = frame; });
	start();
	await speak(1050, 1100);
	await speak(1300, 1400);
	start();
	await speak(1400, 1500);
	expect(first).toBe((1403 / 1000) * RATE);
	const stopping = samples.stop();
	await speak(1500, 1510);
	const { chunks, complete } = await stopping;
	expect([length(chunks), complete]).toEqual([0.11 * RATE, true]);
});

test("a microphone that falls silent does not hold the take", async () => {
	const samples = open();
	samples.start(() => {});
	await speak(1000, 1100);
	clock = 1200;
	const { chunks, complete } = await samples.stop(40);
	expect([length(chunks), complete]).toEqual([0.1 * RATE, false]);
});

test("another device in the middle of a take ends it with what there was; before a take it is used", async () => {
	let lost = 0;
	const samples = open(() => { lost++; });
	device.enqueue(sound(1000, [0.5], 16000));
	await settle();
	expect(samples.sampleRate).toBe(16000);
	await speak(1010, 1060);
	expect(samples.sampleRate).toBe(RATE);
	samples.start(() => {});
	await speak(1060, 1100);
	device.enqueue(sound(1100, [0.5], 16000));
	await settle();
	expect(lost).toBe(1);
	const { chunks } = await samples.stop();
	expect(length(chunks)).toBe(0.04 * RATE);
});

test("samples that cannot be read end the take, which is said to miss some", async () => {
	const error = console.error;
	console.error = () => {};
	try {
		let lost = 0;
		const samples = open(() => { lost++; });
		samples.start(() => {});
		await speak(1000, 1100);
		device.enqueue({ ...sound(1100), copyTo: () => { throw new Error("no such format"); } } as unknown as AudioData);
		await settle();
		expect(lost).toBe(1);
		const { chunks, complete } = await samples.stop();
		expect([length(chunks), complete]).toEqual([0.1 * RATE, false]);
	} finally {
		console.error = error;
	}
});

test("a track that ends gives what arrived", async () => {
	const samples = open();
	samples.start(() => {});
	await speak(1000, 1100);
	device.close();
	await settle();
	expect(length((await samples.stop()).chunks)).toBe(0.1 * RATE);
});
