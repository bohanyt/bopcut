// The captions of a voice that was read again (pure): each shows the new voice's words for the part it showed
// of the old one, at their new times. A word both voices say stays as the caption writes it, with its emphasis.
import { narrationToken } from "@/agent/narration-alignment";
import type { SourceWord } from "@/media/words";
import type { CaptionWord } from "@/text/caption";
import type { TextElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";

/** A caption is of the voice when at least this share of its words are the voice's, at their time. */
const OF_VOICE = 0.6;
/** How far (seconds) a caption's word may stand from the voice's. */
const SLACK = 0.25;

/** Both voices at their places on the timeline (seconds), and which words are the same (indices of `old` and `next`). */
export interface Voices {
	old: readonly SourceWord[]; next: readonly SourceWord[];
	matches: readonly { old: number; next: number }[];
	/** The new voice's words have guessed times. */
	guessed?: boolean;
}
/** A caption as it shows now: its place (ticks) and its words (seconds from its start). */
export interface NewCaption { start: number; end: number; words: CaptionWord[]; reworded: boolean }

type Found = { element: TextElement; start: number; end: number; words: { word: CaptionWord; old: number | undefined }[]; first: number; last: number };

const middle = ({ start, end }: { start: number; end: number }) => (start + end) / 2;

/** The caption with the voice's word each of its words is; undefined when it does not show what the voice says. */
function ofVoice(element: TextElement, offset: number, old: readonly SourceWord[]): Found | undefined {
	const start = element.startTime + offset, end = start + element.duration;
	const own = element.caption?.words ?? [];
	const at = (seconds: number) => (start - element.trimStart) / TICKS_PER_SECOND + seconds;
	let from = 0;
	const shown = own.filter((word) => at(middle(word)) * TICKS_PER_SECOND >= start && at(middle(word)) * TICKS_PER_SECOND < end);
	const words = shown.map((word) => {
		const token = narrationToken(word.text), time = at(middle(word));
		let best: number | undefined;
		for (let i = from; i < old.length && old[i].start - SLACK <= time; i++) {
			if (old[i].end + SLACK < time) continue;
			// A number said in two words is one word of the voice.
			const same = narrationToken(old[i].text) === token || old[i].text.split(/\s+/).some((part) => narrationToken(part) === token);
			if (same && (best === undefined || Math.abs(middle(old[i]) - time) < Math.abs(middle(old[best]) - time))) best = i;
		}
		if (best !== undefined) from = best;
		return { word, old: best };
	});
	const known = words.flatMap(({ old: index }) => index ?? []);
	if (!known.length || known.length < words.length * OF_VOICE) return undefined;
	// A word the person wrote another way ("2x") is the one said at that moment.
	const taken = new Set(known);
	for (const entry of words) {
		if (entry.old !== undefined) continue;
		const time = at(middle(entry.word));
		const there = old.findIndex((word, i) => !taken.has(i) && time >= word.start - SLACK / 5 && time <= word.end + SLACK / 5);
		if (there < 0) continue;
		taken.add(there);
		entry.old = there;
	}
	return { element, start, end, words, first: Math.min(...taken), last: Math.max(...taken) };
}

/**
 * What the captions become, by id; null for one whose words are not said any more. Captions that show something
 * else than the voice are not in it. `offset`: from a caption's start to its place on the timeline (ticks).
 */
export function newCaptions({ captions, offset, voices: { old, next, matches, guessed }, frame }: {
	captions: readonly TextElement[]; offset: number; voices: Voices; frame: (ticks: number) => number;
}): Map<string, NewCaption | null> {
	const found = captions.flatMap((element) => ofVoice(element, offset, old) ?? []).sort((a, b) => a.first - b.first || a.start - b.start);
	// Two captions of the same words (a second language, a copy with another look) each show all of them.
	const rows: Found[][] = [];
	for (const caption of found) {
		const row = rows.find((other) => other[other.length - 1].last < caption.first);
		if (row) row.push(caption);
		else rows.push([caption]);
	}
	const result = new Map<string, NewCaption | null>();
	for (const row of rows) {
		for (const { element } of row) result.set(element.id, null);
		const shown = wordsFor(row, { next, matches });
		const placed = row.flatMap((caption, i) => {
			const words = shown[i];
			if (!words.length) return [];
			const lead = caption.start / TICKS_PER_SECOND - old[caption.first].start, tail = caption.end / TICKS_PER_SECOND - old[caption.last].end;
			const follows = row[i + 1] && Math.abs(row[i + 1].start - caption.end) < TICKS_PER_SECOND / 100;
			return [{ caption, words, follows, start: next[words[0]].start + lead, end: next[words[words.length - 1]].end + tail }];
		});
		const round = (seconds: number) => frame(seconds * TICKS_PER_SECOND);
		let free = -Infinity;
		for (const [i, { caption, words, follows, start, end }] of placed.entries()) {
			const after = placed[i + 1];
			const from = Math.max(free, round(Math.max(0, start)));
			// Up to the next one where it was, and never over it.
			const until = after && (follows || round(after.start) < round(end)) ? round(after.start) : round(end);
			free = Math.max(from + frame(TICKS_PER_SECOND / 10), until);
			result.set(caption.element.id, { start: from, end: free, ...texts(caption, words, { next, matches, guessed }, from, free) });
		}
	}
	return result;
}

/** The new voice's words (indices) each caption shows: those it shared, and between captions those said on top, with the one they are nearer to. */
function wordsFor(row: readonly Found[], { next, matches }: Pick<Voices, "next" | "matches">): number[][] {
	const captionOf = (index: number) => row.findIndex(({ first, last }) => index >= first && index <= last);
	const owner = new Map(matches.map((match) => [match.next, captionOf(match.old)]));
	const shown: number[][] = row.map(() => []);
	for (let i = 0; i < next.length;) {
		const own = owner.get(i);
		if (own !== undefined) {
			if (own >= 0) shown[own].push(i);
			i++;
			continue;
		}
		let end = i;
		while (end < next.length && !owner.has(end)) end++;
		const left = i > 0 ? owner.get(i - 1)! : undefined, right = end < next.length ? owner.get(end)! : undefined;
		const first = left ?? firstMatched(matches, row), last = right ?? lastMatched(matches, row);
		if (first >= 0 && first === last) for (let k = i; k < end; k++) shown[first].push(k);
		// With no word of the voice between these captions that none of them shows.
		else if (first >= 0 && last >= 0 && row.slice(first, last).every(({ last: ends }, k) => ends + 1 === row[first + k + 1].first)) {
			// They stand for the words that are not said any more; without any, they go with the nearer one.
			const lost = row.slice(first, last + 1).map(({ first: from, last: to }, k, { length }) => {
				const said = matches.filter((match) => match.old >= from && match.old <= to).map((match) => match.old);
				return !said.length ? to - from + 1 : k === 0 ? to - Math.max(...said) : k === length - 1 ? Math.min(...said) - from : 0;
			});
			const all = lost.reduce((sum, count) => sum + count, 0);
			let nearer = i;
			while (nearer < end && next[nearer].start - next[nearer - 1].end <= next[end].start - next[end - 1].end) nearer++;
			for (let k = i; k < end; k++) {
				let at = ((k - i + 0.5) / (end - i)) * all, owns = 0;
				while (at > lost[owns]) at -= lost[owns++];
				shown[all ? first + owns : k < nearer ? first : last].push(k);
			}
		}
		i = end;
	}
	return shown;
}
/** Before the first word both voices say, words go with the caption that shows it, if it is the first one's; after the last likewise. */
const firstMatched = (matches: Voices["matches"], row: readonly Found[]) => (matches.length && row[0].first <= matches[0].old && row[0].last >= matches[0].old ? 0 : -1);
const lastMatched = (matches: Voices["matches"], row: readonly Found[]) => {
	const last = matches[matches.length - 1]?.old, { first, last: ends } = row[row.length - 1];
	return last !== undefined && first <= last && ends >= last ? row.length - 1 : -1;
};

/** The words of one caption, as it writes them where both voices say them. */
function texts({ words: own }: Found, indices: readonly number[], { next, matches, guessed }: Pick<Voices, "next" | "matches" | "guessed">, start: number, end: number): Pick<NewCaption, "words" | "reworded"> {
	const before = new Map(matches.map((match) => [match.next, match.old]));
	const length = (end - start) / TICKS_PER_SECOND;
	const at = (seconds: number) => Math.round(Math.min(length, Math.max(0, seconds - start / TICKS_PER_SECOND)) * 1000) / 1000;
	const words: CaptionWord[] = [];
	for (const index of indices) {
		const spoken = next[index], was = before.get(index);
		const kept = was === undefined ? [] : own.filter(({ old }) => old === was).map(({ word }) => word);
		const parts: Pick<CaptionWord, "text" | "highlight">[] = kept.length ? kept : spoken.text.trim().split(/\s+/).filter(Boolean).map((text) => ({ text }));
		const step = (spoken.end - spoken.start) / parts.length;
		for (const [i, { text, highlight }] of parts.entries()) words.push({ text, ...(highlight && { highlight }), start: at(spoken.start + i * step), end: at(spoken.start + (i + 1) * step), ...(guessed && { approximate: true }) });
	}
	return { words, reworded: words.length !== own.length || words.some(({ text }, i) => text !== own[i].word.text) };
}
