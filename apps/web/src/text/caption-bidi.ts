// The order a caption line's words are placed in, left to right. Captions draw word by word (for timing,
// highlights and reveals), so the canvas cannot reorder a right-to-left line the way it does a line drawn
// at once: without this, Hebrew or Arabic words read backwards. These are the Unicode bidirectional rules
// (UAX #9) applied to whole words and the spaces between them: within a word, the canvas still orders
// the letters itself.

type Direction = "L" | "R" | "EN" | "N";

const STRONG_LETTER = /\p{L}/u;
// Hebrew, Arabic, Syriac, Thaana, N'Ko and nearby scripts, with their presentation forms.
const RTL_LETTER = /[֐-ࣿיִ-﷿ﹰ-﻿]/;
const DIGIT = /\p{Nd}/u;

/** A word's direction: its first letter's (R right to left, L left to right), a number (EN), or neither (N). */
function wordDirection(word: string): Direction {
	const letter = STRONG_LETTER.exec(word)?.[0];
	if (letter) return RTL_LETTER.test(letter) ? "R" : "L";
	return DIGIT.test(word) ? "EN" : "N";
}

/** True when a word starts with a right-to-left letter: it is drawn right to left (its punctuation too). */
export function isRtlWord(word: string): boolean {
	return wordDirection(word) === "R";
}

/** A paragraph reads right to left when its first letter does (as `dir="auto"`). */
function isRtlParagraph(words: string[]): boolean {
	for (const word of words) {
		const direction = wordDirection(word);
		if (direction === "R") return true;
		if (direction === "L") return false;
	}
	return false;
}

/**
 * Embedding levels of a paragraph's items: word 0, the space after it, word 1, ... (rules W7, N1, N2,
 * I1 and I2). Even levels read left to right, odd ones right to left.
 */
function paragraphLevels(words: string[], rtl: boolean): number[] {
	const types: Direction[] = [];
	words.forEach((word, index) => {
		if (index > 0) types.push("N");
		types.push(wordDirection(word));
	});
	const embedding = rtl ? "R" : "L";
	// W7: a number after left-to-right text (or at the start of a left-to-right paragraph) reads as it.
	let lastStrong: Direction = embedding;
	for (let i = 0; i < types.length; i++) {
		if (types[i] === "L" || types[i] === "R") lastStrong = types[i];
		else if (types[i] === "EN" && lastStrong === "L") types[i] = "L";
	}
	// N1, N2: spaces and punctuation between two sides of one direction take it (numbers count as right
	// to left here), otherwise the paragraph's.
	const sideOf = (type: Direction) => (type === "L" ? "L" : "R");
	for (let i = 0; i < types.length; ) {
		if (types[i] !== "N") {
			i++;
			continue;
		}
		let end = i;
		while (end < types.length && types[end] === "N") end++;
		const before = i > 0 ? sideOf(types[i - 1]) : embedding;
		const after = end < types.length ? sideOf(types[end]) : embedding;
		types.fill(before === after ? before : embedding, i, end);
		i = end;
	}
	// I1, I2.
	return types.map((type) => (rtl ? (type === "R" ? 1 : 2) : type === "L" ? 0 : type === "R" ? 1 : 2));
}

/** L2: from the highest level down to the lowest odd one, reverse each run at that level or higher. */
function reorder<T>(items: T[], levels: number[]): T[] {
	const order = items.map((_, index) => index);
	const highest = Math.max(...levels);
	const lowestOdd = Math.min(...levels.map((level) => (level % 2 ? level : level + 1)));
	for (let level = highest; level >= lowestOdd; level--) {
		for (let i = 0; i < order.length; ) {
			if (levels[order[i]] < level) {
				i++;
				continue;
			}
			let end = i;
			while (end < order.length && levels[order[end]] >= level) end++;
			order.splice(i, end - i, ...order.slice(i, end).reverse());
			i = end;
		}
	}
	return order.map((index) => items[index]);
}

/**
 * Each wrapped line's words (indices into the caption's tokens) in the order they are placed, left to
 * right. Directions are resolved per paragraph, then each line is reordered on its own (as UAX #9 does
 * after line breaking). A caption with no right-to-left letter keeps its lines as they are.
 */
export function captionVisualOrder(text: string, tokens: string[], lines: number[][]): number[][] {
	if (!RTL_LETTER.test(text)) return lines;
	// The paragraph of each token, and its place in it.
	const paragraphOf: { levels: number[]; first: number }[] = [];
	let offset = 0;
	for (const paragraph of text.split(/\r?\n/u)) {
		// Tokens as `captionTokens` and `wrapCaptionWords` cut them.
		const count = paragraph.match(/\S+/gu)?.length ?? 0;
		const words = tokens.slice(offset, offset + count);
		const entry = { levels: paragraphLevels(words, isRtlParagraph(words)), first: offset };
		for (let i = 0; i < count; i++) paragraphOf.push(entry);
		offset += count;
	}
	return lines.map((line) => {
		if (line.length < 2) return line;
		const { levels, first } = paragraphOf[line[0]];
		// The line's words and the spaces between them, at their paragraph levels.
		const items: (number | null)[] = [];
		const itemLevels: number[] = [];
		line.forEach((index, column) => {
			const local = index - first;
			if (column > 0) {
				items.push(null);
				itemLevels.push(levels[2 * local - 1]);
			}
			items.push(index);
			itemLevels.push(levels[2 * local]);
		});
		return reorder(items, itemLevels).filter((item): item is number => item !== null);
	});
}
