// Writes a small picture as a PNG, for skins and block textures drawn by code (the server has no canvas).
import { deflateSync } from "node:zlib";

const CRC = Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});
const crc = (bytes: Uint8Array) => {
	let c = 0xffffffff;
	for (const byte of bytes) c = CRC[(c ^ byte) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
};

/** Four bytes per pixel, left to right and down, as a PNG. */
export function encodePng({ width, height, rgba }: { width: number; height: number; rgba: Uint8Array }): Uint8Array {
	const raw = new Uint8Array((width * 4 + 1) * height);
	for (let y = 0; y < height; y++) raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
	const header = new Uint8Array(13), view = new DataView(header.buffer);
	view.setUint32(0, width);
	view.setUint32(4, height);
	header.set([8, 6], 8);
	const chunks = [["IHDR", header], ["IDAT", new Uint8Array(deflateSync(raw))], ["IEND", new Uint8Array()]] as const;
	const out = new Uint8Array(8 + chunks.reduce((sum, [, data]) => sum + 12 + data.length, 0)), at = new DataView(out.buffer);
	out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	let offset = 8;
	for (const [type, data] of chunks) {
		at.setUint32(offset, data.length);
		out.set(new TextEncoder().encode(type), offset + 4);
		out.set(data, offset + 8);
		at.setUint32(offset + 8 + data.length, crc(out.subarray(offset + 4, offset + 8 + data.length)));
		offset += 12 + data.length;
	}
	return out;
}
