import { describe, expect, test } from "bun:test";
import { chapterLines, chapterTime, concatList, loudnessSpread, noteChapters, parseBlackSpans, parseIntegratedLoudness, partStarts } from "./series";
import { parseSeriesArgs } from "../../scripts/series";

describe("a series of projects as one video", () => {
	test("parts start where the previous ones end, and chapters read the way YouTube expects", () => {
		const parts = [{ name: "Pembuka", duration: 56.633 }, { name: "Leonida", duration: 94.567 }, { name: "Race", duration: 3600 }, { name: "Penutup", duration: 8 }];
		expect(partStarts(parts)).toEqual([0, 56.633, 151.2, 3751.2]);
		expect(chapterTime(3751.2)).toBe("1:02:31");
		const chapters = chapterLines(parts);
		expect(chapters.text).toBe("0:00 Pembuka\n0:56 Leonida\n2:31 Race\n1:02:31 Penutup");
		expect(chapters.warnings).toEqual(["Penutup is shorter than 10 s; YouTube needs chapters of at least 10 s"]);
	});

	test("chapter notes on a part's timeline add chapters inside it, at the part's start plus the note's time (#1162)", () => {
		const parts = [
			{ name: "Pembuka", duration: 56.633 },
			{ name: "Ngobrol", duration: 400, chapters: [{ at: 0.4, title: "Tamu datang" }, { at: 130, title: "Guest intro" }, { at: 135, title: "Too close" }, { at: 500, title: "Past" }] },
			{ name: "Penutup", duration: 30 },
		];
		const chapters = chapterLines(parts);
		// A note in the part's first second names its chapter; 56.633 + 2:10 = 3:06.
		expect(chapters.text).toBe("0:00 Pembuka\n0:56 Tamu datang\n3:06 Guest intro\n3:11 Too close\n7:36 Penutup");
		expect(chapters.warnings).toEqual([
			"The chapter note Past at 8:20 is past the end of Ngobrol",
			"Guest intro is shorter than 10 s; YouTube needs chapters of at least 10 s",
		]);
	});

	test("chapters show whole seconds once, add up exactly, and stop at their part's end", () => {
		// Two notes that show the same second: the first is kept. Two in a part's first second: the first names it.
		const same = chapterLines([
			{ name: "Intro", duration: 60, chapters: [{ at: 0.2, title: "Cold open" }, { at: 0.7, title: "Also open" }, { at: 15.1, title: "A" }, { at: 15.8, title: "B" }, { at: 30, title: "C" }] },
		]);
		expect(same.text).toBe(["0:00 Cold open", "0:15 A", "0:30 C"].join("\n"));
		expect(same.warnings).toEqual([
			"The chapter note Also open shows the same time as Cold open (0:00) and is left out",
			"The chapter note B shows the same time as A (0:15) and is left out",
		]);
		// 10.1 + 10.2 + 9.7 is 30 s, not a hair under it.
		const sum = chapterLines([{ name: "One", duration: 10.1 }, { name: "Two", duration: 10.2 }, { name: "Three", duration: 20, chapters: [{ at: 9.7, title: "Turn" }] }]);
		expect(sum.text).toBe(["0:00 One", "0:10 Two", "0:20 Three", "0:30 Turn"].join("\n"));
		expect(sum.warnings).not.toContain("Three is shorter than 10 s; YouTube needs chapters of at least 10 s");
		// The export rounds its duration to the millisecond: a note at the very end of 307 frames at 29.97 fps is past it.
		const end = chapterLines([{ name: "A", duration: 10.244, chapters: [{ at: 307 * 1001 / 30000, title: "End" }] }, { name: "B", duration: 30 }, { name: "C", duration: 30 }]);
		expect(end.text).toBe(["0:00 A", "0:10 B", "0:40 C"].join("\n"));
		expect(end.warnings[0]).toBe("The chapter note End at 0:10 is past the end of A");
		// A note just before the end still counts; one at frame 989 of 29.97 fps is 0:32, not the next part's 0:33.
		const near = chapterLines([
			{ name: "A", duration: 33.2, chapters: [{ at: 10.499, title: "Late" }, { at: 989 * 1001 / 30000, title: "Frame 989" }] },
			{ name: "B", duration: 30, chapters: [{ at: 0, title: "B opens" }] },
		]);
		expect(near.text).toBe(["0:00 A", "0:10 Late", "0:32 Frame 989", "0:33 B opens"].join("\n"));
		expect(chapterLines([{ name: "A", duration: 10.5, chapters: [{ at: 10.499, title: "Last" }] }, { name: "B", duration: 30 }, { name: "C", duration: 30 }]).text)
			.toContain("0:10 Last");
		// YouTube needs three chapters.
		expect(chapterLines([{ name: "A", duration: 30 }, { name: "B", duration: 30 }]).warnings).toEqual(["YouTube shows chapters only when there are at least 3; there are 2"]);
	});

	test("chapter notes are read from the scene the export renders, first line only", () => {
		const t = (seconds: number) => seconds * 120_000;
		const scene = (id: string, notes: [number, string][], extra: object = {}) => ({
			id, isMain: id === "main", bookmarks: notes.map(([time, note]) => ({ time: t(time), note })), ...extra,
		});
		const project = {
			currentSceneId: "main",
			scenes: [
				scene("main", [[200, "bab: Penutup\nmore words"], [5, "fix this cut"], [130, "Chapter:  Guest intro "], [140, "Chapter:"]]),
				scene("other", [[10, "Chapter: Other scene"]]),
				scene("inside", [[20, "Chapter: In a compound"]], { kind: "compound" }),
			],
		};
		expect(noteChapters(project as never)).toEqual([{ at: 130, title: "Guest intro" }, { at: 200, title: "Penutup" }]);
		// The scene the project was left on; inside a compound clip, the main scene.
		expect(noteChapters({ ...project, navigation: { currentSceneId: "other" } } as never)).toEqual([{ at: 10, title: "Other scene" }]);
		expect(noteChapters({ ...project, navigation: { currentSceneId: "inside" } } as never)).toHaveLength(2);
		// The scene the export answered it rendered comes first.
		expect(noteChapters(project as never, "other")).toEqual([{ at: 10, title: "Other scene" }]);
		// Not in this copy of the project: no notes from another scene.
		expect(noteChapters(project as never, "gone")).toBeNull();
		// A scene saved without notes has none.
		expect(noteChapters({ scenes: [{ id: "bare", isMain: true }] } as never, "bare")).toEqual([]);
		// A note without a usable time is left out, as the editor drops it.
		expect(noteChapters({ scenes: [{ id: "main", isMain: true, bookmarks: [{ time: null, note: "Chapter: Lost" }, { time: -1, note: "Chapter: Before" }] }] } as never)).toEqual([]);
		expect(noteChapters({})).toEqual([]);
	});

	test("the concat list quotes paths the way ffmpeg reads them", () => {
		expect(concatList(["C:\\exports\\part 1.mp4", "/w/it's.mp4"])).toBe("file 'C:/exports/part 1.mp4'\nfile '/w/it'\\''s.mp4'\n");
	});

	test("loudness and black frames come from ffmpeg's own summaries", () => {
		const ebur = "[Parsed_ebur128_0 @ 0x1] t: 1.0 M: -20.0\n[Parsed_ebur128_0 @ 0x1] Summary:\n\n  Integrated loudness:\n    I:         -18.9 LUFS\n    Threshold: -29.1 LUFS\n";
		expect(parseIntegratedLoudness(ebur)).toBe(-18.9);
		expect(parseIntegratedLoudness("no audio")).toBeNull();
		expect(parseBlackSpans("[blackdetect @ 0x2] black_start:0.4 black_end:0.53 black_duration:0.13")).toEqual([{ start: 0.4, end: 0.53 }]);
		expect(loudnessSpread([-19.8, null, -17.6])).toBe(2.2);
		expect(loudnessSpread([-19.8])).toBeNull();
	});

	test("the command needs two or more distinct projects, in order, and passes export options on", () => {
		expect(parseSeriesArgs(["--projects", "a1,b2", "--quality", "very_high", "--size", "1440"])).toEqual({
			projects: ["a1", "b2"], name: "series", url: undefined, forward: ["--quality=very_high", "--size=1440"],
		});
		// The loudness target is negative: given with a space as the docs show, and passed on as one argument.
		expect(parseSeriesArgs(["--projects", "a1,b2", "--loudness", "-14"]).forward).toEqual(["--loudness=-14"]);
		expect(() => parseSeriesArgs(["--projects", "a1"])).toThrow("at least two");
		expect(() => parseSeriesArgs(["--projects", "a1,a1"])).toThrow("twice");
		expect(() => parseSeriesArgs(["--projects", "a1,../b"])).toThrow("Not a project ID");
	});
});
