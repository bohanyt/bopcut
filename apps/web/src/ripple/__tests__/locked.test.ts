import { expect, test } from "bun:test";
import type { SceneTracks, TimelineElement } from "@/timeline/types";
import { t, video } from "@/timeline/__tests__/compound-fixtures";
import { applyRippleAdjustments, computeRippleAdjustments } from "@/ripple";

const main = (elements: TimelineElement[]): SceneTracks => ({
	overlay: [],
	main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements } as SceneTracks["main"],
	audio: [],
});
const locked = (element: TimelineElement) => ({ ...element, locked: true }) as TimelineElement;
const spans = (tracks: SceneTracks) =>
	Object.fromEntries(tracks.main.elements.map(({ id, startTime, duration }) => [id, [startTime / t(1), (startTime + duration) / t(1)]]));

function ripple(before: SceneTracks, after: SceneTracks) {
	return applyRippleAdjustments({ tracks: after, adjustments: computeRippleAdjustments({ beforeTracks: before, afterTracks: after }) });
}

test("a ripple stops at a locked clip: it and the clips after it stay", () => {
	const a = video("a", 0, 4);
	const b = video("b", 4, 2);
	const c = locked(video("c", 8, 2));
	const d = video("d", 10, 2);
	const before = main([a, b, c, d]);
	// Deleting A moves B back, up to the locked C; C and D stay.
	expect(spans(ripple(before, main([b, c, d])))).toEqual({ b: [0, 2], c: [8, 10], d: [10, 12] });
	// Deleting right before a locked clip leaves the gap.
	expect(spans(ripple(main([a, locked(b), d]), main([locked(b), d])))).toEqual({ b: [4, 6], d: [10, 12] });
	// A gap after the locked clip still closes.
	const e = video("e", 12, 2);
	expect(spans(ripple(main([a, b, c, d, e]), main([a, b, c, e])))).toEqual({ a: [0, 4], b: [4, 6], c: [8, 10], e: [10, 12] });
	// Two gaps, one on each side of the lock: each closes up to it.
	expect(spans(ripple(main([a, b, c, d, e]), main([b, c, e])))).toEqual({ b: [0, 2], c: [8, 10], e: [10, 12] });
	// On a locked track nothing moves.
	const lockedTrack = (tracks: SceneTracks): SceneTracks => ({ ...tracks, main: { ...tracks.main, locked: true } });
	expect(spans(ripple(lockedTrack(main([a, b, d])), lockedTrack(main([b, d]))))).toEqual({ b: [4, 6], d: [10, 12] });
	// Without a lock, everything after moves back.
	expect(spans(ripple(main([a, b, video("c", 8, 2), d]), main([b, video("c", 8, 2), d])))).toEqual({ b: [0, 2], c: [4, 6], d: [6, 8] });
});
