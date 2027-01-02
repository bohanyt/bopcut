// Where each letter of a text stands that text.js laid out: for the caret and the marks over it while somebody types in
// it on the picture.

export const RIGHT_TO_LEFT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/;
/** Arabic, and scripts like it: a letter looks otherwise, and is as wide as that, when another one follows. */
const JOINS = /[\u0600-\u08FF\uFB50-\uFDFF\uFE70-\uFEFC]/;
/** Stands for the letter that follows. */
const JOINER = "\u200D";

/**
 * The lines of `made`, as `Texts` has them after painting: `[{ top, bottom, isRight, pieces }]`, from the place of the
 * clip, y down. A piece is a word or the space after it, a list of `[index, x]`: where the caret stands before the letter
 * with that index in all the text says, and last where it stands after the piece. `isRight`: the line reads from right to left.
 * `widthOf(text)` measures in the font of the text, `lettersOf(text)` takes it apart as a person counts.
 */
export function rowsOf(made, widthOf, lettersOf) {
	const space = widthOf(" ");
	const rows = [];
	/** Where the last line ended in the text. */
	let ended = -1;
	for (const line of made.lines) {
		const pieces = [];
		const isBack = (word) => (line.isMixed ? RIGHT_TO_LEFT.test(word.text) : line.isRight);
		for (const [i, word] of line.words.entries()) {
			const before = line.words[i - 1];
			const stops = stopsIn(word, isBack(word), made, widthOf, lettersOf);
			if (before) {
				const end = pieces.at(-1).at(-1);
				pieces.push([end, [word.from, line.isMixed ? end[1] + (isBack(before) ? -space : space) : stops[0][1]]]);
			}
			pieces.push(stops);
		}
		// A caption has no word on an empty line.
		if (!pieces.length) pieces.push([[rows.length ? made.says.indexOf("\n", Math.max(0, ended)) + 1 : 0, line.left]]);
		ended = pieces.at(-1).at(-1)[0];
		// As far as its letters reach: some go further up or down than the font says.
		rows.push({ top: line.base - line.up + made.shift, bottom: line.base + line.down + made.shift, isRight: !!line.isRight, pieces });
	}
	return rows;
}

/** The stops of one word. One that is said now may stand larger, around its middle. */
function stopsIn(word, isBack, made, widthOf, lettersOf) {
	const grown = word.isSpoken ? made.bump : 1;
	const middle = word.x + word.width / 2;
	const at = (wide) => middle + ((isBack ? word.x + word.width - wide : word.x + wide) - middle) * grown;
	const stops = [[word.from, at(0)]];
	let have = "";
	for (const letter of lettersOf(word.raw)) {
		have += letter;
		const isAll = have.length === word.raw.length;
		const joiner = JOINS.test(letter) ? JOINER : "";
		stops.push([word.from + have.length, at(isAll ? word.width : Math.min(word.width, widthOf(made.caseOf(have) + joiner) * word.scale))]);
	}
	return stops;
}
