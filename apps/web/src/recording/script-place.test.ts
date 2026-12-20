import { expect, test } from "bun:test";
import { PHONE_SCRIPT_SHARE, SCRIPT_SHARE, scriptGoesBeside } from "./script-place";

const beside = (sizes: Omit<Parameters<typeof scriptGoesBeside>[0], "scriptShare">, scriptShare = SCRIPT_SHARE) => scriptGoesBeside({ ...sizes, scriptShare });
const portrait = { width: 1080, height: 1920 };
const landscape = { width: 1920, height: 1080 };

test("a portrait video keeps its height with the script beside it", () => {
	expect(beside({ area: { width: 760, height: 430 }, canvas: portrait })).toBe(true);
});

test("a landscape video keeps its width with the script above it", () => {
	expect(beside({ area: { width: 760, height: 560 }, canvas: landscape })).toBe(false);
	// A wide, low area has width to spare.
	expect(beside({ area: { width: 1200, height: 380 }, canvas: landscape })).toBe(true);
});

test("without the width for the lines, as on a phone, the script goes above", () => {
	expect(beside({ area: { width: 344, height: 440 }, canvas: portrait }, PHONE_SCRIPT_SHARE)).toBe(false);
	expect(beside({ area: { width: 0, height: 0 }, canvas: portrait })).toBe(false);
});
