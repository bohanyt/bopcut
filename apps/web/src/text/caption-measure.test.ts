import { describe, expect, test } from "bun:test";
import { measureTextLayout } from "./primitives";

/** A canvas context whose text is 10 px per character, counting what it measures. */
function countingContext() {
	const measured: string[] = [];
	const ctx = {
		font: "", textBaseline: "alphabetic", textAlign: "left", letterSpacing: "0px",
		save() {}, restore() {},
		measureText(text: string) {
			measured.push(text);
			return { width: text.length * 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: text.length * 10 };
		},
	};
	return { ctx: ctx as unknown as CanvasRenderingContext2D, measured };
}

const caption = (content: string) => ({
	content, fontSize: 48, fontFamily: "Inter", fontWeight: "bold" as const, fontStyle: "normal" as const, textAlign: "center" as const,
	caption: { maxWidth: 200, noOrphan: false, wordSpacing: 0 },
});

describe("caption layout measuring", () => {
	test("each distinct word is measured once per layout, however often it repeats", () => {
		const words = Array.from({ length: 600 }, (_, i) => ["the", "game", "is", "out", "now", `w${i % 50}`][i % 6]);
		const { ctx, measured } = countingContext();
		const layout = measureTextLayout({ text: caption(words.join(" ")), canvasHeight: 1080, ctx });
		// The distinct words and the space once each, then each wrapped line once (for its metrics).
		expect(measured.length).toBe(new Set(words).size + 1 + layout.lines.length);
		expect(layout.lines.length).toBeGreaterThan(100);
	});

	test("repeated words are still placed and wrapped as before", () => {
		const { ctx } = countingContext();
		const layout = measureTextLayout({ text: caption("go go go now go later today"), canvasHeight: 1080, ctx });
		// 10 px per letter and space, 200 px lines: the first line is 150 px wide, "later" would make it 210.
		expect(layout.lines).toEqual(["go go go now go", "later today"]);
		expect(layout.wordRuns?.map((run) => [run.text, run.x, run.width])).toEqual([
			["go", -75, 20], ["go", -45, 20], ["go", -15, 20], ["now", 15, 30], ["go", 55, 20],
			["later", -55, 50], ["today", 5, 50],
		]);
		expect(layout.block.maxWidth).toBe(150);
	});
});
