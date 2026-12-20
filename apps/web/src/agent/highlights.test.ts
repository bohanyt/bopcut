import { describe, expect, test } from "bun:test";
import type { FootageWindow } from "./footage-index";
import { HIGHLIGHT_PREFIX, highlightCuts, highlightMoments, highlightNotes } from "./highlights";
import { parseHighlightArgs } from "../../scripts/highlights";

const window = (start: number, end: number, score = 1): FootageWindow => ({
	start, end, score, reasons: ["scene ×1"], signals: [{ kind: "scene", time: start + 2, strength: 0.9, detail: "cut, score 0.90" }, { kind: "silent-visual", time: start + 2, strength: 1, detail: "quiet within 2 s" }],
});
// The recording plays from 30 s of the file, at 200 s on the timeline, for 100 s at double speed (200 s of the file).
const clip = { start: 200, duration: 100, trimStart: 30, retime: { rate: 2 } };

describe("highlight review on the timeline", () => {
	test("each window over the clip becomes a note on the timeline, in rank order; windows outside the clip are left out", () => {
		const notes = highlightNotes([window(50, 70, 3), window(0, 20, 2), window(220, 236, 1.5), window(10, 40, 1)], clip);
		expect(notes.map(({ start, end }) => [start, end])).toEqual([[210, 220], [295, 300], [200, 205]]);
		expect(notes[0].text).toStartWith(`${HIGHLIGHT_PREFIX}1 · score 3 · scene (cut, score 0.90), silent-visual (quiet within 2 s). Keep this note`);
		expect(notes[2].text).toStartWith(`${HIGHLIGHT_PREFIX}3 · score 1`);
	});

	test("the windows of a recording without a clip become moments: whole words, named by what is said, or by the signals", () => {
		const words = ["eh", "itu", "suara", "apa"].map((text, i) => ({ text, start: 10 + i, end: 10.8 + i }));
		expect(highlightMoments([window(11.5, 13.2, 3), window(40, 60)], words)).toEqual([
			{ title: "itu suara apa", start: 11, end: 13.8, why: "scene (cut, score 0.90), silent-visual (quiet within 2 s)" },
			{ title: "scene ×1", start: 40, end: 60, why: "scene (cut, score 0.90), silent-visual (quiet within 2 s)" },
		]);
	});

	test("the notes left become parts of the file in timeline order; overlapping or touching notes become one part", () => {
		const notes = [
			{ time: 250, duration: 5, note: `${HIGHLIGHT_PREFIX}2 · …` },
			{ time: 210, duration: 10, note: `${HIGHLIGHT_PREFIX}1 · …` },
			// The person dragged this one to overlap the first and give it more setup.
			{ time: 206, duration: 6, note: `${HIGHLIGHT_PREFIX}4 · …` },
			{ time: 220, duration: 2, note: `${HIGHLIGHT_PREFIX}5 · …` },
			// The person's own note, a point note, and one past the clip's end are not parts.
			{ time: 230, duration: 5, note: "fix the colour here" },
			{ time: 240, note: `${HIGHLIGHT_PREFIX}3 · …` },
			{ time: 298, duration: 10, note: `${HIGHLIGHT_PREFIX}6 · …` },
		];
		expect(highlightCuts(notes, clip)).toEqual([{ start: 42, end: 74 }, { start: 130, end: 140 }, { start: 226, end: 230 }]);
	});

	test("the command line", () => {
		expect(parseHighlightArgs(["propose", "--project-id", "p1", "--clip", "rec", "--top", "5", "--pre", "8"])).toMatchObject({ command: "propose", clip: "rec", top: 5, window: { pre: 8 } });
		expect(parseHighlightArgs(["cut", "--project-id", "p1", "--clip", "rec"])).toMatchObject({ command: "cut", track: "Highlights" });
		expect(parseHighlightArgs(["propose", "--project-id", "p1", "--media", "talk.mp4"])).toMatchObject({ media: "talk.mp4", clip: undefined, top: 8 });
		expect(() => parseHighlightArgs(["propose", "--project-id", "p1", "--media", "talk.mp4", "--clip", "rec"])).toThrow("or --media");
		expect(() => parseHighlightArgs(["propose", "--project-id", "p1", "--media", "talk.mp4", "--top", "20"])).toThrow("from 1 to 12");
		expect(() => parseHighlightArgs(["cut", "--project-id", "p1", "--media", "talk.mp4"])).toThrow("--clip");
		expect(() => parseHighlightArgs(["make"])).toThrow("propose or cut");
		expect(() => parseHighlightArgs(["cut", "--project-id", "p1"])).toThrow("--clip");
		expect(() => parseHighlightArgs(["propose", "--project-id", "p1", "--clip", "rec", "--top", "0"])).toThrow("--top");
	});
});
