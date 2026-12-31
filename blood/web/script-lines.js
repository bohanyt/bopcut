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

/** Codes that more than one line has: recordings go by them. */
export function repeatedCodes(lines) {
	const seen = new Set();
	return [...new Set(lines.flatMap(({ code }) => (code && seen.has(code) ? [code] : (seen.add(code), []))))];
}
