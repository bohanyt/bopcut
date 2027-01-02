// The editor's Anton under another name, for the checks of fonts that come from elsewhere.
import fs from "node:fs";
import { brotliCompressSync, brotliDecompressSync } from "node:zlib";

export const ANTON = new URL("../../web/fonts/anton-400-latin.woff2", import.meta.url);

/** The editor's Anton as a font of another name with as many letters, as somebody else's file would come (.woff2). */
export function antonAs(name) {
	const font = fs.readFileSync(ANTON);
	const size = font.readUInt32BE(20);
	// The tables are packed as one piece, after a list whose length nobody says.
	let [at, tables] = [47, Buffer.alloc(0)];
	while (tables.length <= size) {
		at += 1;
		try {
			tables = brotliDecompressSync(font.subarray(at, at + size));
		} catch {
			// It begins later.
		}
	}
	for (const written of [(text) => Buffer.from(text, "latin1"), (text) => Buffer.from(text, "utf16le").swap16()]) for (let i = 0; (i = tables.indexOf(written("Anton"), i)) >= 0; ) written(name).copy(tables, i);
	const packed = brotliCompressSync(tables);
	const rest = Buffer.alloc(-(at + packed.length) & 3);
	const out = Buffer.concat([font.subarray(0, at), packed, rest]);
	out.writeUInt32BE(out.length, 8);
	out.writeUInt32BE(packed.length, 20);
	return out;
}
