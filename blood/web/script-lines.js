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

const isSaid = (row) => !!row.trim() && !row.trim().startsWith("#");
/** What is said in a line without a code, also of a list with numbers. */
const wordsOf = (row) => /^\s*(?:\d{1,3}\s*[.)]\s+)?(.+?)\s*$/.exec(row)[1];
const codeOf = (row) => CODED.exec(row)?.[1].toUpperCase();

/**
 * The text with a code on each line that is said: recordings go by it, whatever else is changed or added. Lines that are
 * only written down get A01, A02 and so on, with a letter that is not among the codes that are `taken`. A line of the text
 * `before` keeps its code, by its words, or by its place when there are as many. Where all of those had one, a new line
 * gets that of the line above with a letter more, as A03b. Nothing changes in a script with notes between its lines.
 */
export function withCodes(text, before = "", taken = []) {
	const rows = text.split(/\r?\n/);
	const said = rows.filter(isSaid);
	const bare = said.filter((row) => !codeOf(row));
	const old = before.split(/\r?\n/).filter(isSaid);
	if (!bare.length || (bare.length < said.length && !(old.length && old.every(codeOf)))) return text;
	const known = new Map(scriptLines(before).flatMap(({ code, text }) => (code ? [[text, code]] : [])));
	const used = new Set(said.map(codeOf).filter(Boolean));
	const codes = rows.map((row) => (isSaid(row) ? (codeOf(row) ?? "") : null));
	const places = rows.flatMap((row, i) => (isSaid(row) ? [i] : []));
	const keep = (i, code) => {
		if (codes[i] || !code || used.has(code)) return;
		used.add(code);
		codes[i] = code;
	};
	for (const i of places) keep(i, known.get(wordsOf(rows[i])));
	if (old.length === said.length) places.forEach((i, n) => keep(i, codeOf(old[n])));
	const spent = new Set([...used, ...known.values(), ...taken]);
	const lettersOf = (code) => /^[A-Z]+/.exec(code)[0];
	const isNew = !codes.some(Boolean);
	const letters = isNew ? ([..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].find((one) => ![...spent].some((code) => lettersOf(code) === one)) ?? "A") : lettersOf(codes.find(Boolean));
	const wide = Math.max(2, String(said.length).length);
	let last = isNew ? 0 : Math.max(...[...spent].filter((code) => lettersOf(code) === letters).map((code) => Number(/\d+/.exec(code)[0])));
	let above = "";
	const next = () => {
		const own = /^[A-Z]+\d+/.exec(above)?.[0];
		const more = !isNew && own ? [..."bcdefghijklmnopqrstuvwxyz"].find((one) => !spent.has(own + one.toUpperCase())) : null;
		return more ? own + more : letters + String(++last).padStart(wide, "0");
	};
	return rows
		.map((row, i) => {
			if (codes[i] === null) return row;
			const code = codes[i] || next();
			above = code.toUpperCase();
			spent.add(above);
			return codeOf(row) ? row : `${code}. ${wordsOf(row)}`;
		})
		.join("\n");
}

/** Codes that more than one line has: recordings go by them. */
export function repeatedCodes(lines) {
	const seen = new Set();
	return [...new Set(lines.flatMap(({ code }) => (code && seen.has(code) ? [code] : (seen.add(code), []))))];
}
