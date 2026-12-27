import { expect, test } from "bun:test";
import { NOBODY, chanceOf, nobodyToken, segmentsAt, speechSpans } from "./speech-map";

const RATE = 1000;
/** A steady sound of `seconds`, marked with speech (0.4 loud) at `spoken` and music (0.2 loud) elsewhere. */
function recording(seconds: number, spoken: [number, number][]) {
	const audio = new Float32Array(seconds * RATE).fill(0.2);
	for (const [start, end] of spoken) audio.fill(0.4, start * RATE, end * RATE);
	return audio;
}
/** A model that hears speech where it lasts half a second in what it is given, and is a little unsure over long music. */
function listener() {
	const asked: [number, number][] = [];
	const nobody = async (sound: Float32Array) => {
		asked.push([sound.byteOffset / 4 / RATE, sound.length / RATE]);
		const spoken = sound.reduce((sum, sample) => sum + (sample > 0.3 ? 1 : 0), 0) / RATE;
		return spoken >= 0.5 ? 0.1 : sound.length > 2 * RATE ? 0.6 : 0.9;
	};
	return { asked, nobody };
}

test("speech is found between music, to the piece it starts and stops in", async () => {
	const { nobody } = listener();
	expect(await speechSpans({ audio: recording(52, [[14, 42]]), nobody, rate: RATE })).toEqual([{ start: 13.5, end: 42.5 }]);
	expect(await speechSpans({ audio: recording(60, [[3, 5], [45, 46]]), nobody, rate: RATE })).toEqual([{ start: 1.5, end: 6.5 }, { start: 43.5, end: 46.5 }]);
});

test("music alone, silence and an empty recording have no speech", async () => {
	const { nobody, asked } = listener();
	expect(await speechSpans({ audio: recording(28, []), nobody, rate: RATE })).toEqual([]);
	asked.length = 0;
	expect(await speechSpans({ audio: new Float32Array(30 * RATE), nobody, rate: RATE })).toEqual([]);
	expect(await speechSpans({ audio: new Float32Array(0), nobody, rate: RATE })).toEqual([]);
	expect(asked).toEqual([]);
});

test("a voice with pauses and nothing under it is taken whole, without asking the model", async () => {
	const { nobody, asked } = listener();
	const voice = recording(26, []);
	for (let at = 1; at < 26; at += 2) voice.fill(0, at * RATE, (at + 0.3) * RATE);
	expect(await speechSpans({ audio: voice, nobody, rate: RATE })).toEqual([{ start: 0, end: 26 }]);
	expect(asked).toEqual([]);
});

test("busy speech the model doubts as a whole stays, when it hears it in one piece", async () => {
	const audio = recording(20, [[6, 8]]);
	const nobody = async (sound: Float32Array) => (sound.length > 2 * RATE ? 0.81 : sound.some((sample) => sample > 0.3) ? 0.6 : 0.9);
	expect(await speechSpans({ audio, nobody, rate: RATE })).toEqual([{ start: 5.5, end: 8.5 }]);
});

test("a word that the pieces cut in two keeps its whole window", async () => {
	const nobody = async (sound: Float32Array) => (sound.length > 2 * RATE ? 0.3 : 0.95);
	expect(await speechSpans({ audio: recording(10, []), nobody, rate: RATE })).toEqual([{ start: 0, end: 10 }]);
});

test("an answer that is no number leaves the recording whole", async () => {
	expect(await speechSpans({ audio: recording(25, []), nobody: async () => Number.NaN, rate: RATE })).toEqual([{ start: 0, end: 25 }]);
});

test("the share asked about rises to one", async () => {
	const shares: number[] = [];
	await speechSpans({ audio: recording(31, []), nobody: async () => 0, rate: RATE, onWindow: (share) => shares.push(share) });
	expect(shares).toEqual([10 / 31, 20 / 31, 1]);
});

test("what is heard in a span gets its time in the recording, and ends with the span", () => {
	const segments = [{ text: " One", start: 0, end: 2 }, { text: " two", start: 2, end: 9 }, { text: " made up", start: 8, end: 9 }];
	expect(segmentsAt(segments, { start: 13.5, end: 20 })).toEqual([{ text: " One", start: 13.5, end: 15.5 }, { text: " two", start: 15.5, end: 20 }]);
});

test("the version 3 models are not asked: they never say that nobody speaks", () => {
	expect(nobodyToken(50363)).toBe(50362);
	expect(nobodyToken(50364)).toBeNull();
	expect(nobodyToken(undefined)).toBeNull();
});

test("a token's chance among a model's scores", () => {
	expect(chanceOf([0, 0, 0, 0], 2)).toBeCloseTo(0.25);
	expect(chanceOf([1000, 990, 0], 0)).toBeGreaterThan(NOBODY);
	expect(chanceOf([Number.NaN, 1], 1)).toBeNaN();
});
