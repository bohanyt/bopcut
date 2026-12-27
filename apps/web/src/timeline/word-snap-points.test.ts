import { expect, test } from "bun:test";
import type { SceneTracks, TextElement, TextTrack } from "@/timeline";
import { buildSnapIndex, resolveIndexedSnap, resolveTimelineSnap } from "@/timeline/snapping";
import { getWordSnapPoints, hasTimedWords } from "@/timeline/word-snap-points";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";

const s = (seconds: number) => mediaTime({ ticks: Math.round(seconds * TICKS_PER_SECOND) });
const fps = { numerator: 30, denominator: 1 };
const caption = (id: string, start: number, duration: number, starts: number[], more: Partial<TextElement> = {}): TextElement => ({
	id, type: "text", name: id, startTime: s(start), duration: s(duration), trimStart: s(0), trimEnd: s(0), params: { content: id },
	caption: { approximate: false, words: starts.map((at, index) => ({ text: `w${index}`, start: at, end: at + 0.2 })) },
	...more,
}) as TextElement;
const scene = (elements: TextElement[], more: Partial<TextTrack> = {}): SceneTracks => ({
	overlay: [{ id: "captions", type: "text", name: "Captions", hidden: false, elements, ...more } as TextTrack],
	main: { id: "main", type: "video", name: "Main", muted: false, hidden: false, elements: [] },
	audio: [],
}) as unknown as SceneTracks;
const times = (tracks: SceneTracks, exclude?: string[]) => getWordSnapPoints({ tracks, fps, excludeElementIds: exclude && new Set(exclude) }).map(({ time }) => +(time / TICKS_PER_SECOND).toFixed(4));

test("each word a caption shows is a snap point where it starts, on whole frames", () => {
	expect(times(scene([caption("a", 2, 2, [0, 0.51, 1])]))).toEqual([2, 2.5, 3]);
	// A caption with its first half trimmed off shows only its later words, at their own moments.
	expect(times(scene([caption("a", 3, 1, [0, 0.5, 1, 1.5], { trimStart: s(1) })]))).toEqual([3, 3.5]);
});

test("words that move with the edit, are hidden, or have no heard times are none", () => {
	const linked = caption("a", 0, 1, [0, 0.5], { captionOf: "voice" });
	expect(times(scene([linked, caption("b", 1, 1, [0])]), ["voice"])).toEqual([1]);
	expect(times(scene([linked, caption("b", 1, 1, [0])]), ["b"])).toEqual([0, 0.5]);
	expect(times(scene([linked], { hidden: true }))).toEqual([]);
	const spread = caption("c", 0, 1, [0, 0.5]);
	const guessed = { ...spread, caption: { ...spread.caption!, approximate: true } };
	expect(times(scene([guessed]))).toEqual([]);
	// One word typed in later: only that one has no time of its own.
	const fixed = { ...spread, caption: { approximate: true, words: spread.caption!.words.map((word, index) => (index ? word : { ...word, approximate: true })) } };
	expect(times(scene([fixed]))).toEqual([0.5]);
	expect(hasTimedWords(scene([fixed]).overlay[0])).toBe(true);
	expect([linked, guessed].map((element) => hasTimedWords(scene([element]).overlay[0]))).toEqual([true, false]);
});

test("between two words there is room to stop, however far the timeline is zoomed out", () => {
	// The same words in a second language, at the same moments, change nothing.
	const points = getWordSnapPoints({ tracks: scene([caption("a", 0, 2, [0, 0.4, 0.8]), caption("b", 0, 2, [0, 0.4, 0.8])]), fps });
	expect(points).toHaveLength(3);
	const at = (seconds: number) => {
		const reach = { targetTime: s(seconds), maxSnapDistance: s(5) };
		const found = resolveIndexedSnap({ ...reach, index: buildSnapIndex({ points }) });
		expect(resolveTimelineSnap({ ...reach, snapPoints: points })).toEqual(found);
		return +(found.snappedTime / TICKS_PER_SECOND).toFixed(4);
	};
	expect([0.05, 0.32, 0.45].map(at)).toEqual([0, 0.4, 0.4]);
	expect([0.2, 0.55].map(at)).toEqual([0.2, 0.55]);
});
