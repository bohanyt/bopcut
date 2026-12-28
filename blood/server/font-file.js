// What a font file says of itself: .ttf, .otf, .woff and .woff2. The family it calls itself, how bold it is and
// whether it leans. Nothing here draws; whether the letters themselves are sound is for the browser to say.
//
// The layouts are those of the OpenType specification and of the W3C recommendations for WOFF 1.0 and 2.0.
import { brotliDecompressSync, inflateSync } from "node:zlib";

/** So large a font can be, packed and unpacked. The largest ones, for Chinese, are about 20 MB. */
export const LARGEST_FONT = 64 << 20;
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

/** The tables of a font by their names: `table("name")` answers its bytes, or null. */
export function tablesOf(bytes) {
	const kind = tagAt(bytes, 0);
	if (kind === "wOFF") return packed(bytes);
	if (kind === "wOF2") return packedTwice(bytes);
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
	return (tag) => {
		if (!at.has(tag)) return null;
		const [from, length, whole] = at.get(tag);
		const own = part(bytes, from, length);
		return length < whole ? inflateSync(own, { maxOutputLength: Math.min(whole, LARGEST_FONT) }) : own;
	};
}

function packedTwice(bytes) {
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
	const all = brotliDecompressSync(part(bytes, next, bytes.readUInt32BE(20)), { maxOutputLength: LARGEST_FONT });
	return (tag) => {
		const [start, length, isChanged] = at.get(tag) ?? [];
		if (start === undefined) return null;
		if (isChanged) throw Error(`the table ${tag} is not read here`);
		return part(all, start, length);
	};
}

/** The names a font has, by their numbers: 1 family, 2 face, 16 the family of all its faces, 17 the face in that. */
function namesOf(table) {
	const names = new Map();
	const letters = table.readUInt16BE(4);
	for (let i = 0; i < table.readUInt16BE(2); i++) {
		const row = 6 + i * 12;
		const [platform, , language, id, length, from] = [0, 2, 4, 6, 8, 10].map((more) => table.readUInt16BE(row + more));
		if (platform !== 3 && platform !== 1) continue;
		const own = part(table, letters + from, length);
		const text = (platform === 3 ? Buffer.from(own.subarray(0, length & ~1)).swap16().toString("utf16le") : own.toString("latin1")).replaceAll("\0", "").trim();
		// The English one counts, then any of Windows, then the one of a Mac.
		const rank = platform === 1 ? 1 : language === 0x409 ? 3 : 2;
		if (text && rank > (names.get(id)?.rank ?? 0)) names.set(id, { text, rank });
	}
	return (id) => names.get(id)?.text ?? "";
}

/**
 * `{ family, weight, italic }` of the bytes of a font. `weight` is 100 to 900, or `[from, to]` for a font that has
 * all between. Throws an Error with a few words when it can't be read.
 */
export function fontOf(bytes) {
	if (bytes.length > LARGEST_FONT) throw Error(`it is larger than ${LARGEST_FONT >> 20} MB`);
	let table;
	try {
		table = tablesOf(bytes);
		const names = table("name");
		if (!names || !table("cmap")) throw Error("it has no names or no letters");
		const name = namesOf(names);
		const about = table("OS/2");
		// A narrow or wide face has a family of its own: the browser would take it for the ordinary one.
		const isUsual = !about || about.readUInt16BE(6) === 5;
		const family = ((isUsual && name(16)) || name(1) || name(16)).slice(0, 100);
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
