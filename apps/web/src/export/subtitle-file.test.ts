import { expect, test } from "bun:test";
import type { TextElement, TScene } from "@/timeline";
import { scene, t, text, video } from "@/timeline/__tests__/compound-fixtures";
import { parseSubtitleFile } from "@/subtitles/parse";
import { captionLines, subtitleFile, timelineChapters } from "@/export/subtitle-file";

const NTSC = 30000 / 1001;
const caption = (id: string, start: number, duration: number, content: string, extra: Partial<TextElement> = {}): TextElement => ({
	...text(id, start, duration), params: { content }, caption: { words: [], approximate: true }, ...extra,
});

/** Captions on the timeline and inside a compound clip trimmed by 1 s, a title that is no caption, and a hidden caption. */
function timeline(): { root: TScene; scenes: TScene[] } {
	const inner = scene("inner", {
		overlay: [{ id: "inner-captions", name: "Captions", type: "text", hidden: false, elements: [caption("in1", 0.2, 0.6, "cut away"), caption("in2", 1.5, 1.2, "inside & <3 --> out")] }],
		main: { id: "inner-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] },
		audio: [],
	}, { isMain: false, kind: "compound" });
	const root = scene("main", {
		overlay: [
			{ id: "captions", name: "Captions", type: "text", hidden: false, elements: [
				caption("c1", 1001 / 30000 * 3, 1001 / 30000 * 40, "first line\n second line "),
				caption("c2", 4.2, 1.3, "tied to the voice", { caption: undefined, captionOf: "voice" }),
				caption("c3", 6, 1, "not shown", { hidden: true }),
			] },
			{ id: "titles", name: "Titles", type: "text", hidden: false, elements: [text("Big title", 0, 3)] },
			{ id: "comp", name: "Compound", type: "video", muted: false, hidden: false, elements: [{ ...video("box", 8, 2), type: "compound", sceneId: "inner", trimStart: t(1) } as never] },
		],
		main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [video("bg", 0, 12)] },
		audio: [],
	});
	return { root, scenes: [root, inner] };
}

test("only captions go in: in time order, also from compound clips at the times they show, without hidden ones or titles", () => {
	const { root, scenes } = timeline();
	const lines = captionLines(root, scenes);
	expect(lines.map(({ text }) => text)).toEqual(["first line\nsecond line", "tied to the voice", "inside & <3 --> out"]);
	// Inside the compound clip: 1.5 s, less the 1 s trimmed off its start, from 8 s.
	expect(lines[2].start).toBeCloseTo(8.5, 9);
	expect(lines[2].end).toBeCloseTo(9.7, 9);
});

test("where words come in as they are spoken, a trimmed caption says only the words it still shows", () => {
	const words = ["one", "two", "three", "four"].map((word, i) => ({ text: word, start: i, end: i + 1 }));
	const spoken = (from: number, length: number, reveal: boolean) => {
		const root = scene("main", {
			overlay: [{ id: "captions", name: "Captions", type: "text", hidden: false, elements: [caption("c", 0, length, " one two\nthree four", { trimStart: t(from), caption: { words, approximate: false }, params: { content: " one two\nthree four", "caption.reveal": reveal } })] }],
			main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, audio: [],
		});
		return captionLines(root, [root]).map(({ text }) => text);
	};
	expect(spoken(0, 4, true)).toEqual(["one two\nthree four"]);
	expect(spoken(1, 2, true)).toEqual(["two\nthree"]);
	expect(spoken(2, 2, true)).toEqual(["three four"]);
	// A word cut in half is still shown.
	expect(spoken(0.5, 1, true)).toEqual(["one two"]);
	expect(spoken(5, 1, true)).toEqual([]);
	// All its words are in the picture the whole time.
	expect(spoken(1, 2, false)).toEqual(["one two\nthree four"]);
});

test("an exported .srt or .vtt read into an empty project puts every line on the same frame", () => {
	const { root, scenes } = timeline();
	const lines = captionLines(root, scenes);
	const frame = (seconds: number) => Math.round(seconds * NTSC);
	for (const format of ["srt", "vtt"] as const) {
		const file = subtitleFile(lines, format);
		const { captions, skippedCueCount } = parseSubtitleFile({ fileName: `video.${format}`, input: file });
		expect(skippedCueCount).toBe(0);
		expect(captions.map(({ text }) => text)).toEqual(lines.map(({ text }) => text));
		expect(captions.map(({ startTime, duration }) => [frame(startTime), frame(startTime + duration)])).toEqual(lines.map(({ start, end }) => [frame(start), frame(end)]));
	}
	expect(subtitleFile(lines, "srt").split("\n").slice(0, 4)).toEqual(["1", "00:00:00,100 --> 00:00:01,435", "first line", "second line"]);
	expect(subtitleFile(lines, "vtt")).toStartWith("WEBVTT\n\n00:00:00.100 --> 00:00:01.435\n");
	expect(subtitleFile(lines, "vtt")).toContain("inside &amp; &lt;3 --&gt; out");
});

test("three Chapter notes give three m:ss Title lines, with YouTube's rules as warnings", () => {
	const { root } = timeline();
	expect(timelineChapters(root, "Intro")).toBeNull();
	const noted = { ...root, bookmarks: [{ time: t(0), note: "Chapter: Hello" }, { time: t(65.4), note: "Chapter: The fight\nmore words" }, { time: t(30), note: "Bab: Middle" }, { time: t(40), note: "just a note" }] };
	// The timeline is 12 s long: chapters past its end are warned about, so it is made longer here.
	noted.tracks = { ...noted.tracks, main: { ...noted.tracks.main, elements: [video("bg", 0, 100)] } };
	expect(timelineChapters(noted, "Intro")).toEqual({ text: "0:00 Hello\n0:30 Middle\n1:05 The fight", warnings: [] });
	const short = { ...noted, bookmarks: [{ time: t(5), note: "Chapter: Soon" }] };
	const { text: lines, warnings } = timelineChapters(short, "Intro")!;
	expect(lines).toBe("0:00 Intro\n0:05 Soon");
	expect(warnings.join(" ")).toContain("at least 3");
	expect(warnings.join(" ")).toContain("shorter than 10 s");
});

test("a video of a part has its captions and chapters from its own start; the chapter it starts in is its first", () => {
	const { root, scenes } = timeline();
	const part = { start: t(5), end: t(9) };
	expect(captionLines(root, scenes, part).map(({ start, end, text }) => [Math.round(start * 1000), Math.round(end * 1000), text]))
		.toEqual([[0, 500, "tied to the voice"], [3500, 4000, "inside & <3 --> out"]]);
	root.bookmarks = [{ time: t(0), note: "Chapter: Start" }, { time: t(4), note: "Chapter: Middle" }, { time: t(7), note: "Chapter: End" }, { time: t(10), note: "Chapter: After" }];
	expect(timelineChapters(root, "Intro", part)?.text).toBe("0:00 Middle\n0:02 End");
	expect(timelineChapters(root, "Intro")?.text).toBe("0:00 Start\n0:04 Middle\n0:07 End\n0:10 After");
	// Before any chapter begins, the opening has the given name.
	root.bookmarks = [{ time: t(7), note: "Chapter: End" }];
	expect(timelineChapters(root, "Intro", part)?.text).toBe("0:00 Intro\n0:02 End");
	expect(timelineChapters(root, "Intro", { start: 0, end: t(5) })).toBeNull();
});
