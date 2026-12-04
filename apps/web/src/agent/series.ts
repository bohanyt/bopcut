// A series: several projects exported and joined into one video, with what a reviewer checks by hand
// (the seams and the loudness of each part) and YouTube chapters from the parts' names and the chapter
// notes on their timelines (pure helpers).
import type { TScene } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm/ticks";

/** A chapter inside a part: seconds from the part's start and its title. */
export type PartChapter = { at: number; title: string };
export type SeriesPart = { projectId: string; name: string; file: string; duration: number; chapters?: PartChapter[] };

/** A timeline note that marks a chapter: its first line is `Chapter: Title` (or `Bab: Title`). */
const CHAPTER_NOTE = /^\s*(?:chapter|bab)\s*:\s*(\S.*?)\s*$/i;

/**
 * The chapters a project's notes mark on the timeline its export rendered, in order: `sceneId` (the
 * export's own answer) or else the scene it was left on, as the hidden render opens it, or the main scene
 * when that was inside a compound clip. Notes inside compound clips are left out: their times are not the
 * export's. (Kept free of the timeline code, which needs the editor's WebAssembly: the series command runs
 * as a plain script.)
 */
export function noteChapters(project: {
	scenes?: Pick<TScene, "id" | "isMain" | "kind" | "bookmarks">[]; currentSceneId?: string; navigation?: { currentSceneId?: string };
}, sceneId?: string): PartChapter[] {
	const scenes = (project.scenes ?? []).filter((scene) => scene.kind !== "compound");
	const saved = project.navigation?.currentSceneId;
	const current = saved && (project.scenes ?? []).some((scene) => scene.id === saved) ? saved : project.currentSceneId;
	const root = scenes.find((scene) => scene.id === sceneId) ?? scenes.find((scene) => scene.id === current) ?? scenes.find((scene) => scene.isMain) ?? scenes[0];
	return (root?.bookmarks ?? []).flatMap((bookmark) => {
		const title = CHAPTER_NOTE.exec((bookmark.note ?? "").split(/\r?\n/, 1)[0])?.[1];
		const time: unknown = bookmark.time;
		// A note without a usable time is one the editor drops too.
		return title && typeof time === "number" && Number.isFinite(time) && time >= 0 ? [{ at: time / TICKS_PER_SECOND, title }] : [];
	}).sort((a, b) => a.at - b.at);
}

/** `m:ss`, or `h:mm:ss` from an hour: how YouTube reads chapter times. */
export function chapterTime(seconds: number): string {
	const total = Math.max(0, Math.floor(seconds));
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = String(total % 60).padStart(2, "0");
	return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** Whole milliseconds: times are added in them, so a sum never lands a hair under the second it is. */
const ms = (seconds: number) => Math.round(seconds * 1000);

/** Where each part starts in the joined video (seconds). */
export function partStarts(parts: readonly { duration: number }[]): number[] {
	const starts: number[] = [];
	let at = 0;
	for (const part of parts) {
		starts.push(at / 1000);
		at += ms(part.duration);
	}
	return starts;
}

/**
 * The chapter lines, `0:00 Name`: one per part, named after it, and one per chapter note inside it at the
 * part's start plus the note's time. YouTube reads whole seconds, so lines that show the same second are
 * one chapter: a note names it over the part's name (a note in a part's first second names that part's
 * chapter), and of two notes the first is kept. YouTube needs the first at 0:00, at least 3 chapters and
 * each at least 10 s long; anything else, and a note past its part's end, is a warning.
 */
export function chapterLines(parts: readonly { name: string; duration: number; chapters?: readonly PartChapter[] }[]): { text: string; warnings: string[] } {
	const warnings: string[] = [];
	const lines: { second: number; title: string; note: boolean }[] = [];
	const add = (second: number, title: string, note: boolean) => {
		const same = lines.find((line) => line.second === second);
		if (!same) lines.push({ second, title, note });
		else if (note && !same.note) Object.assign(same, { title, note });
		else if (note) warnings.push(`The chapter note ${title} shows the same time as ${same.title} (${chapterTime(second)}) and is left out`);
	};
	let start = 0;
	for (const part of parts) {
		const end = start + ms(part.duration);
		const opening = Math.floor(start / 1000);
		add(opening, part.name, false);
		for (const note of part.chapters ?? []) {
			// The export's duration is rounded to the millisecond: a note at its very end is past it.
			if (ms(note.at) >= ms(part.duration) - 1) {
				warnings.push(`The chapter note ${note.title} at ${chapterTime(note.at)} is past the end of ${part.name}`);
				continue;
			}
			add(note.at < 1 ? opening : Math.floor((start + ms(note.at)) / 1000), note.title, true);
		}
		start = end;
	}
	lines.sort((a, b) => a.second - b.second);
	lines.forEach((line, index) => {
		const next = index + 1 < lines.length ? lines[index + 1].second : start / 1000;
		if (next - line.second < 10) warnings.push(`${line.title} is shorter than 10 s; YouTube needs chapters of at least 10 s`);
	});
	if (lines.length < 3) warnings.push(`YouTube shows chapters only when there are at least 3; there are ${lines.length}`);
	return { text: lines.map((line) => `${chapterTime(line.second)} ${line.title}`).join("\n"), warnings };
}

/** The concat demuxer's list: one `file '...'` per part, quotes escaped as it expects. */
export function concatList(files: readonly string[]): string {
	return files.map((file) => `file '${file.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`).join("\n") + "\n";
}

/** The integrated loudness (LUFS) from ffmpeg's ebur128 summary, or null when it is not there. */
export function parseIntegratedLoudness(stderr: string): number | null {
	const summary = stderr.slice(stderr.lastIndexOf("Summary:"));
	const match = /Integrated loudness:\s*I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/.exec(summary);
	return match ? Number(match[1]) : null;
}

/** Black stretches ffmpeg's blackdetect reported, in seconds of what it read. */
export function parseBlackSpans(stderr: string): { start: number; end: number }[] {
	return [...stderr.matchAll(/black_start:(-?\d+(?:\.\d+)?)\s+black_end:(-?\d+(?:\.\d+)?)/g)].map((match) => ({ start: Number(match[1]), end: Number(match[2]) }));
}

/** How far apart the parts' loudness is (LU): over about 2 LU, the volume jumps between parts. */
export function loudnessSpread(values: readonly (number | null)[]): number | null {
	const known = values.filter((value): value is number => value !== null);
	if (known.length < 2) return null;
	return Math.round((Math.max(...known) - Math.min(...known)) * 10) / 10;
}
