// What was heard against what was said.

/** A text as its words, with nothing that can't be heard: "Orang-orang, 2010!" is orang, orang, 2010. */
export const wordsOf = (text) => text.normalize("NFKC").toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean);

/**
 * The cheapest way from the words `said` to the words `heard`: `right`, `other`, `missing` and `more`
 * words, and `pairs`, the places `[i, j]` of the words that are the same.
 */
export function compare(said, heard) {
	const cost = Array.from({ length: said.length + 1 }, (_, i) => Array.from({ length: heard.length + 1 }, (_, j) => (i ? (j ? 0 : i) : j)));
	for (let i = 1; i <= said.length; i++) for (let j = 1; j <= heard.length; j++) cost[i][j] = Math.min(cost[i - 1][j - 1] + (said[i - 1] === heard[j - 1] ? 0 : 1), cost[i - 1][j] + 1, cost[i][j - 1] + 1);
	const got = { right: 0, other: 0, missing: 0, more: 0, pairs: [] };
	for (let i = said.length, j = heard.length; i || j; ) {
		const same = i && j && said[i - 1] === heard[j - 1];
		if (i && j && cost[i][j] === cost[i - 1][j - 1] + (same ? 0 : 1)) {
			i -= 1;
			j -= 1;
			if (same) {
				got.right += 1;
				got.pairs.unshift([i, j]);
			} else got.other += 1;
		} else if (i && cost[i][j] === cost[i - 1][j] + 1) {
			i -= 1;
			got.missing += 1;
		} else {
			j -= 1;
			got.more += 1;
		}
	}
	return got;
}

/** The value below which the part `p` of the numbers lies. */
export function at(numbers, p) {
	const sorted = [...numbers].sort((a, b) => a - b);
	return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : Number.NaN;
}
