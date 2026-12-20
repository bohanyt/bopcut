// Words of a recording and the part they are (#1725). The source view's In and Out are the selection: choosing
// words sets them, and the words between them are worked out again from them, so the two never disagree.
import type { SourceWord } from "@/media/words";

/** Words `first` to `last`. */
export type WordRange = { first: number; last: number };

/** At most this much (seconds), and half the pause, is kept before the first word and after the last. */
const AIR_BEFORE = 0.15;
const AIR_AFTER = 0.25;

/** The part that plays the words `first` to `last` whole, with a little air, never reaching a word beside them. */
export function partOfWords(words: readonly SourceWord[], { first, last }: WordRange, duration: number): { in: number; out: number } {
	let end = words[last].end;
	for (let i = first; i < last; i++) end = Math.max(end, words[i].end);
	const before = first > 0 ? words[first - 1].end : 0;
	const after = last + 1 < words.length ? words[last + 1].start : Math.max(duration, end);
	const air = (pause: number, most: number) => Math.min(most, Math.max(0, pause) / 2);
	const start = words[first].start;
	return { in: start - air(start - before, AIR_BEFORE), out: end + air(after - end, AIR_AFTER) };
}

/** The first word whose middle is at or after `seconds`. */
function firstFrom(words: readonly SourceWord[], seconds: number): number {
	let low = 0;
	let high = words.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if ((words[middle].start + words[middle].end) / 2 < seconds) low = middle + 1;
		else high = middle;
	}
	return low;
}

/** The words whose middle is between the marks; null when none is, or one mark is missing. */
export function wordsInPart(words: readonly SourceWord[], part: { in: number | null; out: number | null }): WordRange | null {
	if (part.in === null || part.out === null) return null;
	const first = firstFrom(words, part.in), last = firstFrom(words, part.out) - 1;
	return first <= last ? { first, last } : null;
}

/** One end moved by a word; null when it would leave the recording or the other end. */
export function moveEnd(words: readonly SourceWord[], range: WordRange, side: "start" | "end", by: 1 | -1): WordRange | null {
	const next = side === "start" ? { ...range, first: range.first + by } : { ...range, last: range.last + by };
	return next.first < 0 || next.last >= words.length || next.first > next.last ? null : next;
}

/** What a passage is called until somebody names it: the first words said in it; "" where nobody speaks. */
export function firstWords(words: readonly SourceWord[], { from, to }: { from: number; to: number }): string {
	const inside = words.filter((word) => (word.start + word.end) / 2 >= from && (word.start + word.end) / 2 < to).map(({ text }) => text.trim()).filter(Boolean);
	return inside.length ? `${inside.slice(0, 8).join(" ").slice(0, 80)}${inside.length > 8 ? "…" : ""}` : "";
}

/** A moment shorter or longer than this (seconds) is said to be: information, nothing is refused. */
export const USUAL_LENGTH = { from: 20, to: 50 } as const;
