// What a font file says of itself: .ttf, .otf, .woff and .woff2. The family it calls itself, how bold it is and
// whether it leans. Nothing here draws; whether the letters themselves are sound is for the browser to say.
//
// The layouts are those of the OpenType specification and of the W3C recommendations for WOFF 1.0 and 2.0.
import { brotliDecompressSync, inflateSync } from "node:zlib";
import { line } from "./names.js";

/** So large a font can be, packed and unpacked. The largest ones, for Chinese, are about 20 MB. */
export const LARGEST_FONT = 64 << 20;
/** The tables that are read here are small: none is unpacked further than this. */
const LARGEST_TABLE = 1 << 20;
/** So many names are looked at. A font for all languages has some hundreds, and a family some letters. */
const MOST_NAMES = 4096;
const LONGEST_NAME = 400;
/** The tables WOFF 2.0 has a number for, in that order. */
const KNOWN = "cmap head hhea hmtx maxp name OS/2 post cvt_ fpgm glyf loca prep CFF_ VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG_ sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill"
	.split(" ")
	.map((tag) => tag.replace("_", " "));

const tagAt = (bytes, at) => bytes.toString("latin1", at, at + 4);
/** A part of the file. One that reaches out of it is a damaged file, not a short table. */
function part(bytes, from, length) {
	if (from + length > bytes.length) throw Error("a table reaches out of the file");
	return bytes.subarray(from, from + length);
}

/**
 * The tables of a font by their names: `table("name")` answers its bytes, or null; with `false` after it they may still
 * be packed, for who only asks whether it is there. `told(size)` hears how much is unpacked at once, before it is.
 */
export function tablesOf(bytes, told = () => {}) {
	const kind = tagAt(bytes, 0);
	if (kind === "wOFF") return packed(bytes);
	if (kind === "wOF2") return packedTwice(bytes, told);
	if (kind !== "OTTO" && kind !== "true" && bytes.readUInt32BE(0) !== 0x00010000) throw Error(kind === "ttcf" ? "it holds several fonts" : "it is no font");
	const at = new Map();
	for (let i = 0; i < bytes.readUInt16BE(4); i++) {
		const row = 12 + i * 16;
		at.set(tagAt(bytes, row), [bytes.readUInt32BE(row + 8), bytes.readUInt32BE(row + 12)]);
	}
	return (tag) => (at.has(tag) ? part(bytes, ...at.get(tag)) : null);
}

function packed(bytes) {
	const at = new Map();
	for (let i = 0; i < bytes.readUInt16BE(12); i++) {
		const row = 44 + i * 20;
		at.set(tagAt(bytes, row), [4, 8, 12].map((more) => bytes.readUInt32BE(row + more)));
	}
	return (tag, isOpened = true) => {
		if (!at.has(tag)) return null;
		const [from, length, whole] = at.get(tag);
		const own = part(bytes, from, length);
		return isOpened && length < whole ? inflateSync(own, { maxOutputLength: Math.min(whole, LARGEST_TABLE) }) : own;
	};
}

function packedTwice(bytes, told) {
	if (tagAt(bytes, 4) === "ttcf") throw Error("it holds several fonts");
	let next = 48;
	/** A number in as many bytes as it needs, seven bits in each. */
	const number = () => {
		let value = 0;
		for (let i = 0; i < 5; i++) {
			const one = bytes.readUInt8(next++);
			value = value * 128 + (one & 127);
			if (one < 128) return value;
		}
		throw Error("a length has no end");
	};
	const at = new Map();
	let from = 0;
	for (let i = 0; i < bytes.readUInt16BE(12); i++) {
		const flags = bytes.readUInt8(next++);
		let tag = KNOWN[flags & 63];
		if (!tag) {
			tag = tagAt(bytes, next);
			next += 4;
		}
		const whole = number();
		const way = flags >> 6;
		// The outlines are written another way unless this says 3, all other tables only when it is not 0.
		const isChanged = tag === "glyf" || tag === "loca" ? way !== 3 : way !== 0;
		const length = isChanged ? number() : whole;
		at.set(tag, [from, length, isChanged]);
		from += length;
	}
	if (from > LARGEST_FONT) throw Error(`it is larger than ${LARGEST_FONT >> 20} MB`);
	const own = part(bytes, next, bytes.readUInt32BE(20));
	told(from);
	// One that holds more than its tables is damaged.
	const all = brotliDecompressSync(own, { maxOutputLength: from });
	return (tag) => {
		const [start, length, isChanged] = at.get(tag) ?? [];
		if (start === undefined) return null;
		if (isChanged) throw Error(`the table ${tag} is not read here`);
		return part(all, start, length);
	};
}

/** The names that are read, by their numbers: 1 family, 2 face, 16 the family of all its faces. */
const READ = new Set([1, 2, 16]);
function namesOf(table) {
	const names = new Map();
	const letters = table.readUInt16BE(4);
	for (let i = 0; i < Math.min(table.readUInt16BE(2), MOST_NAMES); i++) {
		const row = 6 + i * 12;
		const [platform, , language, id, length, from] = [0, 2, 4, 6, 8, 10].map((more) => table.readUInt16BE(row + more));
		if (!READ.has(id) || (platform !== 3 && platform !== 1)) continue;
		// The English one counts, then any of Windows, then the one of a Mac.
		const rank = platform === 1 ? 1 : language === 0x409 ? 3 : 2;
		if (rank <= (names.get(id)?.rank ?? 0)) continue;
		const own = part(table, letters + from, length).subarray(0, Math.min(length & (platform === 3 ? ~1 : ~0), LONGEST_NAME));
		const text = line((platform === 3 ? Buffer.from(own).swap16().toString("utf16le") : own.toString("latin1")).replaceAll("\0", ""), 100);
		if (text) names.set(id, { text, rank });
	}
	return (id) => names.get(id)?.text ?? "";
}

/**
 * `{ family, weight, italic }` of the bytes of a font. `weight` is 100 to 900, or `[from, to]` for a font that has
 * all between. Throws an Error with a few words when it can't be read. `told` as for `tablesOf`.
 */
export function fontOf(bytes, told) {
	if (bytes.length > LARGEST_FONT) throw Error(`it is larger than ${LARGEST_FONT >> 20} MB`);
	let table;
	try {
		table = tablesOf(bytes, told);
		const names = table("name");
		if (!names || !table("cmap", false)) throw Error("it has no names or no letters");
		const name = namesOf(names);
		const about = table("OS/2");
		// A narrow or wide face has a family of its own: the browser would take it for the ordinary one.
		const isUsual = !about || about.readUInt16BE(6) === 5;
		const family = (isUsual && name(16)) || name(1) || name(16);
		if (!family) throw Error("it doesn't say what it is called");
		const said = about ? about.readUInt16BE(4) : 400;
		let weight = Math.min(900, Math.max(100, said < 10 ? said * 100 : said));
		const range = weightsOf(table("fvar"));
		if (range) weight = range;
		return { family, weight, italic: about ? (about.readUInt16BE(62) & 1) === 1 : /italic|oblique/i.test(name(2)) };
	} catch (error) {
		// A number asked for behind the end, or packed bytes that can't be opened.
		if (typeof error.code === "string") throw Error("it is damaged", { cause: error });
		throw error;
	}
}

/** What a browser sets by itself in a variable font besides its weight: the size that the letters are drawn for, and how wide and leaning they are. */
const BY_ITSELF = ["opsz", "wdth", "slnt", "ital"];
const sumOf = (bytes) => {
	const whole = Buffer.concat([bytes, Buffer.alloc(-bytes.length & 3)]);
	let sum = 0;
	for (let at = 0; at < whole.length; at += 4) sum = (sum + whole.readUInt32BE(at)) >>> 0;
	return sum;
};

/**
 * The same variable font with nothing but its weight for a browser to set: the other axes stay where the font has them,
 * as in the files that the service gives to a page that asks for weights alone. Else large letters come out narrower, and
 * lines break elsewhere. A canvas can't be told so, hence these axes get names that no browser knows (.ttf and .otf).
 */
export function onlyWeight(given) {
	if (given.readUInt32BE(0) !== 0x00010000 && tagAt(given, 0) !== "OTTO") return given;
	const bytes = Buffer.from(given);
	const rows = Array.from({ length: bytes.readUInt16BE(4) }, (_, i) => 12 + i * 16);
	const row = rows.find((at) => tagAt(bytes, at) === "fvar");
	if (row === undefined) return given;
	const table = part(bytes, bytes.readUInt32BE(row + 8), bytes.readUInt32BE(row + 12));
	const before = sumOf(table);
	const [from, count, size] = [4, 8, 10].map((at) => table.readUInt16BE(at));
	for (let i = 0; i < count; i++) {
		const tag = tagAt(table, from + i * size);
		if (BY_ITSELF.includes(tag)) table.write(tag.toUpperCase(), from + i * size, "latin1");
	}
	// The sum of the table stands in the list of the tables, and that of the whole file in "head": both changed by as much.
	const more = sumOf(table) - before;
	bytes.writeUInt32BE((bytes.readUInt32BE(row + 4) + more) >>> 0, row + 4);
	const head = rows.find((at) => tagAt(bytes, at) === "head");
	if (head !== undefined) {
		const at = bytes.readUInt32BE(head + 8) + 8;
		bytes.writeUInt32BE((bytes.readUInt32BE(at) - 2 * more) >>> 0, at);
	}
	return bytes;
}

/** From where to where a variable font can be bold, or null. */
function weightsOf(table) {
	if (!table) return null;
	const [from, count, size] = [table.readUInt16BE(4), table.readUInt16BE(8), table.readUInt16BE(10)];
	for (let i = 0; i < count; i++) {
		const row = from + i * size;
		if (tagAt(table, row) !== "wght") continue;
		const [least, most] = [4, 12].map((more) => Math.min(1000, Math.max(1, Math.round(table.readInt32BE(row + more) / 65536))));
		return least < most ? [least, most] : null;
	}
	return null;
}
