// Small pictures for the tests, whose heads are right. The WebP and the JPEG have nothing to draw in them.
import { crc32, deflateSync } from "node:zlib";

const word = (text) => Buffer.from(text, "latin1");
const four = (value, little = false) => {
	const out = Buffer.alloc(4);
	if (little) out.writeUInt32LE(value);
	else out.writeUInt32BE(value);
	return out;
};

/** A PNG of one colour, `[red, green, blue]`. */
export function smallPng(width, height, color = [60, 90, 140]) {
	const part = (name, data) => {
		const body = Buffer.concat([word(name), data]);
		return Buffer.concat([four(data.length), body, four(crc32(body))]);
	};
	const row = Buffer.concat([Buffer.alloc(1), ...Array.from({ length: width }, () => Buffer.from(color))]);
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		part("IHDR", Buffer.concat([four(width), four(height), Buffer.from([8, 2, 0, 0, 0])])),
		part("IDAT", deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))),
		part("IEND", Buffer.alloc(0)),
	]);
}

/** `more` bytes that say nothing make it as large as a picture of something. */
export function smallWebp(width, height, { lossless = true, more = 0 } = {}) {
	const size = Buffer.alloc(4);
	if (lossless) size.writeUInt32LE((((height - 1) << 14) | (width - 1)) >>> 0);
	else size.writeUInt16LE(width), size.writeUInt16LE(height, 2);
	const data = Buffer.concat([lossless ? Buffer.from([0x2f]) : Buffer.from([0x10, 0, 0, 0x9d, 0x01, 0x2a]), size, Buffer.alloc(lossless ? 15 : 10)]);
	const inside = Buffer.concat([word("WEBP"), word(lossless ? "VP8L" : "VP8 "), four(data.length, true), data, ...(more ? [word("EXIF"), four(more, true), Buffer.alloc(more)] : [])]);
	return Buffer.concat([word("RIFF"), four(inside.length, true), inside]);
}

export function smallJpg(width, height) {
	const sides = Buffer.alloc(4);
	sides.writeUInt16BE(height);
	sides.writeUInt16BE(width, 2);
	return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), Buffer.alloc(14), Buffer.from([0xff, 0xc0, 0, 11, 8]), sides, Buffer.from([1, 1, 0x11, 0]), Buffer.from([0xff, 0xd9])]);
}
