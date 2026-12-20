// From the moments of an old voice to the same moments of a new one, by the words both say (pure). Times are
// ticks of the timeline. A word's start and end go to that word's in the new voice; in the pauses between,
// what stands close to a word stays as close to it, and only the middle gets longer or shorter. Where the
// new voice says something else, time runs evenly from the last word they share to the next.
import type { SourceWord } from "@/media/words";
import { TICKS_PER_SECOND } from "@/wasm";

type Knot = { from: number; to: number };
export interface TimeMap {
	/** Where a moment goes. Where a pause opens in no time at all, `before` gives its start and `after` its end. */
	at(time: number, side?: "before" | "after"): number;
}

/** `exact` is for what happens at a moment. `even`, for what goes on and on, is never far from it but has no jerks at every breath. */
export interface VoiceMap { exact: TimeMap; even: TimeMap }

/** How far from a word something still belongs to it. */
const NEAR = 0.15 * TICKS_PER_SECOND;

/** Straight lines from knot to knot; before the first and after the last, everything moves by as much as that one. */
export function timeMap(knots: readonly Knot[]): TimeMap {
	return {
		at(time, side = "after") {
			// The first knot later than the moment (`after`), or not earlier than it (`before`).
			let lo = 0, hi = knots.length;
			while (lo < hi) {
				const mid = (lo + hi) >>> 1;
				if (side === "after" ? knots[mid].from <= time : knots[mid].from < time) lo = mid + 1;
				else hi = mid;
			}
			const left = knots[lo - 1], right = knots[lo];
			if (!left) return right ? time + right.to - right.from : time;
			if (!right) return time + left.to - left.from;
			return left.to + ((time - left.from) / (right.from - left.from)) * (right.to - left.to);
		},
	};
}

/** What lies between two moments that are known: rigid beside both, and even in the middle. */
function between(left: Knot, right: Knot): Knot[] {
	const near = Math.min(NEAR, (right.from - left.from) / 3, (right.to - left.to) / 3);
	if (near < 1) return [];
	return [{ from: left.from + near, to: left.to + near }, { from: right.from - near, to: right.to - near }];
}

/** How far (ticks) long movements may be from their words for an even pace: a few frames, which no one hears as late. */
const UNHEARD = 0.12 * TICKS_PER_SECOND;

/** The fewest of the knots that keep every moment within `UNHEARD` of where all of them put it: time runs as evenly as it can. */
function evened(knots: readonly Knot[]): Knot[] {
	const kept = new Set([0, knots.length - 1]);
	const stretches: [number, number][] = [[0, knots.length - 1]];
	for (let next = stretches.pop(); next; next = stretches.pop()) {
		const [first, last] = next, a = knots[first], b = knots[last];
		let furthest = first, off = UNHEARD;
		for (let i = first + 1; i < last; i++) {
			const at = a.to + (b.from > a.from ? ((knots[i].from - a.from) / (b.from - a.from)) * (b.to - a.to) : 0);
			if (Math.abs(knots[i].to - at) > off) [furthest, off] = [i, Math.abs(knots[i].to - at)];
		}
		if (furthest === first) continue;
		kept.add(furthest);
		stretches.push([first, furthest], [furthest, last]);
	}
	return [...kept].sort((a, b) => a - b).map((i) => knots[i]);
}

const ticks = (seconds: number) => seconds * TICKS_PER_SECOND;

/**
 * `old` and `next` are the words of both voices at their places on the timeline (seconds), `matches` the
 * ones that are the same word, in order. `frame`: the length of a frame, which the part after the voice moves by.
 */
export function voiceMap({ old, next, matches, frame }: {
	old: readonly SourceWord[]; next: readonly SourceWord[]; matches: readonly { old: number; next: number }[]; frame: number;
}): VoiceMap {
	if (!matches.length) return { exact: timeMap([]), even: timeMap([]) };
	const words = matches.map((match): [Knot, Knot] => [
		{ from: ticks(old[match.old].start), to: ticks(next[match.next].start) },
		{ from: ticks(old[match.old].end), to: ticks(next[match.next].end) },
	]);
	const first = words[0][0];
	// What comes before the voice stays; only the pause right before it gives.
	const by = Math.abs(first.to - first.from);
	const still = Math.min(first.from, Math.max(0, first.from - 2 * by - TICKS_PER_SECOND / 2));
	const knots: Knot[] = [{ from: 0, to: 0 }];
	if (still > 0) knots.push({ from: still, to: still });
	const add = (knot: Knot) => {
		const last = knots[knots.length - 1];
		knots.push(...between(last, knot), knot);
	};
	for (const [start, end] of words) {
		add(start);
		knots.push(end);
	}
	const end = { from: Math.max(words[words.length - 1][1].from, ticks(old[old.length - 1].end)), to: Math.max(words[words.length - 1][1].to, ticks(next[next.length - 1].end)) };
	if (end.from > knots[knots.length - 1].from || end.to > knots[knots.length - 1].to) add(end);
	// After the voice: by whole frames, so that nothing there comes to stand between two.
	const after = Math.round((end.to - end.from) / frame) * frame;
	const quarter = TICKS_PER_SECOND / 4;
	knots.push({ from: end.from + quarter, to: end.from + quarter + after });
	return { exact: timeMap(knots), even: timeMap(evened(knots)) };
}
