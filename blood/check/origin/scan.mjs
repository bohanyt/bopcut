// What a file gives to compare, a tree's worth of that (a `Side`), and the questions a new file is
// asked against it.
import { createHash } from "node:crypto";
import { read, kind_of, CODE, COPYABLE, IDENT, NUMBER, PUNCT, STRING, plain_sentence, word_count, comment_sentences, name_parts, hash_text } from "./words.mjs";
import { runs, winnow } from "./prints.mjs";

/// The limits, with the measurements behind them in README.md.
export const LIMITS = {
	/// A shared run of this many tokens fails. Every shared run of `k + w - 1` is sure to be seen.
	exact: { k: 28, w: 8 },
	/// The same with the names left out. Runs with too little variety are not counted.
	renamed: { k: 48, w: 16, variety: 12 },
	/// A file smaller than this many bytes can be equal by chance (an empty file, one line).
	small: 80,
	/// A sentence of a comment or document is reported from this many words, and fails from `sentence_fails`.
	sentence_words: 5,
	sentence_fails: 6,
	/// A name counts from this many parts: `snap_threshold_px` has three. A Blood file with `names` of
	/// them from one old file looks made from that file.
	name_parts: 3,
	names: 4,
	/// A row of numbers counts from this many numbers.
	numbers: 4,
	/// This many names with the same number as in one old file is a table of settings.
	table: 5,
};

/// Kinds of facts with a key of 52 bits, in the order of the stored file.
export const KEYED = ["exact", "renamed", "text", "label", "sentence", "name", "numbers", "pair"];
/// The keyed kinds that are single items of a file, not runs of tokens.
export const ITEMS = ["text", "label", "sentence", "name", "numbers", "pair"];
/// Kinds of facts with a key of 12 bytes of SHA-1.
export const WHOLE = ["lines", "squeezed"];

export const key52 = (text) => (hash_text(text, 0x1b873593) >>> 12) * 4294967296 + (hash_text(text, 0x811c9dc5) >>> 0);
const sha1 = (bytes) => createHash("sha1").update(bytes).digest("hex");
export const blob_id = (bytes) => createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");

const TRIVIAL_NUMBERS = new Set(["0", "1", "2", "0.5", "255", "100", "10"]);
const BETWEEN_NUMBERS = new Set([",", "-", "+", "[", "]", "(", ")"]);
const SHOWN_TEXT = />\s*([\p{L}\p{N}][\p{L}\p{N} .,!?'’:;()&%+/…–-]{1,200}?)\s*</gu;

/// Everything one file gives. `bytes` is a Buffer. With `whole`, only what compares the file as a whole.
export function facts(path, bytes, whole = false) {
	const kind = kind_of(path);
	const out = { path, kind, size: bytes.length, blob: blob_id(bytes), lines: null, squeezed: null, tokens: null, exact: null, renamed: null, text: [], label: [], sentence: [], name: [], numbers: [], pair: [] };
	if (bytes.subarray(0, 8000).includes(0)) return out;
	// A checkout on Windows can have other line ends than git keeps.
	if (bytes.includes(13)) out.blob_lf = blob_id(Buffer.from(bytes.toString("latin1").replace(/\r\n/g, "\n"), "latin1"));
	const text = bytes.toString("utf8").replace(/^\ufeff/, "");
	const squeezed = text.replace(/\s+/g, "");
	if (squeezed.length >= LIMITS.small) {
		out.lines = sha1(text.replace(/\r\n?/g, "\n")).slice(0, 24);
		out.squeezed = sha1(squeezed).slice(0, 24);
	}
	if (whole) return out;
	if (kind === "md" || kind === "txt") {
		for (const s of document_sentences(text)) add_sentence(out, s.line, s.plain);
		return out;
	}
	if (!CODE.has(kind)) return out;
	const tokens = read(text, kind);
	out.tokens = tokens;
	if (COPYABLE.has(kind) || kind === "rs" || kind === "blood") {
		out.exact = runs(tokens, LIMITS.exact.k, false);
		out.renamed = runs(tokens, LIMITS.renamed.k, true, LIMITS.renamed.variety);
	}
	for (const t of tokens.texts) add_text(out, t.line, t.text);
	if (kind === "tsx" || kind === "jsx" || kind === "html" || kind === "htm") {
		for (const m of text.matchAll(SHOWN_TEXT)) add_text(out, 1 + count_lines(text, m.index), m[1]);
	}
	for (const s of comment_sentences(tokens.comments)) add_sentence(out, s.line, s.plain);
	const names = new Set();
	for (let j = 0; j < tokens.type.length; j++) {
		if (tokens.type[j] !== IDENT || names.has(tokens.word[j])) continue;
		names.add(tokens.word[j]);
		const parts = name_parts(tokens.word[j]);
		if (parts.length >= LIMITS.name_parts) out.name.push({ line: tokens.line[j], key: key52(parts.join(" ")), shown: tokens.word[j] });
	}
	number_rows(tokens, out.numbers);
	named_numbers(tokens, out.pair);
	return out;
}

function count_lines(text, until) {
	let n = 0;
	for (let i = text.indexOf("\n"); i >= 0 && i < until; i = text.indexOf("\n", i + 1)) n++;
	return n;
}

const PLACE = /\$\{[^}]*\}|\$[A-Za-z_][\w.]*|\{[\w.]*\}|%[sd]/g;
const WORD = /^[("'\[]*\p{L}(?:[\p{L}'’-]*\p{L})?[)"'\].,!?:;…]*$/u;

/// A text for a person has words with spaces between them: "Mute track", not "node:fs", "content-type"
/// or "transform.scaleX". One word beside a place for a value is one too: "${name} (copy)". One word
/// alone is a label when it is written like one: "Split".
function add_text(out, line, raw) {
	if (raw.length > 400) return;
	const pieces = raw.replace(PLACE, " # ").trim().split(/\s+/);
	const words = pieces.filter((w) => WORD.test(w) && /\p{L}{2}/u.test(w));
	if (words.length >= 2 || (words.length === 1 && /\p{L}{3}/u.test(words[0]) && pieces.includes("#"))) out.text.push({ line, key: key52(plain_sentence(raw)), shown: raw.trim() });
	else if (/^\p{Lu}\p{Ll}+$/u.test(raw.trim())) out.label.push({ line, key: key52(plain_sentence(raw)), shown: raw.trim() });
}

function add_sentence(out, line, plain) {
	if (word_count(plain) >= LIMITS.sentence_words) out.sentence.push({ line, key: key52(plain), shown: plain });
}

function document_sentences(text) {
	const out = [];
	let run = "", start = 1, line = 0;
	const flush = () => {
		for (const part of run.split(/(?<=[.!?])\s+/)) {
			const plain = plain_sentence(part);
			if (plain) out.push({ line: start, plain });
		}
		run = "";
	};
	for (const row of text.split("\n")) {
		line++;
		if (!row.trim() || /^\s*([#|>*-]|\d+\.)\s/.test(row)) { flush(); start = line; }
		if (!run) start = line;
		run += " " + row.trim();
	}
	flush();
	return out;
}

/// Rows of numbers with nothing but commas and brackets between them, four at a time.
function number_rows(tokens, out) {
	let row = [];
	const flush = () => {
		for (let i = 0; i + LIMITS.numbers <= row.length; i++) {
			const part = row.slice(i, i + LIMITS.numbers);
			const values = new Set(part.map((p) => p.word));
			if (values.size < 3 || part.filter((p) => !TRIVIAL_NUMBERS.has(p.word)).length < 3) continue;
			out.push({ line: part[0].line, key: key52(part.map((p) => p.word).join(" ")), shown: part.map((p) => p.word).join(", ") });
		}
		row = [];
	};
	for (let j = 0; j < tokens.type.length; j++) {
		if (tokens.type[j] === NUMBER) row.push({ word: tokens.word[j], line: tokens.line[j] });
		else if (!(tokens.type[j] === PUNCT && BETWEEN_NUMBERS.has(tokens.word[j]))) flush();
	}
	flush();
}

const NAME_LIKE = /^[\p{L}\p{N}_$][\p{L}\p{N}_$.\- ]{2,40}$/u;

/// A number with the name it was given: `paddingY: 42`, `"background.paddingY" … 42.0` and
/// `PADDING_Y = 42` are one pair, "padding y" and 42. A table of settings is many of these.
function named_numbers(tokens, out) {
	const names = [];
	for (let j = 0; j < tokens.type.length; j++) {
		const type = tokens.type[j], word = tokens.word[j];
		if (type === NUMBER) {
			if (TRIVIAL_NUMBERS.has(word)) continue;
			let taken = 0;
			for (let n = names.length - 1; n >= 0 && taken < 2 && names[n].at >= j - 10; n--, taken++) {
				out.push({ line: tokens.line[j], key: key52(`${names[n].name} = ${word}`), shown: `${names[n].name} = ${word}` });
			}
		} else if ((type === IDENT || type === STRING) && NAME_LIKE.test(word)) {
			const parts = name_parts(word.replace(/[.\- ]+/g, "_"));
			if (parts.length >= 2) names.push({ at: j, name: parts.slice(-2).join(" ") });
			if (names.length > 8) names.shift();
		}
	}
}

/// The facts of a whole tree, as keys only: which file had each one.
export class Side {
	constructor(title) {
		/// What the report calls this tree. Not `name`: that is a kind of fact.
		this.title = title;
		this.paths = [];
		/// The git id of every file, by its place in `paths`.
		this.ids = [];
		this.blobs = new Map();
		for (const kind of [...WHOLE, ...KEYED]) this[kind] = new Map();
	}

	/// Adds a file's facts. Of its token runs only the winnowed ones are kept, unless `every`.
	add(f, every = false) {
		const at = this.paths.length;
		this.paths.push(f.path);
		this.ids.push(f.blob);
		if (!this.blobs.has(f.blob)) this.blobs.set(f.blob, at);
		for (const kind of WHOLE) if (f[kind] && !this[kind].has(f[kind])) this[kind].set(f[kind], at);
		for (const kind of ["exact", "renamed"]) {
			const numbers = f[kind];
			if (!numbers) continue;
			const map = this[kind];
			if (every) {
				for (const n of numbers) if (n !== Infinity && !map.has(n)) map.set(n, at);
			} else {
				for (const i of winnow(numbers, LIMITS[kind].w)) if (!map.has(numbers[i])) map.set(numbers[i], at);
			}
		}
		for (const kind of ITEMS) {
			const map = this[kind];
			for (const item of f[kind]) if (!map.has(item.key)) map.set(item.key, at);
		}
	}

	/// What a new file shares with this side: `{ kind, line, to, old, shown, key }`, `old` a path.
	probe(f) {
		const hits = [];
		const old = (at) => this.paths[at];
		const same = this.blobs.get(f.blob) ?? this.blobs.get(f.blob_lf);
		if (same !== undefined) hits.push({ kind: f.size < LIMITS.small ? "small" : "bytes", line: 1, to: 1, old: old(same), shown: `${f.size} bytes` });
		else if (f.lines && this.lines.has(f.lines)) hits.push({ kind: "lines", line: 1, to: 1, old: old(this.lines.get(f.lines)), shown: "equal but for line ends" });
		else if (f.squeezed && this.squeezed.has(f.squeezed)) hits.push({ kind: "squeezed", line: 1, to: 1, old: old(this.squeezed.get(f.squeezed)), shown: "equal but for spaces" });
		for (const kind of ["exact", "renamed"]) {
			const numbers = f[kind];
			if (!numbers) continue;
			const k = LIMITS[kind].k;
			let open = null;
			for (let i = 0; i < numbers.length; i++) {
				const at = this[kind].get(numbers[i]);
				if (at === undefined) continue;
				if (open && i - open.last <= k) {
					open.last = i;
					open.keys.push(numbers[i]);
					open.olds.add(old(at));
				} else {
					open = { first: i, last: i, keys: [numbers[i]], olds: new Set([old(at)]) };
					hits.push({ kind, run: open });
				}
			}
		}
		for (const h of hits) {
			if (!h.run) continue;
			const k = LIMITS[h.kind].k;
			h.line = f.tokens.line[h.run.first];
			h.to = f.tokens.line[h.run.last + k - 1];
			h.old = [...h.run.olds].join(", ");
			h.tokens = h.run.last - h.run.first + k;
			h.key = h.run.keys[0];
			h.keys = h.run.keys;
			h.first = h.run.first;
			h.shown = `${h.tokens} tokens`;
			delete h.run;
		}
		for (const kind of ITEMS) {
			const seen = new Set();
			for (const item of f[kind]) {
				const at = this[kind].get(item.key);
				if (at === undefined || seen.has(item.key)) continue;
				seen.add(item.key);
				hits.push({ kind, line: item.line, to: item.line, old: old(at), shown: item.shown, key: item.key });
			}
		}
		return hits;
	}
}

// The stored form: a line of name, a JSON head, then the keys as bytes. No text of any file is in it.
const MARK = "origin-prints 3\n";

function key_bytes(n, to, at) {
	to.writeUIntBE(Math.floor(n / 4294967296), at, 3);
	to.writeUInt32BE(n >>> 0, at + 3);
}

export function store(side, about) {
	const parts = [];
	const sections = [];
	const blobs = Buffer.alloc(side.paths.length * 20);
	side.ids.forEach((id, at) => Buffer.from(id, "hex").copy(blobs, at * 20));
	parts.push(blobs);
	sections.push({ name: "blobs", bytes: blobs.length });
	for (const kind of [...WHOLE, ...KEYED]) {
		const width = WHOLE.includes(kind) ? 12 : 7;
		const groups = new Map();
		for (const [key, at] of side[kind]) {
			if (!groups.has(at)) groups.set(at, []);
			groups.get(at).push(key);
		}
		const files = [...groups.keys()].sort((a, b) => a - b);
		let size = 4;
		for (const at of files) size += 6 + groups.get(at).length * width;
		const buf = Buffer.alloc(size);
		let pos = buf.writeUInt32BE(files.length, 0);
		for (const at of files) {
			const keys = groups.get(at).sort();
			pos = buf.writeUInt16BE(at, pos);
			pos = buf.writeUInt32BE(keys.length, pos);
			for (const key of keys) {
				if (width === 12) Buffer.from(key, "hex").copy(buf, pos);
				else key_bytes(key, buf, pos);
				pos += width;
			}
		}
		parts.push(buf);
		sections.push({ name: kind, bytes: buf.length, width, count: side[kind].size });
	}
	const head = Buffer.from(JSON.stringify({ ...about, limits: LIMITS, paths: side.paths, sections }), "utf8");
	const length = Buffer.alloc(4);
	length.writeUInt32BE(head.length, 0);
	return Buffer.concat([Buffer.from(MARK, "latin1"), length, head, ...parts]);
}

export function load(bytes, name) {
	if (bytes.toString("latin1", 0, MARK.length) !== MARK) throw new Error("not a stored fingerprint file of this version");
	let pos = MARK.length;
	const head_length = bytes.readUInt32BE(pos);
	pos += 4;
	const head = JSON.parse(bytes.toString("utf8", pos, pos + head_length));
	pos += head_length;
	const side = new Side(name);
	side.paths = head.paths;
	for (const section of head.sections) {
		const end = pos + section.bytes;
		if (section.name === "blobs") {
			for (let at = 0; pos < end; at++, pos += 20) {
				const id = bytes.toString("hex", pos, pos + 20);
				side.ids.push(id);
				if (!side.blobs.has(id)) side.blobs.set(id, at);
			}
			continue;
		}
		const map = side[section.name];
		let files = bytes.readUInt32BE(pos);
		pos += 4;
		for (; files > 0; files--) {
			const at = bytes.readUInt16BE(pos);
			let keys = bytes.readUInt32BE(pos + 2);
			pos += 6;
			for (; keys > 0; keys--, pos += section.width) {
				map.set(section.width === 12 ? bytes.toString("hex", pos, pos + 12) : bytes.readUIntBE(pos, 3) * 4294967296 + bytes.readUInt32BE(pos + 3), at);
			}
		}
		if (pos !== end) throw new Error(`the stored fingerprint file is damaged at ${section.name}`);
	}
	return { side, head };
}
