// How close heard words are to a hand-checked reference: the word error rate, and how far the times of
// the words both have are apart. Used by scripts/words-bench.ts on a folder of clips (pure, for tests).
import type { SourceWord } from "@/media/words";

/** The alignment table's size limit (about 100 MB): two lists of 5,000 words fit. */
const MAX_CELLS = 25_000_000;

/** A reference word; without times (a plain transcript) only the error rate is measured. */
export type ReferenceWord = { text: string; start?: number; end?: number };

/** A word as the comparison sees it: lower case, without punctuation, so "Halo," and "halo" are the same. */
export const benchKey = (text: string) => text.normalize("NFKC").toLocaleLowerCase().replace(/[\p{P}\p{S}]/gu, "");

/** The words of a plain transcript, in order. */
export const transcriptWords = (text: string): ReferenceWord[] => (text.match(/\S+/gu) ?? []).map((word) => ({ text: word }));

export type BenchResult = {
	/** Words in the reference, and how many were heard as another word, missed, or added. */
	reference: number;
	substituted: number;
	missed: number;
	added: number;
	/** (substituted + missed + added) / reference; 0 when both are empty. */
	wordErrorRate: number;
	/** Words heard right that both have times for, and how far their starts and ends are apart, in seconds. */
	timed: number;
	startOffsets: number[];
	endOffsets: number[];
	/** Pairs that differ, in order: what the reference says and what was heard ("" for a missed or added word). */
	errors: { said: string; heard: string; at?: number }[];
};

/**
 * Aligns the heard words to the reference with the fewest edits (substitutions, misses and additions
 * count one each) and measures the time of each word heard right.
 */
export function compareWords(reference: readonly ReferenceWord[], heard: readonly SourceWord[]): BenchResult {
	const said = reference.map(({ text }) => benchKey(text)).filter(Boolean);
	const saidWords = reference.filter(({ text }) => benchKey(text));
	const got = heard.filter(({ text }) => benchKey(text));
	const keys = got.map(({ text }) => benchKey(text));
	const rows = said.length + 1;
	const columns = keys.length + 1;
	if (rows * columns > MAX_CELLS) throw new Error(`Too many words to compare at once (${said.length} and ${keys.length}): use clips of a few minutes.`);
	// Edit distances from the end: cost[i][j] for said[i..] against keys[j..].
	const cost = new Uint32Array(rows * columns);
	for (let i = said.length; i >= 0; i--) {
		for (let j = keys.length; j >= 0; j--) {
			const at = i * columns + j;
			if (i === said.length) cost[at] = keys.length - j;
			else if (j === keys.length) cost[at] = said.length - i;
			else cost[at] = Math.min(
				cost[(i + 1) * columns + j + 1] + (said[i] === keys[j] ? 0 : 1),
				cost[(i + 1) * columns + j] + 1,
				cost[i * columns + j + 1] + 1,
			);
		}
	}
	const result: BenchResult = { reference: said.length, substituted: 0, missed: 0, added: 0, wordErrorRate: 0, timed: 0, startOffsets: [], endOffsets: [], errors: [] };
	let i = 0;
	let j = 0;
	while (i < said.length || j < keys.length) {
		const here = cost[i * columns + j];
		const both = i < said.length && j < keys.length;
		// Among equally short paths: a word heard right, then a missed or added word (which may let the
		// next words line up), then a substitution.
		if (both && said[i] === keys[j] && here === cost[(i + 1) * columns + j + 1]) {
			const { start, end } = saidWords[i];
			if (start !== undefined && end !== undefined) {
				result.timed++;
				result.startOffsets.push(round(got[j].start - start));
				result.endOffsets.push(round(got[j].end - end));
			}
			i++;
			j++;
		} else if (i < said.length && here === cost[(i + 1) * columns + j] + 1) {
			result.missed++;
			result.errors.push({ said: saidWords[i].text, heard: "", ...(saidWords[i].start !== undefined && { at: saidWords[i].start }) });
			i++;
		} else if (j < keys.length && here === cost[i * columns + j + 1] + 1) {
			result.added++;
			result.errors.push({ said: "", heard: got[j].text, at: got[j].start });
			j++;
		} else {
			result.substituted++;
			result.errors.push({ said: saidWords[i].text, heard: got[j].text, at: got[j].start });
			i++;
			j++;
		}
	}
	const wrong = result.substituted + result.missed + result.added;
	result.wordErrorRate = said.length ? round(wrong / said.length, 4) : keys.length ? 1 : 0;
	return result;
}

const round = (value: number, places = 3) => Math.round(value * 10 ** places) / 10 ** places;

/** The value below which `share` of the values lie (nearest rank), of their sizes; null without values. */
export function percentile(values: readonly number[], share: number): number | null {
	if (!values.length) return null;
	const sorted = values.map(Math.abs).sort((a, b) => a - b);
	return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(share * sorted.length) - 1))];
}

/** Several clips together: the error rate over all reference words, and the offsets of all timed words. */
export function benchSummary(results: readonly BenchResult[]) {
	const reference = results.reduce((sum, result) => sum + result.reference, 0);
	const wrong = results.reduce((sum, result) => sum + result.substituted + result.missed + result.added, 0);
	const starts = results.flatMap((result) => result.startOffsets);
	const ends = results.flatMap((result) => result.endOffsets);
	return {
		clips: results.length,
		reference,
		wordErrorRate: reference ? round(wrong / reference, 4) : 0,
		timed: starts.length,
		medianStartOffset: percentile(starts, 0.5),
		medianEndOffset: percentile(ends, 0.5),
		p90StartOffset: percentile(starts, 0.9),
		p90EndOffset: percentile(ends, 0.9),
	};
}
