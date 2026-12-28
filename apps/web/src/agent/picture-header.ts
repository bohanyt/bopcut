// What a picture file says of itself before it is opened. The canvas crashes the whole server on a file that has a
// size but ends (a download that stopped) or is damaged before its first pixels, so such a file must not reach it.

export type PictureSize = { width: number; height: number };

const holds = (size: PictureSize): PictureSize | null => (size.width > 0 && size.height > 0 ? size : null);

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1; return n >>> 0; });
const crc = (bytes: Uint8Array) => { let sum = 0xffffffff; for (const byte of bytes) sum = CRC[(sum ^ byte) & 255] ^ (sum >>> 8); return ~sum >>> 0; };

function pngSize(file: Buffer): PictureSize | null {
	if (file.length < 33 || file.toString("latin1", 12, 16) !== "IHDR") return null;
	for (let at = 8; at + 12 <= file.length; ) {
		const length = file.readUInt32BE(at), end = at + 8 + length, kind = file.toString("latin1", at + 4, at + 8);
		if (kind !== "IDAT") {
			if (end + 4 > file.length || crc(file.subarray(at + 4, end)) !== file.readUInt32BE(end)) return null;
			at = end + 4;
		} else return holds({ width: file.readUInt32BE(16), height: file.readUInt32BE(20) });
	}
	return null;
}

function jpegSize(file: Buffer): PictureSize | null {
	let size: PictureSize | null = null;
	for (let at = 2; at + 4 <= file.length && file[at] === 0xff;) {
		const marker = file[at + 1];
		// Any number of FF may stand before a marker.
		if (marker === 0xff) { at++; continue; }
		const length = file.readUInt16BE(at + 2);
		if (at + 2 + length > file.length) return null;
		if (marker === 0xda) return size;
		if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && length >= 8) size = holds({ width: file.readUInt16BE(at + 7), height: file.readUInt16BE(at + 5) });
		at += 2 + length;
	}
	return null;
}

function webpSize(file: Buffer): PictureSize | null {
	if (file.length < 30 || file.readUInt32LE(4) + 8 > file.length) return null;
	let whole: PictureSize | null = null;
	for (let at = 12, length = 0; at + 8 <= file.length; at += 8 + length + (length % 2)) {
		const kind = file.toString("latin1", at, at + 4), body = at + 8;
		length = file.readUInt32LE(at + 4);
		if (body + length > file.length) return null;
		if (kind === "VP8X" && length >= 10) whole = holds({ width: file.readUIntLE(body + 4, 3) + 1, height: file.readUIntLE(body + 7, 3) + 1 });
		// The first picture of a moving one has its own parts after 16 bytes.
		if (kind === "ANMF") return length >= 24 ? whole : null;
		if (kind === "VP8 ") return length >= 10 && !(file[body] & 1) && file.readUIntLE(body + 3, 3) === 0x2a019d ? whole ?? holds({ width: file.readUInt16LE(body + 6) & 0x3fff, height: file.readUInt16LE(body + 8) & 0x3fff }) : null;
		if (kind === "VP8L") {
			if (length < 5 || file[body] !== 0x2f) return null;
			const sides = file.readUInt32LE(body + 1);
			return whole ?? { width: (sides & 0x3fff) + 1, height: ((sides >>> 14) & 0x3fff) + 1 };
		}
	}
	return null;
}

function gifSize(file: Buffer): PictureSize | null {
	if (file.length < 13 || !/^GIF8[79]a$/.test(file.toString("latin1", 0, 6))) return null;
	let at = 13 + (file[10] & 0x80 ? 3 << ((file[10] & 7) + 1) : 0);
	// Before the first picture come its delay, comments and such, in blocks of up to 255 bytes.
	while (file[at] === 0x21) {
		at += 2;
		while (file[at]) at += file[at] + 1;
		at++;
	}
	return file[at] === 0x2c && at + 11 < file.length ? holds({ width: file.readUInt16LE(6), height: file.readUInt16LE(8) }) : null;
}

function bmpSize(file: Buffer): PictureSize | null {
	if (file.length < 26) return null;
	return holds(file.readUInt32LE(14) === 12 ? { width: file.readUInt16LE(18), height: file.readUInt16LE(20) } : { width: Math.abs(file.readInt32LE(18)), height: Math.abs(file.readInt32LE(22)) });
}

/** Each part of an AVIF has its size, and a picture made of tiles its own: the largest is the whole. */
function avifSize(file: Buffer): PictureSize | null {
	let largest: PictureSize | null = null;
	for (let at = file.indexOf("ispe", 0, "latin1"); at >= 0 && at + 16 <= file.length; at = file.indexOf("ispe", at + 4, "latin1")) {
		// The word can also turn up in the picture's data: there it has no length before it.
		if (file.readUInt32BE(at - 4) !== 20) continue;
		const size = { width: file.readUInt32BE(at + 8), height: file.readUInt32BE(at + 12) };
		if (!largest || size.width * size.height > largest.width * largest.height) largest = size;
	}
	return largest;
}

const UNITS: Record<string, number> = { "": 1, px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, em: 16, rem: 16, ex: 8 };

/** An SVG's width and height, or those of its viewBox where they are left out or a share; 0 where it has neither. */
function svgSize(text: string): PictureSize | null {
	const tag = /<svg\b[^>]*>/i.exec(text.replace(/<!--[\s\S]*?-->/g, ""))?.[0];
	if (!tag) return null;
	const given = (name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)`, "i").exec(tag)?.[1].trim() ?? "";
	const [, , ...view] = given("viewBox").split(/[\s,]+/).map(Number);
	const [width, height] = ["width", "height"].map((side, i) => {
		const [, value, unit] = /^([\d.]+(?:e\d+)?)\s*([a-z%]*)$/i.exec(given(side)) ?? [];
		return Math.ceil(Number(value) * UNITS[unit?.toLowerCase()] || view[i] || 0);
	});
	return { width, height };
}

/** A picture's size as its file says it; null for a file that is no picture, or that stops or is damaged before its first pixels. */
export function pictureSize(bytes: Uint8Array): PictureSize | null {
	const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), word = (at: number, size = 4) => file.toString("latin1", at, at + size);
	if (word(0, 8) === "\x89PNG\r\n\x1a\n") return pngSize(file);
	if (file[0] === 0xff && file[1] === 0xd8) return jpegSize(file);
	if (word(0) === "RIFF" && word(8) === "WEBP") return webpSize(file);
	if (word(0) === "GIF8") return gifSize(file);
	if (word(0, 2) === "BM") return bmpSize(file);
	if (word(4) === "ftyp") return avifSize(file);
	return svgSize(file.toString("utf8", 0, 256 * 1024));
}
