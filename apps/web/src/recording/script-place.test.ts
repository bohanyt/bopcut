import { expect, test } from "bun:test";
import { scriptGoesBeside } from "./script-place";

const portrait = { width: 1080, height: 1920 };
const landscape = { width: 1920, height: 1080 };

test("a portrait video keeps its height with the script beside it", () => {
	expect(scriptGoesBeside({ area: { width: 760, height: 430 }, canvas: portrait })).toBe(true);
});

test("a landscape video keeps its width with the script above it", () => {
	expect(scriptGoesBeside({ area: { width: 760, height: 560 }, canvas: landscape })).toBe(false);
	// A wide, low area has width to spare.
	expect(scriptGoesBeside({ area: { width: 1200, height: 380 }, canvas: landscape })).toBe(true);
});

test("without the width for the lines, as on a phone, the script goes above", () => {
	expect(scriptGoesBeside({ area: { width: 360, height: 400 }, canvas: portrait })).toBe(false);
	expect(scriptGoesBeside({ area: { width: 0, height: 0 }, canvas: portrait })).toBe(false);
});
