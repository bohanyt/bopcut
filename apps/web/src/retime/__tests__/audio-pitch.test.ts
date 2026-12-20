import { afterAll, beforeAll, expect, test } from "bun:test";
import { TestAudioBuffer } from "@/media/__tests__/audio-buffer";
import { getElementParam } from "@/params/registry";
import { changedAttributes } from "@/clipboard/paste-attributes";
import { audio } from "@/timeline/__tests__/compound-fixtures";
import { createSpeedReader, needsSpeedReader } from "../audio-ramp";
import { pitchShift } from "../pitch";

const original = Object.getOwnPropertyDescriptor(globalThis, "AudioBuffer");
beforeAll(() => Object.defineProperty(globalThis, "AudioBuffer", { configurable: true, value: TestAudioBuffer }));
afterAll(() => {
	if (original) Object.defineProperty(globalThis, "AudioBuffer", original);
	else Reflect.deleteProperty(globalThis, "AudioBuffer");
});

const rate = 48_000;
/** 4 s of a 200 Hz tone with an overtone, quiet between 1 and 1.5 s. */
const sound = (i: number) => (i < 0 || i >= 4 * rate || (i >= rate && i < 1.5 * rate) ? 0 : 0.3 * Math.sin((2 * Math.PI * 200 * i) / rate) + 0.1 * Math.sin((2 * Math.PI * 600 * i) / rate));

async function play({ from = 0, seconds, blocks = rate, ...clip }: { from?: number; seconds: number; blocks?: number; trimStart?: number; params?: Record<string, unknown>; retime?: object }): Promise<Float32Array> {
	const read = createSpeedReader({
		clip: { trimStart: 0, ...clip } as never,
		readWindow: async (start, end) => {
			const first = Math.floor(start * rate);
			const buffer = new AudioBuffer({ numberOfChannels: 2, length: Math.ceil(end * rate) - first, sampleRate: rate });
			for (const channel of [0, 1]) buffer.getChannelData(channel).forEach((_, i, data) => { data[i] = sound(first + i); });
			return { buffer, start: first / rate };
		},
		sourceEnd: 4, firstFrame: from * rate, endFrame: (from + seconds) * rate, sampleRate: rate,
	});
	const out = new Float32Array(seconds * rate);
	for (let at = 0; at < out.length; at += blocks) out.set((await read(Math.min(blocks, out.length - at))).getChannelData(0), at);
	return out;
}
/** How strong one frequency is in a quarter of a second from `at` seconds. */
function level(data: Float32Array, frequency: number, at: number): number {
	let re = 0, im = 0;
	const n = rate / 4;
	for (let i = 0; i < n; i++) {
		const window = 1 - Math.cos((2 * Math.PI * i) / n), angle = (2 * Math.PI * frequency * i) / rate;
		re += data[at * rate + i] * window * Math.cos(angle);
		im += data[at * rate + i] * window * Math.sin(angle);
	}
	return (2 * Math.hypot(re, im)) / n;
}

test("a shift moves every tone by its semitones and leaves the timing, length and level", async () => {
	for (const semitones of [12, 7, -5, -12]) {
		const out = await play({ seconds: 4, params: { pitch: semitones } });
		const ratio = 2 ** (semitones / 12);
		for (const at of [0.25, 2, 3.5]) {
			expect(level(out, 200 * ratio, at)).toBeWithin(0.26, 0.33);
			expect(level(out, 600 * ratio, at)).toBeWithin(0.07, 0.12);
			expect(level(out, 200, at)).toBeLessThan(0.03);
		}
		const loudest = (from: number, to: number) => Math.max(...Array.from(out.subarray(from * rate, to * rate), Math.abs));
		expect(loudest(1.03, 1.47)).toBeLessThan(0.01);
		expect(loudest(0.9, 0.97)).toBeGreaterThan(0.25);
		expect(loudest(1.53, 1.6)).toBeGreaterThan(0.25);
	}
});

test("it goes on top of the speed: with the pitch kept, as a tape, and along a ramp", async () => {
	const ramp = { rate: 1, points: [{ time: 0, rate: 2, easing: "linear" }, { time: 480_000, rate: 2 }] };
	for (const retime of [{ rate: 2 }, ramp]) {
		expect(level(await play({ seconds: 2, params: { pitch: 12 }, retime: { ...retime, maintainPitch: true } }), 400, 1)).toBeWithin(0.26, 0.33);
		expect(level(await play({ seconds: 2, params: { pitch: 12 }, retime }), 800, 1)).toBeWithin(0.26, 0.33);
		expect(level(await play({ seconds: 2, params: { pitch: -12 }, retime }), 200, 1)).toBeWithin(0.26, 0.33);
	}
});

test("the size of the blocks read makes no difference, and it can start in the middle", async () => {
	const whole = await play({ seconds: 2, params: { pitch: 4 } });
	expect(await play({ seconds: 2, params: { pitch: 4 }, blocks: 30_011 })).toEqual(whole);
	const middle = await play({ from: 1.75, seconds: 2, params: { pitch: 4 } });
	expect(level(middle, 200 * 2 ** (4 / 12), 0.25)).toBeWithin(0.26, 0.33);
	expect(Math.max(...Array.from(middle.subarray(0, 480), Math.abs))).toBeGreaterThan(0.2);
});

test("only a clip with a shift needs it; a wrong value is held to the range or left out", () => {
	expect([{}, { pitch: 0 }, { pitch: "up" }, { pitch: Number.NaN }].map((params) => needsSpeedReader({ params }))).toEqual([false, false, false, false]);
	expect(needsSpeedReader({ params: { pitch: 0.1 } })).toBe(true);
	expect(needsSpeedReader({ retime: { rate: 2, maintainPitch: true } })).toBe(true);
	expect([pitchShift({ pitch: 40 }), pitchShift({ pitch: -40 }), pitchShift(undefined)]).toEqual([12, -12, 0]);
	const clip = audio("voice", 0, 4, 0);
	expect(getElementParam({ element: clip, key: "pitch" })).toMatchObject({ type: "number", min: -12, max: 12, default: 0 });
	clip.params = { ...clip.params, pitch: -3 };
	expect(changedAttributes(clip)).toMatchObject({ pitch: -3 });
});

test("a cut in a held sound goes on without a click: at another speed with the pitch kept, and with a shift", async () => {
	const ticks = 120_000;
	for (const [speed, clip] of [[1.5, { retime: { rate: 1.5, maintainPitch: true } }], [0.8, { retime: { rate: 0.8, maintainPitch: true } }], [1, { params: { pitch: -5 } }], [1, { params: { pitch: 3 } }]] as const) {
		for (const cut of [0.2, 0.313, 0.401]) {
			const before = await play({ seconds: cut, trimStart: 1.6 * ticks, ...clip });
			const after = await play({ seconds: 0.2, trimStart: (1.6 + cut * speed) * ticks, ...clip });
			let step = 0;
			for (let i = 2_000; i < before.length - 2_000; i++) step = Math.max(step, Math.abs(before[i] - before[i - 1]));
			// About as far apart as two samples of the sound itself (0.3 when the pieces end and start wherever).
			expect(Math.abs(after[0] - before.at(-1)!)).toBeLessThan(2 * step);
		}
	}
});
