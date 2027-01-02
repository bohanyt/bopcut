// The lines of a script, for its card and for the names of recordings.

/** `A01. Text`, `B12a: Text` or `C3) Text`. */
const CODED = /^\s*([A-Za-z]{1,4}\d{1,4}[a-z]?)\s*[.:)]\s+(.+?)\s*$/;

/** The coded lines when there are any, without the headings and notes between them; else every line that is not empty: `{ code, text }`. */
export function scriptLines(text) {
	const raw = text.split(/\r?\n/);
	const coded = raw.flatMap((line) => {
		const [, code, said] = CODED.exec(line) ?? [];
		return code ? [{ code: code.toUpperCase(), text: said }] : [];
	});
	return coded.length ? coded : raw.map((line) => line.trim()).filter(Boolean).map((said) => ({ code: null, text: said }));
}

/** Where the line number `i` of `scriptLines` ends in the text. */
export function endOfLine(text, i) {
	const isCoded = text.split(/\r?\n/).some((row) => CODED.test(row));
	let [from, left] = [0, i];
	for (const row of text.split("\n")) {
		const long = row.replace(/\s+$/, "").length;
		if ((isCoded ? CODED.test(row) : long > 0) && left-- === 0) return from + long;
		from += row.length + 1;
	}
	return text.length;
}

const isSaid = (row) => !!row.trim() && !row.trim().startsWith("#");
/** What is said in a line without a code, also of a list with numbers. */
const wordsOf = (row) => /^\s*(?:\d{1,3}\s*[.)]\s+)?(.+?)\s*$/.exec(row)[1];
const codeOf = (row) => CODED.exec(row)?.[1].toUpperCase();

/** A code as it stands in a script: the letter of a line that came later is a small one. */
const written = (code) => code.replace(/(\d)([A-Z])$/, (_, number, letter) => number + letter.toLowerCase());

const bits = (text) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** Whether one line is the other with some words changed. */
const isAlike = (one, other) => {
	const [a, b] = [bits(one), bits(other)];
	return a.filter((bit) => b.includes(bit)).length * 2 >= Math.max(a.length, b.length, 1);
};

/**
 * The codes of the lines `old` for the lines `now`, which are both `{ code, text }`: each keeps its own by its words, and
 * the same words said twice in their order. Between two lines that were found, the others are the same ones with other
 * words when there are as many as before. In another script nothing is found; where it is only a greeting, or a line here and
 * there, the others have to look like the ones they stand for.
 */
function keptCodes(now, old) {
	const left = new Map();
	old.forEach(({ text }, i) => left.set(text, [...(left.get(text) ?? []), i]));
	const own = new Set(now.map(({ code }) => code).filter(Boolean));
	const found = now.map(({ code, text }) => {
		if (code) return old.findIndex((one) => one.code === code);
		const all = (left.get(text) ?? []).filter((i) => !own.has(old[i].code));
		left.set(text, all.slice(1));
		return all[0] ?? -1;
	});
	const kept = found.map((i) => (i >= 0 ? old[i].code : null));
	if (!kept.some(Boolean)) return kept;
	const isSame = found.filter((i) => i >= 0).length * 2 >= now.length;
	const spent = new Set([...own, ...kept]);
	let [from, was] = [-1, -1];
	for (let to = 0; to <= now.length; to++) {
		const is = to === now.length ? old.length : found[to];
		if (is < 0) continue;
		if (to - from === is - was) {
			for (let i = 1; i < to - from; i++) {
				const { code, text } = old[was + i];
				if (!now[from + i].code && !spent.has(code) && (isSame || isAlike(text, now[from + i].text))) kept[from + i] = code;
			}
		}
		[from, was] = [to, is];
	}
	return kept;
}

/**
 * The text with a code on each line that is said: recordings go by it, whatever else is changed or added. Lines that are
 * only written down get A01, A02 and so on, with a letter that is not among the codes that are `taken`. A line of the text
 * `before` keeps its code. Where all of those had one, a new line gets that of the line above with a letter more, as A03b.
 * Nothing changes in a script with notes between its lines.
 */
export function withCodes(text, before = "", taken = []) {
	const rows = text.split(/\r?\n/);
	const said = rows.filter(isSaid);
	const bare = said.filter((row) => !codeOf(row));
	const old = before.split(/\r?\n/).filter(isSaid);
	const wasCoded = old.length > 0 && old.every(codeOf);
	if (!bare.length || (bare.length < said.length && !wasCoded)) return text;
	const linesOf = (all) => all.map((row) => ({ code: codeOf(row) ?? null, text: codeOf(row) ? scriptLines(row)[0].text : wordsOf(row) }));
	const codes = wasCoded ? keptCodes(linesOf(said), linesOf(old)) : said.map(() => null);
	said.forEach((row, i) => (codes[i] = codeOf(row) ?? codes[i]));
	const spent = new Set([...codes.filter(Boolean), ...old.map(codeOf).filter(Boolean), ...taken]);
	const lettersOf = (code) => /^[A-Z]+/.exec(code)[0];
	const isNew = !codes.some(Boolean);
	const letters = isNew ? ([..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].find((one) => ![...spent].some((code) => lettersOf(code) === one)) ?? "A") : lettersOf(codes.find(Boolean));
	const wide = Math.max(2, String(said.length).length);
	let last = Math.max(0, ...[...spent].filter((code) => lettersOf(code) === letters).map((code) => Number(/\d+/.exec(code)[0])));
	let above = "";
	const next = () => {
		const own = /^[A-Z]+\d+/.exec(above)?.[0];
		const more = !isNew && own ? [..."BCDEFGHIJKLMNOPQRSTUVWXYZ"].find((one) => !spent.has(own + one)) : null;
		return more ? own + more : letters + String(++last).padStart(wide, "0");
	};
	let i = 0;
	return rows
		.map((row) => {
			if (!isSaid(row)) return row;
			above = codes[i++] ?? next();
			spent.add(above);
			return codeOf(row) ? row : `${written(above)}. ${wordsOf(row)}`;
		})
		.join("\n");
}

/** Codes that more than one line has: recordings go by them. */
export function repeatedCodes(lines) {
	const seen = new Set();
	return [...new Set(lines.flatMap(({ code }) => (code && seen.has(code) ? [code] : (seen.add(code), []))))];
}
