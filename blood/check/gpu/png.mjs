// PNG files with 8 bits a part, written and read with Node's own zlib. Only what the checks need: no
// interlacing, no palette.
import zlib from "node:zlib";

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	CRC[n] = c >>> 0;
}

function crc(bytes) {
	let c = 0xffffffff;
	for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, body) {
	const head = Buffer.alloc(8);
	head.writeUInt32BE(body.length, 0);
	head.write(type, 4, "latin1");
	const tail = Buffer.alloc(4);
	tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), body])), 0);
	return Buffer.concat([head, body, tail]);
}

/** The bytes of a PNG with straight RGBA. */
export function encode({ width, height, data }, level = 6) {
	const head = Buffer.alloc(13);
	head.writeUInt32BE(width, 0);
	head.writeUInt32BE(height, 4);
	head[8] = 8;
	head[9] = 6;
	const rows = Buffer.alloc((width * 4 + 1) * height);
	for (let y = 0; y < height; y++) {
		const at = y * (width * 4 + 1);
		rows[at] = 0;
		Buffer.from(data.buffer, data.byteOffset + y * width * 4, width * 4).copy(rows, at + 1);
	}
	return Buffer.concat([
		SIGNATURE,
		chunk("IHDR", head),
		chunk("IDAT", zlib.deflateSync(rows, { level })),
		chunk("IEND", Buffer.alloc(0)),
	]);
}

/** A PNG as { width, height, data }: straight RGBA, whatever it had. */
export function decode(bytes) {
	if (!bytes.subarray(0, 8).equals(SIGNATURE)) throw new Error("not a PNG");
	let at = 8;
	let width = 0;
	let height = 0;
	let kind = 6;
	const parts = [];
	while (at < bytes.length) {
		const length = bytes.readUInt32BE(at);
		const type = bytes.toString("latin1", at + 4, at + 8);
		const body = bytes.subarray(at + 8, at + 8 + length);
		if (type === "IHDR") {
			width = body.readUInt32BE(0);
			height = body.readUInt32BE(4);
			kind = body[9];
			if (body[8] !== 8 || body[12] !== 0 || ![0, 2, 4, 6].includes(kind))
				throw new Error(`a PNG of a kind this reader does not know (${body[8]} bits, type ${kind})`);
		} else if (type === "IDAT") parts.push(body);
		else if (type === "IEND") break;
		at += 12 + length;
	}
	const count = [1, 0, 3, 0, 2, 0, 4][kind];
	const raw = zlib.inflateSync(Buffer.concat(parts));
	const stride = width * count;
	const data = new Uint8ClampedArray(width * height * 4);
	let before = new Uint8Array(stride);
	let line = new Uint8Array(stride);
	for (let y = 0; y < height; y++) {
		const from = y * (stride + 1);
		const filter = raw[from];
		for (let i = 0; i < stride; i++) {
			const x = raw[from + 1 + i];
			const a = i >= count ? line[i - count] : 0;
			const b = before[i];
			const c = i >= count ? before[i - count] : 0;
			let v = x;
			if (filter === 1) v = x + a;
			else if (filter === 2) v = x + b;
			else if (filter === 3) v = x + ((a + b) >> 1);
			else if (filter === 4) {
				const p = a + b - c;
				const pa = Math.abs(p - a);
				const pb = Math.abs(p - b);
				const pc = Math.abs(p - c);
				v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
			}
			line[i] = v & 255;
		}
		for (let x = 0; x < width; x++) {
			const o = (y * width + x) * 4;
			const i = x * count;
			if (kind === 6) data.set(line.subarray(i, i + 4), o);
			else if (kind === 2) {
				data.set(line.subarray(i, i + 3), o);
				data[o + 3] = 255;
			} else {
				data[o] = data[o + 1] = data[o + 2] = line[i];
				data[o + 3] = kind === 4 ? line[i + 1] : 255;
			}
		}
		[before, line] = [line, before];
	}
	return { width, height, data };
}
