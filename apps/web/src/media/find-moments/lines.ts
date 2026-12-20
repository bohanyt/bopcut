// A recording's words as lines to read (#1725), by the rule an agent's transcript uses, so the person and the
// agent see the same lines with the same times. A long stretch without words is a row of its own: many moments
// have none.
import { joinsPhrase } from "@/agent/packed-transcript";
import type { SourceWord } from "@/media/words";

/** Words `first` to `last` of the recording, from `start` to `end` (seconds). */
export type WordLine = { first: number; last: number; start: number; end: number };
export type Row = ({ kind: "line" } & WordLine) | { kind: "quiet"; start: number; end: number };

/** A stretch without words from this long on (seconds) is shown. */
export const QUIET_SECONDS = 10;

export function wordLines(words: readonly SourceWord[]): WordLine[] {
	const lines: WordLine[] = [];
	let count = 0;
	words.forEach((word, index) => {
		if (!word.text.trim()) return;
		const line = lines.at(-1);
		if (line && joinsPhrase({ start: line.start, end: line.end, words: count }, word)) {
			line.last = index;
			line.end = Math.max(line.end, word.end);
			count++;
		} else {
			lines.push({ first: index, last: index, start: word.start, end: word.end });
			count = 1;
		}
	});
	return lines;
}

/** The lines with the quiet stretches between them, before the first and after the last (to `duration`). */
export function rowsOf(lines: readonly WordLine[], duration: number): Row[] {
	const rows: Row[] = [];
	let heard = 0;
	const quietTo = (until: number) => {
		if (until - heard >= QUIET_SECONDS) rows.push({ kind: "quiet", start: heard, end: until });
	};
	for (const line of lines) {
		quietTo(line.start);
		rows.push({ kind: "line", ...line });
		heard = Math.max(heard, line.end);
	}
	if (lines.length) quietTo(duration);
	return rows;
}

/** The row at `seconds`: the last one that has started, or the first. */
export function rowAt(rows: readonly Row[], seconds: number): number {
	let low = 0;
	let high = rows.length - 1;
	while (low < high) {
		const middle = (low + high + 1) >> 1;
		if (rows[middle].start <= seconds) low = middle;
		else high = middle - 1;
	}
	return Math.max(0, low);
}

/** The row that holds word `index`. */
export const rowOfWord = (rows: readonly Row[], index: number): number =>
	Math.max(0, rows.findIndex((row) => row.kind === "line" && row.last >= index));
