// The caret among the letters of a text on the picture, by the lines of sources/rows-of.js: where it stands, which letter
// is under the pointer, what is marked. `text` is `{ rows, space }`.

/** The index after the last letter of a line. */
const endOf = ({ pieces }) => pieces.at(-1).at(-1)[0];
const startOf = ({ pieces }) => pieces[0][0][0];

/** Where the caret stands at an index: `{ row, x }`. After a letter it goes with that one, and not with the one that follows. */
export function spotOf({ rows, space }, index) {
	let best = { row: 0, x: 0, rank: -1 };
	for (const [row, { pieces, isRight }] of rows.entries())
		for (const stops of pieces) {
			const [first] = stops[0];
			const [last, end] = stops.at(-1);
			if (index < first) continue;
			// Spaces where a line breaks by itself are not drawn: the caret goes on all the same.
			if (index > last) best = best.rank > 0 ? best : { row, x: end + (isRight ? -1 : 1) * space * (index - last), rank: 0 };
			else if (index > first && best.rank < 2) best = { row, x: stops.findLast(([at]) => at <= index)[1], rank: 2 };
			else if (best.rank < 1) best = { row, x: stops[0][1], rank: 1 };
		}
	return { row: best.row, x: best.x };
}

/** The line at a height: one reaches halfway to the next. */
export function rowAt({ rows }, y) {
	const found = rows.findIndex(({ bottom }, i) => i + 1 === rows.length || y < (bottom + rows[i + 1].top) / 2);
	return Math.max(0, found);
}

/** What is nearest to a place: `index` for the caret, and `letter`, the index of the letter that lies there. */
export function nearest(text, x, row) {
	let [index, letter] = [0, 0];
	let [far, off] = [Infinity, Infinity];
	for (const stops of text.rows[row].pieces)
		for (const [i, [at, here]] of stops.entries()) {
			if (Math.abs(x - here) < far) [far, index] = [Math.abs(x - here), at];
			const next = stops[i + 1]?.[1];
			if (next === undefined) continue;
			const beside = Math.max(0, Math.min(here, next) - x, x - Math.max(here, next));
			if (beside < off) [off, letter] = [beside, at];
		}
	return { index, letter: off === Infinity ? index : letter };
}

/** What is marked from one index to another: `[{ row, left, right }]`. A line break that is marked too is as wide as a space. */
export function marksOf({ rows, space }, from, to) {
	const out = [];
	for (const [row, line] of rows.entries()) {
		const add = (a, b) => {
			const [left, right] = [Math.min(a, b), Math.max(a, b)];
			if (right - left < 0.01) return;
			const last = out.at(-1);
			if (last?.row === row && left <= last.right + 0.5 && right >= last.left - 0.5) Object.assign(last, { left: Math.min(left, last.left), right: Math.max(right, last.right) });
			else out.push({ row, left, right });
		};
		for (const stops of line.pieces) {
			if (to <= stops[0][0] || from >= stops.at(-1)[0]) continue;
			add((stops.findLast(([at]) => at <= from) ?? stops[0])[1], (stops.find(([at]) => at >= to) ?? stops.at(-1))[1]);
		}
		const end = endOf(line);
		if (row + 1 < rows.length && from <= end && to > end) {
			const [, x] = line.pieces.at(-1).at(-1);
			add(x, x + (line.isRight ? -space : space));
		}
	}
	return out;
}

/** Where the caret goes by a key: `{ index, goal }`, or null for any other. `goal` is the place across that it keeps from line to line. */
export function goes(text, key, index, goal = null) {
	const { row, x } = spotOf(text, index);
	const line = text.rows[row];
	if (key === "Home") return { index: startOf(line), goal: null };
	if (key === "End") return { index: endOf(line), goal: null };
	const to = { ArrowUp: row - 1, ArrowDown: row + 1 }[key];
	if (to === undefined) return null;
	const across = goal ?? x;
	if (to < 0) return { index: 0, goal: across };
	if (to >= text.rows.length) return { index: endOf(text.rows.at(-1)), goal: across };
	return { index: nearest(text, across, to).index, goal: across };
}

const words = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: "word" }) : null;
/** The word, or what stands between two, that has the letter with this index: `[from, to]`. */
export function wordAt(says, letter) {
	if (!says) return [0, 0];
	const at = Math.min(letter, says.length - 1);
	const one = words?.segment(says).containing(at);
	return one ? [one.index, one.index + one.segment.length] : [0, says.length];
}
