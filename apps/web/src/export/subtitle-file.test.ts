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
