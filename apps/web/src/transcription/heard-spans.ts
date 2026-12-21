// The parts of a stream that were heard already (#205), so asking again for a longer part, or a later one,
// only sends what is new to the speech-to-text service. Pure.
import type { SourceWord } from "@/media/words";

export type Span = { start: number; end: number };
export type Heard = { spans: Span[]; words: SourceWord[] };

/** Whether a word is spoken in a span: its middle is. */
const wordInside = ({ start, end }: Span) => (word: SourceWord) => (word.start + word.end) / 2 >= start && (word.start + word.end) / 2 < end;

/** A new part reaches this far into its heard neighbours, so a word cut at their edge is heard whole, in seconds. */
export const OVERLAP = 2;

/** What of `wanted` is still to hear: `part` is what is new, `hear` is that with its overlap, inside `wanted`. */
export function partsToHear({ spans }: Heard, wanted: Span): { part: Span; hear: Span }[] {
	const parts: Span[] = [];
	let at = wanted.start;
	for (const { start, end } of spans.toSorted((a, b) => a.start - b.start)) {
		if (end <= at || start >= wanted.end) continue;
		if (start > at) parts.push({ start: at, end: start });
		at = end;
	}
	if (at < wanted.end) parts.push({ start: at, end: wanted.end });
	return parts.map((part) => ({
		part,
		hear: { start: part.start > wanted.start ? Math.max(wanted.start, part.start - OVERLAP) : part.start, end: part.end < wanted.end ? Math.min(wanted.end, part.end + OVERLAP) : part.end },
	}));
}

/** `heard` with the words of a new part: in its overlaps, each side keeps the words nearer to it. */
export function addHeard({ spans, words }: Heard, { part, hear }: { part: Span; hear: Span }, found: readonly SourceWord[]): Heard {
	const inside = wordInside({ start: (part.start + hear.start) / 2, end: (part.end + hear.end) / 2 });
	const joined: Span[] = [];
	for (const span of [...spans, part].toSorted((a, b) => a.start - b.start)) {
		const last = joined.at(-1);
		if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
		else joined.push({ ...span });
	}
	return { spans: joined, words: [...words.filter((word) => !inside(word)), ...found.filter(inside)].toSorted((a, b) => a.start - b.start) };
}

/** The words spoken inside `span`. */
export const wordsIn = (words: readonly SourceWord[], span: Span): SourceWord[] => words.filter(wordInside(span));
