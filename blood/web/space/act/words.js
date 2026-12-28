// Words as they are compared: how alike two of them are, whatever their marks, case and doubled letters.

/** A word without its marks, in small letters; the same letter twice counts once, and so does a syllable said three times. */
export const foldWord = (text) => {
	const letters = text
		.normalize("NFD")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]/gu, "");
	return letters.replace(/(\p{L})\1+/gu, "$1").replace(/(\p{L}\p{L})(?:\1){2,}/gu, "$1$1");
};

/** The name that is meant by one with a letter or two wrong. */
export function nearest(asked, names) {
	let best;
	let least = Math.max(1, Math.floor(asked.length / 3)) + 1;
	for (const name of names) {
		const off = apart(asked, name);
		if (off < least) [best, least] = [name, off];
	}
	return best;
}

/** How many letters have to be put in, taken out or changed to get from one word to the other. */
function apart(a, b) {
	let row = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const next = [i];
		for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
		row = next;
	}
	return row[b.length];
}
