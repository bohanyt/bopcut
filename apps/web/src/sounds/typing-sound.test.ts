import { expect, test } from "bun:test";
import { KEY_SECONDS, TYPING_RATE, typingSound } from "./typing-sound";

const loudest = (samples: Float32Array, from: number, to: number) =>
	samples.slice(Math.round(from * TYPING_RATE), Math.round(to * TYPING_RATE)).reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);

test("each key is heard at its moment, with quiet between, and no key is louder than -10 dB", () => {
	const samples = typingSound([{ at: 1.1, kind: "letter" }, { at: 1.4, kind: "space" }, { at: 1.8, kind: "back" }], 1);
	expect(samples.length / TYPING_RATE).toBeCloseTo(0.8 + KEY_SECONDS, 3);
	for (const at of [0.1, 0.4, 0.8]) expect(loudest(samples, at, at + 0.02)).toBeGreaterThan(0.1);
	for (const [from, to] of [[0, 0.099], [0.231, 0.399], [0.531, 0.799]]) expect(loudest(samples, from, to)).toBe(0);
	expect(loudest(samples, 0, 1)).toBeCloseTo(0.32, 3);
	// It ends without a click.
	expect(Math.abs(samples[samples.length - 1])).toBeLessThan(0.001);
});

test("the same text always sounds the same, and its keys differ from each other", () => {
	const keys = [0, 0.3].map((at) => ({ at, kind: "letter" as const }));
	const samples = typingSound(keys);
	expect(typingSound(keys)).toEqual(samples);
	const [first, second] = keys.map(({ at }) => samples.slice(at * TYPING_RATE, at * TYPING_RATE + 960));
	expect(first).not.toEqual(second);
	expect(typingSound([])).toHaveLength(Math.ceil(KEY_SECONDS * TYPING_RATE));
});
