// Reads the small pictures of blocks.

import { inflateSync } from "node:zlib";

/** How many numbers a pixel has, by its kind of color. */
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** The pixels of a PNG as `{ width, height, rgba }`, or null for one this small reader does not take (interlaced, 16 bits, damaged). */
export function readPng(png) {
	try {
		const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
		const width = view.getUint32(16),
			height = view.getUint32(20),
			depth = png[24],
			kind = png[25],
			channels = CHANNELS[kind];
		if (!channels || depth > 8 || (depth < 8 && channels > 1) || png[28] !== 0 || width * height > 1 << 20) return null;
		let palette, clear;
		const data = [];
		for (let at = 8; at + 12 <= png.length; ) {
			const length = view.getUint32(at),
				type = String.fromCharCode(...png.subarray(at + 4, at + 8)),
				body = png.subarray(at + 8, at + 8 + length);
			if (type === "PLTE") palette = body;
			if (type === "tRNS") clear = body;
			if (type === "IDAT") data.push(body);
			at += length + 12;
		}
		const stride = Math.ceil((width * channels * depth) / 8),
			// A small file can hold gigabytes of nothing: no more is unpacked than the picture has.
			raw = inflateSync(Buffer.concat(data), { maxOutputLength: (stride + 1) * height + 65536 }),
			step = Math.max(1, (channels * depth) >> 3);
		if (raw.length < (stride + 1) * height) return null;
		const lines = new Uint8Array(stride * height);
		for (let y = 0; y < height; y++) {
			const filter = raw[y * (stride + 1)];
			for (let x = 0; x < stride; x++) {
				const left = x >= step ? lines[y * stride + x - step] : 0,
					up = y ? lines[(y - 1) * stride + x] : 0,
					corner = y && x >= step ? lines[(y - 1) * stride + x - step] : 0;
				const guess = left + up - corner,
					a = Math.abs(guess - left),
					b = Math.abs(guess - up),
					c = Math.abs(guess - corner);
				const add = [0, left, up, (left + up) >> 1, a <= b && a <= c ? left : b <= c ? up : corner][filter];
				if (add === undefined) return null;
				lines[y * stride + x] = raw[y * (stride + 1) + 1 + x] + add;
			}
		}
		const rgba = new Uint8Array(width * height * 4);
		for (let i = 0; i < width * height; i++) {
			const x = i % width,
				line = Math.floor(i / width) * stride;
			const at = (channel) => lines[line + x * channels + channel];
			if (channels === 1) {
				const value = (lines[line + ((x * depth) >> 3)] >> (8 - depth - ((x * depth) & 7))) & ((1 << depth) - 1);
				if (kind === 3) {
					if (!palette || value * 3 + 2 >= palette.length) return null;
					rgba.set([palette[value * 3], palette[value * 3 + 1], palette[value * 3 + 2], clear?.[value] ?? 255], i * 4);
				} else {
					const grey = (value * 255) / ((1 << depth) - 1);
					rgba.set([grey, grey, grey, 255], i * 4);
				}
			} else if (channels === 2) rgba.set([at(0), at(0), at(0), at(1)], i * 4);
			else rgba.set([at(0), at(1), at(2), channels === 4 ? at(3) : 255], i * 4);
		}
		return { width, height, rgba };
	} catch {
		return null;
	}
}
