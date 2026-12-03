import { expect, test } from "bun:test";
import { soundSpans } from "./sound-edges";

const sampleRate = 1000;
const bucketSize = 10;
/** Levels for `seconds` of source: loud inside the given spans, a faint noise elsewhere. */
function summary(seconds: number, loud: [number, number][]) {
	const amplitudes = new Float32Array(Math.round((seconds * sampleRate) / bucketSize));
	for (let i = 0; i < amplitudes.length; i++) {
		const at = (i * bucketSize) / sampleRate;
		amplitudes[i] = loud.some(([start, end]) => at >= start - 1e-9 && at < end - 1e-9) ? 0.5 : 0.001;
	}
	return { amplitudes, bucketSize, sampleRate };
}
const round = (spans: { start: number; end: number }[]) => spans.map(({ start, end }) => [Math.round(start * 100) / 100, Math.round(end * 100) / 100]);

test("sound spans run from just before each sound to just after it, with short gaps inside", () => {
	const levels = summary(3, [[0.5, 1.2], [1.3, 1.4], [1.6, 2.5]]);
	// The 0.1 s gap at 1.2 s is too short to cut in; the 0.2 s gap at 1.4 s is a place to cut.
	expect(round(soundSpans(levels))).toEqual([[0.47, 1.43], [1.57, 2.53]]);
	// Worked out once per summary.
	expect(soundSpans(levels)).toBe(soundSpans(levels));
});

test("a source with no sound above its noise, or with no quiet, has no spans", () => {
	expect(soundSpans(summary(2, []))).toEqual([]);
	expect(soundSpans(summary(2, [[0, 2]]))).toEqual([]);
});
