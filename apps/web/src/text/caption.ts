import type { TextElement } from "@/timeline";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";

export interface CaptionWord {
	text: string;
	/** Seconds in the untrimmed element. Intervals are half-open. */
	start: number;
	end: number;
	highlight?: boolean;
	approximate?: boolean;
}

export interface CaptionData {
	words: CaptionWord[];
	approximate: boolean;
}

/** The caption with every word `seconds` later. */
export const wordsLater = (caption: CaptionData, seconds: number): CaptionData => ({
	...caption, words: caption.words.map((word) => ({ ...word, start: word.start + seconds, end: word.end + seconds })),
});

export const captionTokens = (text: string): string[] =>
	text.match(/\S+/gu) ?? [];
const matchKey = (text: string) =>
	text
		.normalize("NFKC")
		.toLocaleLowerCase()
		.replace(/[\p{P}\p{S}]/gu, "");

export function distributeWordTimings(
	text: string,
	duration: number,
	start = 0,
): CaptionData {
	const tokens = captionTokens(text);
	const step = Math.max(0, duration) / Math.max(1, tokens.length);
	return {
		approximate: true,
		words: tokens.map((text, i) => ({
			text,
			start: start + i * step,
			end: start + (i + 1) * step,
			approximate: true,
		})),
	};
}

/** How far the last word may end after its caption: rounded times, or a caption ended on a frame. */
const LAST_WORD_OVERRUN = 0.25;

/**
 * The words with the small misfits of real speech times put right: a word that runs into the next one ends
 * where that starts, and one that ends a little after the caption ends with it. Anything else is refused, by name.
 */
function fittingWords({ tokens, duration, words }: { tokens: readonly string[]; duration: number; words: readonly CaptionWord[] }): CaptionWord[] {
	if (tokens.length !== words.length) {
		throw new Error(`caption: the text has ${tokens.length} words and words has ${words.length} entries. Give one entry for each word of the text, in order`);
	}
	const shown = (value: number) => `${Math.round(value * 1000) / 1000} s`;
	return words.map((word, i) => {
		const refuse = (what: string) => new Error(`caption: word ${i + 1} ("${word.text}") ${what}. Times are seconds from the start of the caption`);
		if (word.text !== tokens[i]) throw refuse(`does not match the text, which has "${tokens[i]}" there`);
		if (!Number.isFinite(word.start) || !Number.isFinite(word.end) || word.start < 0) throw refuse("needs a start and an end of 0 or later");
		if (word.end <= word.start) throw refuse(`ends at ${shown(word.end)}, not after its start at ${shown(word.start)}`);
		if (word.start >= duration || word.end > duration + LAST_WORD_OVERRUN) {
			throw refuse(`plays from ${shown(word.start)} to ${shown(word.end)}, past the end of the caption at ${shown(duration)}`);
		}
		const next = words[i + 1]?.start ?? Number.POSITIVE_INFINITY;
		if (next <= word.start) throw refuse(`starts at ${shown(word.start)}, and the word after it no later (${shown(next)})`);
		return { ...word, end: Math.min(word.end, next, duration) };
	});
}

export function makeCaption(
	text: string,
	duration: number,
	words?: CaptionWord[],
): CaptionData {
	if (!Number.isFinite(duration) || duration <= 0)
		throw new Error("Caption duration must be positive");
	if (!words) return distributeWordTimings(text, duration);
	return {
		words: fittingWords({ tokens: captionTokens(text), duration, words }),
		approximate: words.some((word) => word.approximate === true),
	};
}

/**
 * The words' own times when they fit the caption, else even ones that keep each word's highlight (an
 * overlapping next caption may have shortened it past its last words, or a word may have no length).
 */
export function fittedCaption({
	text,
	duration,
	words,
}: {
	text: string;
	duration: number;
	words: readonly CaptionWord[];
}): CaptionData {
	try {
		return makeCaption(text, duration, [...words]);
	} catch {
		const even = makeCaption(text, duration);
		return {
			...even,
			words: even.words.map((word, index) =>
				words[index]?.highlight ? { ...word, highlight: true } : word,
			),
		};
	}
}

export function activeWordIndex(
	words: readonly CaptionWord[],
	time: number,
): number {
	return words.findIndex((word) => time >= word.start && time < word.end);
}

/** Pair repeated words in order when the same words are rearranged. */
function keepReorderedHighlights(edited: CaptionData, original: readonly CaptionWord[]): CaptionData {
	if (edited.words.length !== original.length || original.every(word => word.highlight === undefined)) return edited;

	const identity = (text: string) => matchKey(text) || text;
	const originalByText = new Map<string, CaptionWord[]>();
	for (let i = original.length - 1; i >= 0; i--) {
		const word = original[i];
		const key = identity(word.text);
		const matches = originalByText.get(key) ?? [];
		matches.push(word);
		originalByText.set(key, matches);
	}
	const matches = edited.words.map(word => originalByText.get(identity(word.text))?.pop());
	if (!matches.every(word => word !== undefined)) return edited;
	for (const [index, word] of edited.words.entries()) {
		const highlight = matches[index].highlight;
		if (highlight === undefined) delete word.highlight;
		else word.highlight = highlight;
	}
	return edited;
}

/** Keep matching words in order; evenly distribute changed runs between retained anchors. */
export function editCaptionText(
	caption: CaptionData,
	text: string,
	duration: number,
	start = 0,
): CaptionData {
	const tokens = captionTokens(text);
	const old = caption.words;
	// Runs on every keystroke: normalize each word once and compare numbers in the table.
	const keys = new Map<string, number>();
	const keyOf = (word: string) => {
		const key = matchKey(word);
		let id = keys.get(key);
		if (id === undefined) keys.set(key, (id = keys.size));
		return id;
	};
	const oldKeys = Uint32Array.from(old, (word) => keyOf(word.text));
	const newKeys = Uint32Array.from(tokens, keyOf);
	const words: (CaptionWord | undefined)[] = tokens.map(() => undefined);
	// The walk below matches equal words as soon as it meets them, so a shared start needs no table.
	let i = 0;
	let j = 0;
	while (i < old.length && j < tokens.length && oldKeys[i] === newKeys[j]) {
		words[j] = { ...old[i], text: tokens[j] };
		i++;
		j++;
	}
	const offset = i;
	const columns = tokens.length - offset + 1;
	const table = Array.from({ length: old.length - offset + 1 }, () => new Uint32Array(columns));
	for (let row = old.length - 1; row >= offset; row--) {
		const here = table[row - offset];
		const below = table[row - offset + 1];
		for (let column = tokens.length - 1; column >= offset; column--) {
			const at = column - offset;
			here[at] = oldKeys[row] === newKeys[column] ? 1 + below[at + 1] : Math.max(below[at], here[at + 1]);
		}
	}
	while (i < old.length && j < tokens.length) {
		if (oldKeys[i] === newKeys[j]) {
			words[j] = { ...old[i], text: tokens[j] };
			i++;
			j++;
		} else if (table[i + 1 - offset][j - offset] >= table[i - offset][j + 1 - offset]) i++;
		else j++;
	}
	for (let from = 0; from < words.length; ) {
		if (words[from]) {
			from++;
			continue;
		}
		let to = from;
		while (to < words.length && !words[to]) to++;
		const left = words[from - 1]?.end ?? start;
		const right = words[to]?.start ?? start + duration;
		// Insertions between contiguous timings have no room: redistribute the phrase.
		if (right <= left) {
			const distributed = distributeWordTimings(text, duration, start);
			distributed.words.forEach((word, index) => {
				if (words[index]?.highlight) word.highlight = true;
			});
			return keepReorderedHighlights(distributed, old);
		}
		for (let k = from; k < to; k++) {
			words[k] = {
				text: tokens[k],
				start: left + ((right - left) * (k - from)) / (to - from),
				end: left + ((right - left) * (k - from + 1)) / (to - from),
				approximate: true,
			};
		}
		from = to;
	}
	const result = words.filter(
		(word): word is CaptionWord => word !== undefined,
	);
	return keepReorderedHighlights({
		words: result,
		approximate: result.some((word) => word.approximate === true),
	}, old);
}

export function reconcileCaptionEdit(
	previous: TextElement,
	next: TextElement,
): TextElement {
	if (!previous.caption || next.caption !== previous.caption) return next;
	const visibleEnd = next.trimStart + next.duration;
	// Old duration-only edits can leave saved words beyond the recorded trim.
	const wordEnd = previous.caption.words.at(-1)?.end ?? 0;
	const extent = Math.max(
		visibleEnd,
		previous.trimStart + previous.duration + previous.trimEnd,
		Math.ceil(wordEnd * TICKS_PER_SECOND - 1e-6),
	);
	const trimEnd = mediaTime({ ticks: extent - visibleEnd });
	if (previous.params.content === next.params.content) {
		return trimEnd === next.trimEnd ? next : { ...next, trimEnd };
	}
	return {
		...next,
		trimEnd,
		// New and redistributed words stay inside the clip's source window, which starts at trimStart.
		caption: editCaptionText(
			previous.caption,
			String(next.params.content ?? ""),
			(extent - next.trimStart) / TICKS_PER_SECOND,
			next.trimStart / TICKS_PER_SECOND,
		),
	};
}

/** Wrap words without breaking explicit paragraphs. The width limit wins if a pair cannot fit. */
export function wrapCaptionWords(
	text: string,
	maxWidth: number,
	noOrphan: boolean,
	/** The width of a word (`index`: its place in the text) or of a space. */
	measure: (text: string, index?: number) => number,
	extraSpace = 0,
): number[][] {
	let offset = 0;
	const output: number[][] = [];
	for (const paragraph of text.split(/\r?\n/u)) {
		const tokens = captionTokens(paragraph);
		const first = offset;
		const widths = tokens.map((token, i) => measure(token, first + i));
		const gap = measure(" ") + extraSpace;
		const width = (line: number[]) =>
			line.reduce((sum, index) => sum + widths[index - offset], 0) +
			Math.max(0, line.length - 1) * gap;
		const lines: number[][] = [[]];
		for (let i = 0; i < tokens.length; i++) {
			let line = lines[lines.length - 1];
			if (
				line.length &&
				maxWidth > 0 &&
				width([...line, offset + i]) > maxWidth
			) {
				line = [];
				lines.push(line);
			}
			line.push(offset + i);
		}
		const last = lines[lines.length - 1];
		const before = lines[lines.length - 2];
		if (noOrphan && last.length === 1 && before && before.length > 1) {
			const pair = [before[before.length - 1], ...last];
			if (maxWidth <= 0 || width(pair) <= maxWidth) {
				before.pop();
				last.unshift(pair[0]);
			}
		}
		output.push(...lines);
		offset += tokens.length;
	}
	return output;
}
