// Pictures a space reads bytes of: a photo once around a real place, whose light falls on everything, and a picture of
// where the ground is wet. No three.js here.
//
// An `.hdr` holds lamps and a sun far brighter than white. It is kept as an ordinary picture that is square: the photo
// above, with what is brighter than white cut off at white in its own colour, and below it how many times brighter each
// point is, as grey.

/** The grey of the lower half goes from as bright as white (0) to this many doublings of it (255). */
const BRIGHT_STOPS = 18;

const toSrgb = (value) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);
const toLinear = (value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
/** Each of the 256 values a channel has, as light. */
const LINEAR = Float32Array.from({ length: 256 }, (_, value) => toLinear(value / 255));

/** The points of a picture: `{ data, width, height, isBright }`, RGBA from the top, not multiplied. */
export async function pointsOf(bytes) {
	const image = await createImageBitmap(new Blob([bytes]), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
	const { width, height } = image;
	const ink = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
	ink.drawImage(image, 0, 0);
	image.close();
	const { data } = ink.getImageData(0, 0, width, height);
	return { data, width, height, isBright: isBright(data, width, height) };
}

/** A photo around a place is twice as wide as high: one that is square, with only greys in its lower half, was an `.hdr`. */
function isBright(data, width, height) {
	if (width !== height || height % 2) return false;
	for (let at = data.length / 2; at < data.length; at += 4) if (data[at] !== data[at + 1] || data[at] !== data[at + 2]) return false;
	return true;
}

const single = new Float32Array(1);
const bits = new Uint32Array(single.buffer);

/** A number as the 16 bits a graphics card keeps light in (a half float), the nearest it can hold. */
function toHalf(value) {
	single[0] = value;
	const whole = bits[0];
	const sign = (whole >>> 16) & 0x8000;
	const exponent = (whole >>> 23) & 0xff;
	let part = (whole >>> 12) & 0x07ff;
	if (exponent < 103) return sign;
	// Too large for it, or not a number: the largest it holds.
	if (exponent > 142) return sign | 0x7bff;
	if (exponent < 113) {
		part |= 0x0800;
		return sign | ((part >> (114 - exponent)) + ((part >> (113 - exponent)) & 1));
	}
	return (sign | ((exponent - 112) << 10) | (part >> 1)) + (part & 1);
}

/**
 * A photo as the light a graphics card takes: half floats, four a point, rows from the bottom up. No wider than `widest`
 * (each point then the mean of a square of the photo's), and nothing brighter than `brightest` times white.
 */
export function lightOfPhoto({ data: from, width, height, isBright }, widest, brightest) {
	const rows = isBright ? height >> 1 : height;
	const below = width * rows * 4;
	let step = 1;
	while (width / step > widest) step *= 2;
	const [across, down] = [Math.max(1, Math.floor(width / step)), Math.max(1, Math.floor(rows / step))];
	const data = new Uint16Array(across * down * 4);
	const one = toHalf(1);
	const times = Float32Array.from({ length: 256 }, (_, grey) => 2 ** ((grey / 255) * BRIGHT_STOPS));
	for (let y = 0; y < down; y++) {
		const into = (down - 1 - y) * across * 4;
		for (let x = 0; x < across; x++) {
			let [red, green, blue, count] = [0, 0, 0, 0];
			for (let v = y * step; v < Math.min(rows, (y + 1) * step); v++)
				for (let u = x * step; u < Math.min(width, (x + 1) * step); u++) {
					const at = (v * width + u) * 4;
					const bright = isBright ? times[from[below + at]] : 1;
					red += LINEAR[from[at]] * bright;
					green += LINEAR[from[at + 1]] * bright;
					blue += LINEAR[from[at + 2]] * bright;
					count++;
				}
			data[into + x * 4] = toHalf(Math.min(brightest, red / count));
			data[into + x * 4 + 1] = toHalf(Math.min(brightest, green / count));
			data[into + x * 4 + 2] = toHalf(Math.min(brightest, blue / count));
			data[into + x * 4 + 3] = one;
		}
	}
	return { width: across, height: down, data };
}

/** A lamp counts as so many times white at most, so that it does not matter whether a point that is looked at is on one. */
const LAMP_COUNTS = 8;
const hex = (light) => Math.round(toSrgb(Math.min(1, Math.max(0, light))) * 255).toString(16).padStart(2, "0");

/**
 * The colour a photo has above the horizon and below it: what flat faces and cartoons are lit by. No brighter than
 * white, with its hue kept. A few hundred points of it are looked at.
 */
export function aboveAndBelow({ data, width, height, isBright }) {
	const rows = isBright ? height >> 1 : height;
	const under = width * rows * 4;
	const [stepX, stepY] = [Math.max(1, Math.floor(width / 32)), Math.max(1, Math.floor(rows / 16))];
	const mean = (from, to) => {
		let [red, green, blue, count] = [0, 0, 0, 0];
		for (let y = from; y < to; y += stepY)
			for (let x = 0; x < width; x += stepX) {
				const at = (y * width + x) * 4;
				const [r, g, b] = [LINEAR[data[at]], LINEAR[data[at + 1]], LINEAR[data[at + 2]]];
				const stored = isBright ? 2 ** ((data[under + at] / 255) * BRIGHT_STOPS) : 1;
				const times = Math.min(stored, LAMP_COUNTS / Math.max(r, g, b, 1e-6));
				red += r * times;
				green += g * times;
				blue += b * times;
				count++;
			}
		const most = Math.max(red, green, blue, count);
		return count ? `#${hex(red / most)}${hex(green / most)}${hex(blue / most)}` : "#000000";
	};
	return { above: mean(0, rows >> 1), below: mean(rows >> 1, rows) };
}
