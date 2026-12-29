// What a font file says of itself, for a page without a server: the family it calls itself, how bold it is and whether
// it leans. The server has a reader of its own that also knows the tables of .woff2 (server/font-file.js); the test
// holds the two together. The layouts are those of the OpenType specification and of WOFF 1.0.

const ENDING = /\.(ttf|otf|woff2?)$/i;
export const isFont = (file) => ENDING.test(file.name);
/** So large a font can be: the largest ones, for Chinese, have about 20 MB. */
const LARGEST = 64 << 20;
/** No table that is read here is larger, and no more names are looked at. */
const LARGEST_TABLE = 1 << 20;
const MOST_NAMES = 4096;
const LONGEST = 100;

const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const tagAt = (view, at) => String.fromCharCode(...[0, 1, 2, 3].map((more) => view.getUint8(at + more)));

/** Unpacks a table, and no more of it than one may have. */
async function inflated(bytes) {
	const parts = [];
	let size = 0;
	for await (const part of new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"))) {
		parts.push(part);
		size += part.length;
		if (size > LARGEST_TABLE) throw Error("it is damaged");
	}
	return new Uint8Array(await new Blob(parts).arrayBuffer());
}

/** Answers `table(tag)`: a view of its bytes, or null. */
function tablesOf(bytes) {
	const view = viewOf(bytes);
	const isPacked = tagAt(view, 0) === "wOFF";
	if (!isPacked && !["OTTO", "true", "\0\x01\0\0"].includes(tagAt(view, 0))) throw Error("it is no font");
	const [count, first, size] = isPacked ? [view.getUint16(12), 44, 20] : [view.getUint16(4), 12, 16];
	const rows = new Map();
	for (let i = 0; i < count; i++) {
		const row = first + i * size;
		const [from, length, whole] = isPacked ? [4, 8, 12].map((more) => view.getUint32(row + more)) : [view.getUint32(row + 8), view.getUint32(row + 12), 0];
		rows.set(tagAt(view, row), { from, length, isSmall: length < whole });
	}
	return async (tag) => {
		const { from, length, isSmall } = rows.get(tag) ?? {};
		if (from === undefined) return null;
		if (from + length > bytes.length || length > LARGEST_TABLE) throw Error("it is damaged");
		const own = bytes.subarray(from, from + length);
		return viewOf(isSmall ? await inflated(own) : own);
	};
}

/** The names by their numbers: 1 family, 2 face, 16 the family of all its faces. The English one of Windows counts first. */
function namesIn(table) {
	const found = new Map();
	const letters = table.getUint16(4);
	for (let i = 0; i < Math.min(table.getUint16(2), MOST_NAMES); i++) {
		const [platform, , language, id, length, from] = [0, 2, 4, 6, 8, 10].map((more) => table.getUint16(6 + i * 12 + more));
		const rank = platform === 1 ? 1 : platform !== 3 ? 0 : language === 0x409 ? 3 : 2;
		if (![1, 2, 16].includes(id) || rank <= (found.get(id)?.rank ?? 0)) continue;
		const own = new Uint8Array(table.buffer, table.byteOffset + letters + from, Math.min(length, LONGEST * 2));
		const text = [...new TextDecoder(platform === 3 ? "utf-16be" : "latin1").decode(own).replace(/[\s\p{Cc}]+/gu, " ").trim()].slice(0, LONGEST).join("").trim();
		if (text) found.set(id, { text, rank });
	}
	return (id) => found.get(id)?.text ?? "";
}

/** From where to where a font that has all between can be bold, or null. */
function weightsIn(table) {
	if (!table) return null;
	const [from, count, size] = [4, 8, 10].map((at) => table.getUint16(at));
	for (let row = from; row < from + count * size; row += size) {
		if (tagAt(table, row) !== "wght") continue;
		const [least, most] = [4, 12].map((more) => Math.min(1000, Math.max(1, Math.round(table.getInt32(row + more) / 65536))));
		return least < most ? [least, most] : null;
	}
	return null;
}

/** `{ family, weight, italic }` of the bytes of a .ttf, .otf or .woff. Fails with a few words when it can't be read. */
export async function namesOfFont(bytes) {
	try {
		const table = tablesOf(bytes);
		const names = await table("name");
		if (!names) throw Error("it has no names");
		const name = namesIn(names);
		const about = await table("OS/2");
		// A narrow or wide face has a family of its own: the browser would take it for the ordinary one.
		const isUsual = !about || about.getUint16(6) === 5;
		const family = (isUsual && name(16)) || name(1) || name(16);
		if (!family) throw Error("it doesn't say what it is called");
		const said = about ? about.getUint16(4) : 400;
		const weight = weightsIn(await table("fvar")) ?? Math.min(900, Math.max(100, said < 10 ? said * 100 : said));
		return { family, weight, italic: about ? (about.getUint16(62) & 1) === 1 : /italic|oblique/i.test(name(2)) };
	} catch (error) {
		// A number behind the end of the file, or packed bytes that can't be opened.
		throw error instanceof RangeError || error instanceof TypeError ? Error("it is damaged", { cause: error }) : error;
	}
}

/**
 * The same of a file of the person, once the browser has read its letters. A .woff2 is packed in a way a page can't
 * open: it is called as its file is, and nothing is said of how bold it is.
 */
export async function fontIn(file) {
	if (file.size > LARGEST) throw Error(`it is larger than ${LARGEST >> 20} MB`);
	const bytes = new Uint8Array(await file.arrayBuffer());
	const isPackedTwice = tagAt(viewOf(bytes), 0) === "wOF2";
	const about = isPackedTwice ? { family: file.name.replace(ENDING, "").replace(/["'\\\s\p{Cc}]+/gu, " ").trim().slice(0, LONGEST) || "Font", weight: 400, italic: false } : await namesOfFont(bytes);
	await new FontFace("a look", bytes).load().catch(() => {
		throw Error("the browser can’t read it");
	});
	return about;
}
