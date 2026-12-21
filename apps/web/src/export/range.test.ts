import { expect, test } from "bun:test";
import { TICKS_PER_SECOND } from "@/wasm/ticks";
import { exportPart, linesInPart, partFileLabel } from "./range";

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND);
const fps = { numerator: 30, denominator: 1 };

test("a part starts and ends on whole frames within the timeline; one that covers all of it is the whole timeline", () => {
	const total = T(10);
	expect(exportPart({ range: undefined, total, fps })).toBeNull();
	expect(exportPart({ range: {}, total, fps })).toBeNull();
	expect(exportPart({ range: { start: 0, end: T(12) }, total, fps })).toBeNull();
	expect(exportPart({ range: { start: T(3), end: T(6) }, total, fps })).toEqual({ start: T(3), end: T(6) });
	// An In alone goes to the end, an Out alone starts at the start.
	expect(exportPart({ range: { start: T(3) }, total, fps })).toEqual({ start: T(3), end: total });
	expect(exportPart({ range: { end: T(3) }, total, fps })).toEqual({ start: 0, end: T(3) });
	// 1.01 s is nearest to frame 30, 2.02 s to frame 61.
	expect(exportPart({ range: { start: T(1.01), end: T(2.02) }, total, fps })).toEqual({ start: T(1), end: T(61 / 30) });
	// NTSC frames.
	const ntsc = exportPart({ range: { start: T(1), end: T(2) }, total, fps: { numerator: 30000, denominator: 1001 } });
	expect(ntsc).toEqual({ start: Math.round((30 * 1001 * TICKS_PER_SECOND) / 30000), end: Math.round((60 * 1001 * TICKS_PER_SECOND) / 30000) });
});

test("a part without a whole frame is empty: past the end, or shorter than a frame", () => {
	const total = T(10);
	expect(exportPart({ range: { start: T(10) }, total, fps })).toBe("empty");
	expect(exportPart({ range: { start: T(15), end: T(20) }, total, fps })).toBe("empty");
	expect(exportPart({ range: { start: T(2), end: T(2.01) }, total, fps })).toBe("empty");
});

test("lines of a part count from its start and are cut at its ends", () => {
	const lines = [{ start: 0, end: 1, text: "before" }, { start: 2, end: 4, text: "in" }, { start: 5, end: 7, text: "out" }, { start: 6, end: 8, text: "after" }];
	expect(linesInPart(lines, null)).toEqual(lines);
	expect(linesInPart(lines, { start: T(3), end: T(6) })).toEqual([{ start: 0, end: 1, text: "in" }, { start: 2, end: 3, text: "out" }]);
});

test("a part's place in a file name has no colon", () => {
	expect(partFileLabel({ start: T(3), end: T(80) })).toBe("0m03s-1m20s");
	expect(partFileLabel({ start: T(2.5), end: T(61.25) })).toBe("0m02.5s-1m01.3s");
});
