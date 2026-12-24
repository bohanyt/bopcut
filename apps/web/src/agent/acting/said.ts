// Which words are said when, and by whom: the lines of an animation are found in the words heard in its voice, so an
// agent names a line by what is said and never has to copy a time.
import { foldWord } from "@/media/find-moments/search";

export type Heard = { text: string; start: number; end: number };
export type Line = { who: string; from: number; to: number; words: Heard[] };
export type LineInput = { who: string; says?: string; from?: number; to?: number };

const split = (text: string) => text.split(/\s+/).filter((word) => foldWord(word));
const alike = (a: string, b: string) => {
	const [one, two] = [foldWord(a), foldWord(b)];
	return one === two || (one.length > 3 && two.length > 3 && (one.startsWith(two.slice(0, 4)) || two.startsWith(one.slice(0, 4))));
};

/** Where `text` is said at or after `after`: the first and the last word of it, or null. Up to a third of the words may differ. */
export function findSaid(text: string, words: readonly Heard[], after = 0): { first: number; last: number } | null {
	const wanted = split(text);
	if (!wanted.length) return null;
	let best: { first: number; last: number; share: number } | null = null;
	for (let first = 0; first < words.length; first++) {
		if (words[first].start < after - 0.02) continue;
		let at = first, hits = 0, last = first;
		for (const word of wanted) {
			// One word more or less in between is fine: a filler, or two words heard as one.
			const step = [0, 1, 2].find((skip) => words[at + skip] && alike(words[at + skip].text, word));
			if (step === undefined) continue;
			if (!hits && step) break;
			hits++;
			last = at + step;
			at = last + 1;
		}
		const share = hits / wanted.length;
		if (share > (best?.share ?? 0) + 1e-6) best = { first, last, share };
		if (share === 1) break;
	}
	return best && best.share >= 0.66 ? best : null;
}

/** The words of a text spread over a time by their length, when nobody has heard them. */
export function spreadWords(text: string, from: number, to: number): Heard[] {
	const words = text.split(/\s+/).filter(Boolean), sizes = words.map((word) => word.length + 2), all = sizes.reduce((sum, size) => sum + size, 0);
	let at = from;
	return words.map((word, i) => { const start = at; at += ((to - from) * sizes[i]) / all; return { text: word, start, end: at }; });
}

const listed = (words: readonly Heard[]) => words.slice(0, 80).map(({ text, start }) => `${start.toFixed(1)} ${text}`).join(" · ") + (words.length > 80 ? " …" : "");

/** The lines with their times and words, or what is wrong with them. `end`: when the voice stops. */
export function timeLines(inputs: readonly LineInput[], heard: readonly Heard[] | null, end: number, speakers: readonly string[]): { lines: Line[]; problems: string[] } {
	const problems: string[] = [];
	if (!inputs.length) {
		if (!heard?.length) return { lines: [], problems };
		if (speakers.length === 1) return { lines: phrases(heard, speakers[0]), problems };
		return { lines: [], problems: [`lines: say who says what, as [{who, says}], in order. Heard (seconds, word): ${listed(heard)}`] };
	}
	let after = 0;
	const lines = inputs.flatMap(({ who, says, from, to }, i): Line[] => {
		const label = `lines[${i}]`;
		if (heard?.length && says) {
			const found = findSaid(says, heard, from === undefined ? after : Math.max(0, from - 0.6));
			if (found) {
				const said = heard.slice(found.first, found.last + 1), own = says.split(/\s+/).filter(Boolean);
				after = said[said.length - 1].start + 0.01;
				// Written as asked when the words are the same in number: names, spelling and stars stay.
				return [{ who, from: said[0].start, to: said[said.length - 1].end, words: own.length === said.length ? said.map((word, at) => ({ ...word, text: own[at] })) : said }];
			}
			if (from === undefined) {
				problems.push(`${label}: "${says}" was not heard after ${after.toFixed(1)} s. Lines go in the order they are said. Heard: ${listed(heard.filter(({ start }) => start >= after - 0.02))}`);
				return [];
			}
		}
		if (from === undefined) {
			problems.push(says ? `${label}: give from and to in seconds: the words of the voice are not known` : `${label}: give says (the words), or from and to in seconds`);
			return [];
		}
		const stop = to ?? inputs[i + 1]?.from ?? end;
		if (!(from >= 0 && stop > from && stop <= end + 0.05)) {
			problems.push(`${label}: from ${from} to ${stop} is not a time inside 0 to ${end.toFixed(1)} s`);
			return [];
		}
		after = from + 0.01;
		const words = says ? spreadWords(says, from, stop) : (heard ?? []).filter(({ start }) => start >= from - 0.05 && start < stop);
		return [{ who, from, to: Math.min(stop, end), words }];
	});
	return { lines: lines.sort((a, b) => a.from - b.from), problems };
}

/** One speaker's words as lines, cut where they pause. */
function phrases(heard: readonly Heard[], who: string): Line[] {
	const lines: Line[] = [];
	for (const word of heard) {
		const last = lines.at(-1);
		if (last && word.start - last.to < 0.6) { last.words.push(word); last.to = word.end; } else lines.push({ who, from: word.start, to: word.end, words: [word] });
	}
	return lines;
}

/** A moment: seconds, or the words said there. */
export function momentOf(value: unknown, label: string, words: readonly Heard[], { after, end, start }: { after: number; end: number; /** Of a scene on the timeline; none: of an animation, which starts at 0. */ start?: number }): { time: number } | { problem: string } {
	if (typeof value === "number") return value >= (start ?? 0) - (start === undefined ? 0 : 0.05) && value <= end + 0.05 ? { time: Math.min(value, end) } : { problem: `${label}: ${value} is not inside ${Math.max(0, start ?? 0)} to ${end.toFixed(1)} s (seconds of the ${start === undefined ? "whole animation" : "timeline"})` };
	if (typeof value !== "string" || !foldWord(value)) return { problem: `${label}: a time is seconds, or the words that are said there` };
	const found = findSaid(value, words, after) ?? findSaid(value, words);
	if (found) return { time: words[found.first].start };
	return { problem: words.length ? `${label}: "${value}" is not said. Said: ${listed(words)}` : `${label}: nothing is said yet, so give seconds` };
}
