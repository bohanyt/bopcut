// A series: several projects exported and joined into one video, with what a reviewer checks by hand
// (the seams and the loudness of each part) and YouTube chapters from the parts' names (pure helpers).

export type SeriesPart = { projectId: string; name: string; file: string; duration: number };

/** `m:ss`, or `h:mm:ss` from an hour: how YouTube reads chapter times. */
export function chapterTime(seconds: number): string {
	const total = Math.max(0, Math.floor(seconds));
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = String(total % 60).padStart(2, "0");
	return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** Where each part starts in the joined video (seconds). */
export function partStarts(parts: readonly { duration: number }[]): number[] {
	const starts: number[] = [];
	let at = 0;
	for (const part of parts) {
		starts.push(at);
		at += part.duration;
	}
	return starts;
}

/** One chapter line per part, `0:00 Name`: YouTube needs the first at 0:00 and each at least 10 s long. */
export function chapterLines(parts: readonly { name: string; duration: number }[]): { text: string; warnings: string[] } {
	const starts = partStarts(parts);
	const warnings = parts.flatMap((part) => part.duration < 10 ? [`${part.name} is shorter than 10 s; YouTube needs chapters of at least 10 s`] : []);
	return { text: parts.map((part, index) => `${chapterTime(starts[index])} ${part.name}`).join("\n"), warnings };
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
