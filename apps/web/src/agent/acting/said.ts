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

/** Lines whose words were heard wrong (a name, a mumble, music under it): they go in their order over the time in which somebody was heard, each word as long as it is written. */
export function laidOver(lines: readonly { who: string; says: string }[], heard: readonly Heard[]): Line[] {
	const sizeOf = (word: string) => word.length + 2, all = lines.flatMap(({ says }) => says.split(/\s+/).filter(Boolean)), whole = all.reduce((sum, word) => sum + sizeOf(word), 0);
	const runs = heard.reduce<{ start: number; end: number; before: number }[]>((all, { start, end }) => { const last = all.at(-1); if (last && start - last.end < 0.3) last.end = Math.max(last.end, end); else all.push({ start, end, before: last ? last.before + last.end - last.start : 0 }); return all; }, []);
	const spoken = runs[runs.length - 1].before + runs[runs.length - 1].end - runs[runs.length - 1].start;
	let done = 0;
	return lines.map(({ who, says }) => {
		const words = says.split(/\s+/).filter(Boolean).map((text) => {
			// A word is said before a pause or after it, whichever has more of it.
			const [from, to] = [done, done + sizeOf(text)].map((size) => (size / whole) * spoken), run = runs.findLast(({ before }) => before <= (from + to) / 2)!, on = (time: number) => Math.min(run.end, Math.max(run.start, run.start + time - run.before));
			done += sizeOf(text);
			return { text, start: on(from), end: Math.max(on(from) + 0.05, on(to)) };
		});
		return { who, from: words[0].start, to: words[words.length - 1].end, words };
	});
}

const bare = (word: string) => word.normalize("NFC").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
/** Every time `text` is written among the words at or after `after`, letter for letter: "Then" that begins a sentence is not the "then" before it. */
export function writtenAt(text: string, words: readonly Heard[], after = 0): number[] {
	const wanted = split(text).map(bare), said = words.map((word) => bare(word.text));
	return wanted.length ? words.flatMap((word, i) => (word.start >= after - 0.02 && wanted.every((each, j) => said[i + j] === each) ? [word.start] : [])) : [];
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
				return [{ who, from: said[0].start, to: said[said.length - 1].end, words: asWritten(own, said) }];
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

/** The words as they are written, at the times they were heard at: names, spelling and stars stay, also where more or fewer words were heard. */
export function asWritten(own: readonly string[], said: readonly Heard[]): Heard[] {
	if (own.length === said.length) return said.map((word, i) => ({ ...word, text: own[i] }));
	// The longest row of words that are the same in both; what lies between two of them goes over the time between them.
	const same = (i: number, j: number) => foldWord(own[i]) !== "" && foldWord(own[i]) === foldWord(said[j].text), most = Array.from({ length: own.length + 1 }, () => new Array<number>(said.length + 1).fill(0));
	for (let i = own.length - 1; i >= 0; i--) for (let j = said.length - 1; j >= 0; j--) most[i][j] = same(i, j) ? most[i + 1][j + 1] + 1 : Math.max(most[i + 1][j], most[i][j + 1]);
	const groups: { own: string[]; said: Heard[] }[] = [];
	let open: (typeof groups)[number] = { own: [], said: [] }, i = 0, j = 0;
	const close = () => {
		// Written and not heard, or heard and not written: it goes with the word before it.
		if (open.own.length && open.said.length || !groups.length) { if (open.own.length || open.said.length) groups.push(open); } else { groups[groups.length - 1].own.push(...open.own); groups[groups.length - 1].said.push(...open.said); }
		open = { own: [], said: [] };
	};
	while (i < own.length || j < said.length) {
		if (i < own.length && j < said.length && same(i, j)) { close(); open = { own: [own[i++]], said: [said[j++]] }; close(); }
		else if (j >= said.length || (i < own.length && most[i + 1][j] >= most[i][j + 1])) open.own.push(own[i++]); else open.said.push(said[j++]);
	}
	close();
	// Nothing comes before the first: it goes with the one after it.
	if (groups.length > 1 && !(groups[0].own.length && groups[0].said.length)) { const [first, next] = groups.splice(0, 2); groups.unshift({ own: [...first.own, ...next.own], said: [...first.said, ...next.said] }); }
	return groups.flatMap((group) => (!group.own.length || !group.said.length ? group.said : group.own.length === group.said.length ? group.said.map((word, at) => ({ ...word, text: group.own[at] })) : laidOver([{ who: "", says: group.own.join(" ") }], group.said)[0].words));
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
