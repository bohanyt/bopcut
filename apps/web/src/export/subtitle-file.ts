// What a video on YouTube needs besides the file (#1983): a subtitle file (.srt or .vtt) from the captions of
// the exported timeline, and the chapter lines for its description from `Chapter: Title` notes. Data only.
import { chapterLines, chapterNotes } from "@/agent/series";
import { visibleRangeElements } from "@/agent/range-view-project";
import { wordsCutByTrim } from "@/text/style";
import { calculateTotalDuration, type TextElement, type TimelineElement, type TScene } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm/ticks";
import { linesInPart, type ExportRange } from "./range";
import type { SubtitleFormat } from "./subtitle-format";

export { SUBTITLE_FORMATS, type SubtitleFormat } from "./subtitle-format";
export type SubtitleLine = { start: number; end: number; text: string };

/** Captions are text clips with words (made from speech or read from a subtitle file) or tied to a voice clip. */
const isCaption = (element: TimelineElement): element is TextElement => element.type === "text" && (element.caption !== undefined || element.captionOf !== undefined);

/**
 * What a caption says, line by line: its words, without those a trim cut off where words come in as they are spoken.
 * Those are never drawn (measure-element); a caption that shows whole keeps all of its text.
 */
function captionText({ params, caption, trimStart, duration }: TextElement): string {
	const cut = caption && params["caption.reveal"] === true ? wordsCutByTrim(caption.words, trimStart / TICKS_PER_SECOND, (trimStart + duration) / TICKS_PER_SECOND) : [];
	let word = 0;
	return String(params.content ?? "").split(/\r\n?|\n/)
		.map((line) => (cut.includes(true) ? line.split(/\s+/).filter((each) => each && !cut[word++]).join(" ") : line.trim()))
		.filter(Boolean).join("\n");
}

/**
 * Every caption shown on `root` (also inside compound clips), in seconds of the exported video, earliest first; of a
 * video of only `part` of it, that part's.
 */
export function captionLines(root: TScene, scenes: TScene[], part: ExportRange | null = null): SubtitleLine[] {
	const duration = calculateTotalDuration({ tracks: root.tracks }) / TICKS_PER_SECOND;
	if (!(duration > 0)) return [];
	const lines: SubtitleLine[] = [];
	for (const { element, start, end } of visibleRangeElements(root, scenes, { from: 0, to: duration, rows: 1 })) {
		if (!isCaption(element)) continue;
		const text = captionText(element);
		if (text) lines.push({ start: Math.max(0, start), end: Math.min(end, duration), text });
	}
	return linesInPart(lines.sort((a, b) => a.start - b.start || a.end - b.end), part);
}

/** `00:01:02,345` (SubRip) or `00:01:02.345` (WebVTT), to the millisecond. */
function stamp(seconds: number, separator: "," | "."): string {
	const ms = Math.max(0, Math.round(seconds * 1000));
	const pad = (value: number, size = 2) => String(value).padStart(size, "0");
	return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}${separator}${pad(ms % 1000, 3)}`;
}

/** The subtitle file: numbered SubRip cues, or WebVTT with its header and `&` and `<` written as entities. */
export function subtitleFile(lines: readonly SubtitleLine[], format: SubtitleFormat): string {
	if (format === "srt") {
		return lines.map((line, index) => `${index + 1}\n${stamp(line.start, ",")} --> ${stamp(line.end, ",")}\n${line.text}`).join("\n\n") + "\n";
	}
	const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/-->/g, "--&gt;");
	return ["WEBVTT", ...lines.map((line) => `${stamp(line.start, ".")} --> ${stamp(line.end, ".")}\n${escape(line.text)}`)].join("\n\n") + "\n";
}

/**
 * The chapter lines (`m:ss Title`) from the `Chapter:` notes on `root`, with YouTube's rules as warnings (the
 * first at 0:00, at least 3, each at least 10 s); `firstTitle` names the opening when no note is at 0:00.
 * Null without such notes. Of a video of only `part`, its chapters: the one it starts in is its first.
 */
export function timelineChapters(root: TScene, firstTitle: string, part: ExportRange | null = null): { text: string; warnings: string[] } | null {
	const from = part ? part.start / TICKS_PER_SECOND : 0;
	const to = (part?.end ?? calculateTotalDuration({ tracks: root.tracks })) / TICKS_PER_SECOND;
	const all = chapterNotes(root.bookmarks ?? []);
	const begun = part ? all.findLastIndex(({ at }) => at <= from) : 0;
	const notes = all.slice(Math.max(0, begun)).filter(({ at }) => !part || at < to).map((note) => ({ ...note, at: Math.max(0, note.at - from) }));
	if (notes.length === 0) return null;
	return chapterLines([{ name: firstTitle, duration: to - from, chapters: notes }]);
}
