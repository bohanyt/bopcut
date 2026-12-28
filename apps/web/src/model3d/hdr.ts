// A 360° photo of a real place as light for a 3D scene. An `.hdr` file (Radiance RGBE) holds lamps and a sun far brighter
// than white; the editor keeps it as an ordinary picture twice as high: the photo above, with what is brighter than white
// cut off at white in its own color, and below it how many times brighter each pixel is, as grey. So it is stored,
// shown, found and sent as any picture is, and the light reads both halves back. No three.js here.

/** A picture with light brighter than white: red, green and blue for each pixel, 1 being white. */
export type BrightPicture = { width: number; height: number; rgb: Float32Array };

/** The grey of the lower half goes from as bright as white (0) to this many doublings of it (255). */
export const BRIGHT_STOPS = 18;
/** What an `.hdr` is called once it is kept as a picture. */
const KEPT = /\.hdr\.png$/i;

export const isHdrFile = ({ name }: { name: string }): boolean => /\.hdr$/i.test(name);
/** Whether a picture of the project is an `.hdr` as the editor keeps it (see above). */
export const isBrightPicture = ({ name }: { name: string }): boolean => KEPT.test(name);
/** The name a kept `.hdr` gets. */
export const brightPictureName = (name: string): string => `${name.replace(/\.hdr$/i, "")}.hdr.png`;

const toSrgb = (value: number) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);
const toLinear = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
/** Each of the 256 values a channel of a stored picture has, as light. */
const LINEAR = Float32Array.from({ length: 256 }, (_, value) => toLinear(value / 255));

/**
 * Reads an `.hdr` file: its header in text, then rows of four bytes a pixel (red, green, blue and a shared exponent),
 * plain or with each channel of a row packed in runs. Throws what is wrong with a file that is none.
 */
export function readHdr(bytes: Uint8Array): BrightPicture {
	let at = 0;
	const line = (): string | null => {
		if (at >= bytes.length) return null;
		let end = at;
		while (end < bytes.length && bytes[end] !== 10) end++;
		const text = String.fromCharCode(...bytes.subarray(at, Math.min(end, at + 512)));
		at = end + 1;
		return text;
	};
	if (!/^#\?(RADIANCE|RGBE)/.test(line() ?? "")) throw new Error("This is not an .hdr picture (it does not start with #?RADIANCE).");
	let format = "";
	for (let text = line(); text !== null && text.trim() !== ""; text = line()) {
		const [, value] = /^FORMAT=(.*)$/.exec(text.trim()) ?? [];
		if (value) format = value;
	}
	if (format && format !== "32-bit_rle_rgbe") throw new Error(`This .hdr holds its colors as ${format}; only 32-bit_rle_rgbe can be read.`);
	const size = /^([-+])Y (\d+) ([-+])X (\d+)$/.exec((line() ?? "").trim());
	if (!size) throw new Error("This .hdr does not say how large it is.");
	const [height, width] = [Number(size[2]), Number(size[4])];
	if (!(width > 0 && height > 0) || width * height > 8192 * 4096) throw new Error("This .hdr is empty or larger than 8192 by 4096.");
	const rgb = new Float32Array(width * height * 3), row = new Uint8Array(width * 4);
	for (let y = 0; y < height; y++) {
		if (width >= 8 && width < 32768 && bytes[at] === 2 && bytes[at + 1] === 2 && (bytes[at + 2] << 8 | bytes[at + 3]) === width) {
			at += 4;
			// One channel after another, each in runs: a count over 128 repeats the next byte, another one is so many bytes as they are.
			for (let channel = 0; channel < 4; channel++) {
				for (let x = 0; x < width; ) {
					let count = bytes[at++];
					if (count === undefined) throw new Error("This .hdr ends before its last row.");
					if (count > 128) {
						count -= 128;
						if (x + count > width) throw new Error("This .hdr has a row longer than it says.");
						if (at >= bytes.length) throw new Error("This .hdr ends before its last row.");
						row.fill(bytes[at++], channel * width + x, channel * width + x + count);
					} else {
						if (count === 0 || x + count > width) throw new Error("This .hdr has a row longer than it says.");
						if (at + count > bytes.length) throw new Error("This .hdr ends before its last row.");
						row.set(bytes.subarray(at, at + count), channel * width + x);
						at += count;
					}
					x += count;
				}
			}
			for (let x = 0; x < width; x++) put(rgb, (y * width + x) * 3, row[x], row[width + x], row[2 * width + x], row[3 * width + x]);
		} else {
			if (at + width * 4 > bytes.length) throw new Error("This .hdr ends before its last row.");
			for (let x = 0; x < width; x++, at += 4) put(rgb, (y * width + x) * 3, bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
		}
	}
	// Rows from the bottom up, or columns from the right: turned as a picture is.
	if (size[1] === "+") for (let y = 0; y < height >> 1; y++) swap(rgb, y * width * 3, (height - 1 - y) * width * 3, width * 3);
	if (size[3] === "-") for (let y = 0; y < height; y++) for (let x = 0; x < width >> 1; x++) swap(rgb, (y * width + x) * 3, (y * width + width - 1 - x) * 3, 3);
	return { width, height, rgb };
}

function put(rgb: Float32Array, at: number, red: number, green: number, blue: number, exponent: number): void {
	if (exponent === 0) return;
	const scale = 2 ** (exponent - 136);
	rgb[at] = red * scale;
	rgb[at + 1] = green * scale;
	rgb[at + 2] = blue * scale;
}

function swap(values: Float32Array, a: number, b: number, count: number): void {
	for (let i = 0; i < count; i++) [values[a + i], values[b + i]] = [values[b + i], values[a + i]];
}

/**
 * The picture an `.hdr` is kept as: its own size above, and as much again below. Above, every pixel in its own color,
 * as bright as it is up to white; below, how many times brighter than that it is, grey from 0 (as bright) to 255
 * (`BRIGHT_STOPS` doublings).
 */
export function brightAsPicture({ width, height, rgb }: BrightPicture): { width: number; height: number; rgba: Uint8Array } {
	const rgba = new Uint8Array(width * height * 2 * 4).fill(255), below = width * height * 4;
	for (let pixel = 0; pixel < width * height; pixel++) {
		const [red, green, blue] = [rgb[pixel * 3], rgb[pixel * 3 + 1], rgb[pixel * 3 + 2]].map((value) => (Number.isFinite(value) && value > 0 ? value : 0));
		const most = Math.max(red, green, blue, 1), grey = Math.min(255, Math.round((Math.log2(most) / BRIGHT_STOPS) * 255));
		// The grey as it is read back, so the color above makes up for its rounding.
		const times = 2 ** ((grey / 255) * BRIGHT_STOPS);
		rgba[pixel * 4] = Math.round(toSrgb(Math.min(1, red / times)) * 255);
		rgba[pixel * 4 + 1] = Math.round(toSrgb(Math.min(1, green / times)) * 255);
		rgba[pixel * 4 + 2] = Math.round(toSrgb(Math.min(1, blue / times)) * 255);
		rgba[below + pixel * 4] = rgba[below + pixel * 4 + 1] = rgba[below + pixel * 4 + 2] = grey;
	}
	return { width, height: height * 2, rgba };
}

/** An `.hdr` no wider than this is kept as it is; a wider one at half its size, as often as it takes. */
export const WIDEST_KEPT = 4096;

/** The picture at half its size: each pixel the mean of four, so a small lamp keeps its light. */
export function halfSize({ width, height, rgb }: BrightPicture): BrightPicture {
	const [across, down] = [Math.max(1, width >> 1), Math.max(1, height >> 1)];
	const half = new Float32Array(across * down * 3);
	for (let y = 0; y < down; y++) {
		for (let x = 0; x < across; x++) {
			const [left, right] = [Math.min(width - 1, x * 2), Math.min(width - 1, x * 2 + 1)];
			const [upper, lower] = [Math.min(height - 1, y * 2) * width, Math.min(height - 1, y * 2 + 1) * width];
			for (let channel = 0; channel < 3; channel++) {
				half[(y * across + x) * 3 + channel] = (rgb[(upper + left) * 3 + channel] + rgb[(upper + right) * 3 + channel] + rgb[(lower + left) * 3 + channel] + rgb[(lower + right) * 3 + channel]) / 4;
			}
		}
	}
	return { width: across, height: down, rgb: half };
}

/** The bytes of an `.hdr` as the picture it is kept as, no wider than `WIDEST_KEPT`. */
export function hdrAsPicture(bytes: Uint8Array): { width: number; height: number; rgba: Uint8Array } {
	let picture = readHdr(bytes);
	while (picture.width > WIDEST_KEPT) picture = halfSize(picture);
	return brightAsPicture(picture);
}

const single = new Float32Array(1), bits = new Uint32Array(single.buffer);

/** A number as the 16 bits a graphics card keeps light in (a half float), the nearest it can hold. */
export function toHalf(value: number): number {
	single[0] = value;
	const whole = bits[0], sign = (whole >>> 16) & 0x8000, exponent = (whole >>> 23) & 0xff;
	let part = (whole >>> 12) & 0x07ff;
	if (exponent < 103) return sign;
	// Too large for it (or not a number): the largest it holds.
	if (exponent > 142) return sign | 0x7bff;
	if (exponent < 113) {
		part |= 0x0800;
		return sign | ((part >> (114 - exponent)) + ((part >> (113 - exponent)) & 1));
	}
	return (sign | ((exponent - 112) << 10) | (part >> 1)) + (part & 1);
}

/** The pixels of a stored picture; `bright`: an `.hdr` as the editor keeps it. */
export type StoredPicture = { width: number; height: number; rgba: Uint8Array | Uint8ClampedArray; bright: boolean };

/**
 * A stored picture as the light a graphics card takes: half floats, four a pixel (red, green, blue and 1), rows from
 * the bottom up. No wider than `widest` (each pixel then the mean of a square of the picture's), and nothing brighter
 * than `brightest` times white.
 */
export function lightAsHalves({ width, height, rgba, bright }: StoredPicture, widest: number, brightest: number): { width: number; height: number; data: Uint16Array } {
	const rows = bright ? height >> 1 : height, below = width * rows * 4;
	let step = 1;
	while (width / step > widest) step *= 2;
	const [across, down] = [Math.max(1, Math.floor(width / step)), Math.max(1, Math.floor(rows / step))];
	const data = new Uint16Array(across * down * 4), one = toHalf(1);
	for (let y = 0; y < down; y++) {
		const into = (down - 1 - y) * across * 4;
		for (let x = 0; x < across; x++) {
			let [red, green, blue, count] = [0, 0, 0, 0];
			for (let v = y * step; v < Math.min(rows, (y + 1) * step); v++) {
				for (let u = x * step; u < Math.min(width, (x + 1) * step); u++) {
					const pixel = (v * width + u) * 4;
					const times = bright ? 2 ** ((rgba[below + pixel] / 255) * BRIGHT_STOPS) : 1;
					red += LINEAR[rgba[pixel]] * times;
					green += LINEAR[rgba[pixel + 1]] * times;
					blue += LINEAR[rgba[pixel + 2]] * times;
					count++;
				}
			}
			data[into + x * 4] = toHalf(Math.min(brightest, red / count));
			data[into + x * 4 + 1] = toHalf(Math.min(brightest, green / count));
			data[into + x * 4 + 2] = toHalf(Math.min(brightest, blue / count));
			data[into + x * 4 + 3] = one;
		}
	}
	return { width: across, height: down, data };
}

const LAMP_COUNTS = 8;
const hex = (light: number) => Math.round(toSrgb(Math.min(1, Math.max(0, light))) * 255).toString(16).padStart(2, "0");

/**
 * The color a photo of a place has above the horizon and below it: what things that mirror nothing (flat and toon
 * shading) are lit by. No brighter than white, with its hue kept. A few hundred pixels of it are looked at, each
 * counted as `LAMP_COUNTS` times white at most, so that it does not matter whether one of them is on a lamp.
 */
export function aboveAndBelow({ width, height, rgba, bright }: StoredPicture): { above: string; below: string } {
	const rows = bright ? height >> 1 : height, under = width * rows * 4;
	const [stepX, stepY] = [Math.max(1, Math.floor(width / 32)), Math.max(1, Math.floor(rows / 16))];
	const mean = (from: number, to: number) => {
		let [red, green, blue, count] = [0, 0, 0, 0];
		for (let y = from; y < to; y += stepY) {
			for (let x = 0; x < width; x += stepX) {
				const pixel = (y * width + x) * 4;
				const [r, g, b] = [LINEAR[rgba[pixel]], LINEAR[rgba[pixel + 1]], LINEAR[rgba[pixel + 2]]];
				const stored = bright ? 2 ** ((rgba[under + pixel] / 255) * BRIGHT_STOPS) : 1;
				const times = Math.min(stored, LAMP_COUNTS / Math.max(r, g, b, 1e-6));
				red += r * times;
				green += g * times;
				blue += b * times;
				count++;
			}
		}
		const most = Math.max(red, green, blue, count);
		return count ? `#${hex(red / most)}${hex(green / most)}${hex(blue / most)}` : "#000000";
	};
	return { above: mean(0, rows >> 1), below: mean(rows >> 1, rows) };
}
