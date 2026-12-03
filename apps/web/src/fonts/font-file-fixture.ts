import { deflateSync } from "node:zlib";

/** Test fonts: just the tables this reads (name and OS/2), in a TrueType file or a WOFF file. */

function u16(value: number) {
	return [(value >> 8) & 0xff, value & 0xff];
}
function u32(value: number) {
	return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));
const utf16 = (text: string) => [...text].flatMap((c) => u16(c.charCodeAt(0)));

export function nameTable(records: { platform: number; language?: number; id: number; text: string }[]): Uint8Array<ArrayBuffer> {
	const strings: number[] = [];
	const entries: number[] = [];
	for (const { platform, language = platform === 3 ? 0x409 : 0, id, text } of records) {
		const bytes = platform === 1 ? ascii(text) : utf16(text);
		entries.push(...u16(platform), ...u16(platform === 3 ? 1 : 0), ...u16(language), ...u16(id), ...u16(bytes.length), ...u16(strings.length));
		strings.push(...bytes);
	}
	return new Uint8Array([...u16(0), ...u16(records.length), ...u16(6 + entries.length), ...entries, ...strings]);
}

export function os2Table({ weight, italic, width = 5 }: { weight: number; italic: boolean; width?: number }): Uint8Array<ArrayBuffer> {
	const table = new Uint8Array(96);
	table.set(u16(weight), 4);
	table.set(u16(width), 6);
	table.set(u16(italic ? 1 : 0x40), 62);
	return table;
}

export function sfnt(tables: Record<string, Uint8Array>, tag = "\0\x01\0\0"): Uint8Array<ArrayBuffer> {
	const names = Object.keys(tables).sort();
	const header = [...ascii(tag), ...u16(names.length), ...u16(0), ...u16(0), ...u16(0)];
	let offset = 12 + names.length * 16;
	const directory: number[] = [];
	const body: number[] = [];
	for (const name of names) {
		const data = [...tables[name]];
		while (data.length % 4) data.push(0);
		directory.push(...ascii(name.padEnd(4, " ")), ...u32(0), ...u32(offset), ...u32(tables[name].length));
		body.push(...data);
		offset += data.length;
	}
	return new Uint8Array([...header, ...directory, ...body]);
}

export function woff(tables: Record<string, Uint8Array>): Uint8Array<ArrayBuffer> {
	const names = Object.keys(tables).sort();
	let offset = 44 + names.length * 20;
	const directory: number[] = [];
	const body: number[] = [];
	for (const name of names) {
		const original = tables[name];
		const packed = deflateSync(original);
		const data = [...(packed.length < original.length ? packed : original)];
		directory.push(...ascii(name.padEnd(4, " ")), ...u32(offset), ...u32(data.length), ...u32(original.length), ...u32(0));
		while (data.length % 4) data.push(0);
		body.push(...data);
		offset += data.length;
	}
	const header = [...ascii("wOFF"), ...u32(0x00010000), ...u32(offset), ...u16(names.length), ...u16(0), ...new Array(28).fill(0)];
	return new Uint8Array([...header, ...directory, ...body]);
}

/** A bold italic face of "Garis", whose legacy family name is "Garis Bold". */
export function garisBoldItalic() {
	const tables = {
		name: nameTable([
			{ platform: 1, id: 1, text: "Mac Garis" },
			{ platform: 3, id: 1, text: "Garis Bold" },
			{ platform: 3, id: 16, text: "Garis" },
		]),
		"OS/2": os2Table({ weight: 700, italic: true }),
	};
	return { ttf: sfnt(tables), woff: woff(tables) };
}
