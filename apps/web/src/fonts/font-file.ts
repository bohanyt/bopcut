/** The font file formats a browser loads with FontFace. */
export type FontFileFormat = "ttf" | "otf" | "woff" | "woff2";

export const FONT_FILE_FORMATS: readonly FontFileFormat[] = ["ttf", "otf", "woff", "woff2"];

export const FONT_CONTENT_TYPES: Record<FontFileFormat, string> = {
	ttf: "font/ttf",
	otf: "font/otf",
	woff: "font/woff",
	woff2: "font/woff2",
};

/** What a font file says about itself: the family it belongs to, and this face's weight and slant. */
export interface FontFileInfo {
	format: FontFileFormat;
	/** Null when the file does not name its family (or its names are compressed, as in WOFF2). */
	family: string | null;
	weight: number;
	italic: boolean;
}

/** Reads `length` bytes at `offset` (fewer at the end of the file). */
export type ReadAt = (offset: number, length: number) => Promise<Uint8Array>;
/** Inflates a zlib stream (WOFF tables). */
export type Inflate = (data: Uint8Array) => Uint8Array | Promise<Uint8Array>;

/** The format from the file's first bytes, or null for anything else (a font collection too). */
export function fontFileFormat(head: Uint8Array): FontFileFormat | null {
	if (head.length < 4) return null;
	const tag = String.fromCharCode(head[0], head[1], head[2], head[3]);
	if (tag === "\0\x01\0\0" || tag === "true") return "ttf";
	if (tag === "OTTO") return "otf";
	if (tag === "wOFF") return "woff";
	if (tag === "wOF2") return "woff2";
	return null;
}

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const tagAt = (bytes: Uint8Array, offset: number) =>
	String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);

/** The longest table this reads (a name table is a few kilobytes; this bounds a broken file). */
const MAX_TABLE_BYTES = 4 * 1024 * 1024;
const WANTED = ["name", "OS/2"];

async function exactly(read: ReadAt, offset: number, length: number): Promise<Uint8Array | null> {
	if (length > MAX_TABLE_BYTES) return null;
	const bytes = await read(offset, length);
	return bytes.length === length ? bytes : null;
}

/** The name and OS/2 tables of a TrueType or OpenType file. */
async function sfntTables(read: ReadAt): Promise<Map<string, Uint8Array>> {
	const tables = new Map<string, Uint8Array>();
	const header = await exactly(read, 0, 12);
	if (!header) return tables;
	const count = view(header).getUint16(4);
	const directory = await exactly(read, 12, count * 16);
	if (!directory) return tables;
	for (let i = 0; i < count; i++) {
		const tag = tagAt(directory, i * 16);
		if (!WANTED.includes(tag)) continue;
		const offset = view(directory).getUint32(i * 16 + 8);
		const length = view(directory).getUint32(i * 16 + 12);
		const table = await exactly(read, offset, length);
		if (table) tables.set(tag, table);
	}
	return tables;
}

/** The name and OS/2 tables of a WOFF file, inflated. */
async function woffTables(read: ReadAt, inflate: Inflate): Promise<Map<string, Uint8Array>> {
	const tables = new Map<string, Uint8Array>();
	const header = await exactly(read, 0, 44);
	if (!header) return tables;
	const count = view(header).getUint16(12);
	const directory = await exactly(read, 44, count * 20);
	if (!directory) return tables;
	for (let i = 0; i < count; i++) {
		const tag = tagAt(directory, i * 20);
		if (!WANTED.includes(tag)) continue;
		const entry = view(directory);
		const offset = entry.getUint32(i * 20 + 4);
		const compressed = entry.getUint32(i * 20 + 8);
		const original = entry.getUint32(i * 20 + 12);
		if (original > MAX_TABLE_BYTES) continue;
		const data = await exactly(read, offset, compressed);
		if (!data) continue;
		const table = compressed < original ? await inflate(data) : data;
		if (table.length === original) tables.set(tag, table);
	}
	return tables;
}

function utf16(bytes: Uint8Array): string {
	let text = "";
	for (let i = 0; i + 1 < bytes.length; i += 2) text += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
	return text;
}

/**
 * The family from the name table: the typographic family (ID 16) when there is one, so the faces of a
 * family share it, else the family (ID 1). Windows English names come first. `legacy` prefers ID 1: a
 * narrow or wide face (Arial Narrow) shares its typographic family with the normal width, which text
 * could not pick apart, so it keeps its own name.
 */
export function familyFromNameTable(table: Uint8Array, { legacy = false }: { legacy?: boolean } = {}): string | null {
	if (table.length < 6) return null;
	const data = view(table);
	const count = data.getUint16(2);
	const strings = data.getUint16(4);
	let best: { score: number; text: string } | null = null;
	for (let i = 0; i < count; i++) {
		const at = 6 + i * 12;
		if (at + 12 > table.length) break;
		const platform = data.getUint16(at);
		const language = data.getUint16(at + 4);
		const id = data.getUint16(at + 6);
		const length = data.getUint16(at + 8);
		const offset = strings + data.getUint16(at + 10);
		if ((id !== 16 && id !== 1) || offset + length > table.length) continue;
		const bytes = table.subarray(offset, offset + length);
		const text = platform === 1 ? String.fromCharCode(...bytes) : platform === 0 || platform === 3 ? utf16(bytes) : "";
		const clean = cleanFamily(text);
		if (!clean) continue;
		const score =
			(id === (legacy ? 1 : 16) ? 10 : 0) + (platform === 3 ? (language === 0x409 ? 3 : 2) : platform === 0 ? 2 : 1);
		if (!best || score > best.score) best = { score, text: clean };
	}
	return best?.text ?? null;
}

/** A family name fit for CSS and the font list: no control characters, at most 100 characters. */
export function cleanFamily(text: string): string {
	return text.replace(/[\u0000-\u001f\u007f"\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 100);
}

/** The family a file's name suggests, for a file that does not name its own. */
export function familyFromFileName(file: string): string {
	const stem = file.replace(/\.[^.]+$/, "").replace(/[_]+/g, " ");
	return cleanFamily(stem) || "Font";
}

/** Reads what a font file says about itself; null when it is not a font file this reads. */
export async function readFontFileInfo(read: ReadAt, inflate: Inflate): Promise<FontFileInfo | null> {
	const format = fontFileFormat(await read(0, 4));
	if (!format) return null;
	const info: FontFileInfo = { format, family: null, weight: 400, italic: false };
	if (format === "woff2") return info;
	try {
		const tables = format === "woff" ? await woffTables(read, inflate) : await sfntTables(read);
		const os2 = tables.get("OS/2");
		let width = 5;
		if (os2 && os2.length >= 64) {
			const weight = view(os2).getUint16(4);
			if (weight >= 1 && weight <= 1000) info.weight = weight;
			width = view(os2).getUint16(6);
			info.italic = (view(os2).getUint16(62) & 0b10_0000_0001) !== 0;
		}
		const name = tables.get("name");
		if (name) info.family = familyFromNameTable(name, { legacy: width !== 5 });
	} catch {
		// A broken table: the file still loads in a browser or it does not; it keeps the defaults here.
	}
	return info;
}

/**
 * A safe file name for an uploaded font: letters, digits, spaces, dots, dashes and underscores from its
 * own name, and the extension of what it is.
 */
export function fontFileName(name: string, format: FontFileFormat): string {
	const base = name.split(/[\\/]/).pop() ?? "";
	const stem = base
		.replace(/\.[^.]*$/, "")
		.replace(/[^\p{L}\p{N} ._-]+/gu, "-")
		.replace(/^[.\s-]+|[.\s]+$/g, "")
		.slice(0, 80);
	return `${stem || "font"}.${format}`;
}

/** The format of a listed font file by its extension, or null for a file that is not one. */
export function fontFileFormatOfName(file: string): FontFileFormat | null {
	const extension = /\.([a-z0-9]+)$/i.exec(file)?.[1]?.toLowerCase();
	return FONT_FILE_FORMATS.includes(extension as FontFileFormat) ? (extension as FontFileFormat) : null;
}
