// The edge of a thing that is no drawn character (a car, a cup, a pet), for the picked cutout (character-matte.ts). The
// model that follows it sees shapes of 256 by 256 over the whole picture, so their edge is some pixels off: here it is moved
// to where the colours of the picture change. This is the guided filter of He, Sun and Tang (2010), written from the paper:
// around each pixel the shape is explained by the colours there, and what the colours do not tell apart stays as it was.

/** The filter runs at half the size: its result is as smooth as the colours, which are read at full size. */
const HALF = 2;
/** Colours nearer than this (squared, from 0 to 1) are one colour. */
const SAME = 4e-4;
/** Of the explained shape, below the first is background and above the second is the thing; between them is its soft edge. */
const EDGE = [0.3, 0.7] as const;

/** Rows and columns of a picture. */
type Size = { wide: number; high: number };

/** Puts the mean around each pixel of `values`, as far as `reach`, in `result`; past the edges nothing is counted. `rows` is room to work in. */
function around(values: Float32Array, { wide, high }: Size, reach: number, rows: Float32Array, result: Float32Array) {
	for (let row = 0; row < high; row++) {
		const start = row * wide;
		let sum = 0, count = 0;
		for (let i = 0; i < Math.min(reach, wide); i++) { sum += values[start + i]; count++; }
		for (let i = 0; i < wide; i++) {
			if (i + reach < wide) { sum += values[start + i + reach]; count++; }
			if (i - reach - 1 >= 0) { sum -= values[start + i - reach - 1]; count--; }
			rows[start + i] = sum / count;
		}
	}
	// Down all columns at once, a row at a time: much quicker than one column after another.
	const sums = new Float64Array(wide);
	let count = 0;
	const add = (row: number, sign: 1 | -1) => {
		for (let i = 0, at = row * wide; i < wide; i++, at++) sums[i] += sign * rows[at];
		count += sign;
	};
	for (let row = 0; row < Math.min(reach, high); row++) add(row, 1);
	for (let row = 0; row < high; row++) {
		if (row + reach < high) add(row + reach, 1);
		if (row - reach - 1 >= 0) add(row - reach - 1, -1);
		for (let i = 0, at = row * wide; i < wide; i++, at++) result[at] = sums[i] / count;
	}
}

/** The part of a square that holds all of `shape`, with `room` around it, on even pixels; null when there is nothing of it. */
function partWith(shape: Float32Array, side: number, room: number): { left: number; top: number; right: number; bottom: number } | null {
	let left = side, top = -1, right = -1, bottom = -1;
	for (let y = 0, i = 0; y < side; y++) {
		for (let x = 0; x < side; x++, i++) {
			if (shape[i] <= 0) continue;
			if (top < 0) top = y;
			bottom = y;
			if (x < left) left = x;
			if (x > right) right = x;
		}
	}
	if (top < 0) return null;
	const low = (value: number) => Math.max(0, value - room) & ~1, high = (value: number) => Math.min(side, (value + room + 2) & ~1);
	return { left: low(left), top: low(top), right: high(right), bottom: high(bottom) };
}

/** How many moments over the range tell whether a picked thing is a drawn character. */
const DRAWN_LOOKS = 10;
/** Those moments, and before them the one it was picked at: then it is in sight, also when it is so for a second only. */
export const drawnTimes = (picked: number, first: number, end: number): number[] =>
	[picked, ...(end > first ? Array.from({ length: DRAWN_LOOKS }, (_, look) => first + ((look + 0.5) / DRAWN_LOOKS) * (end - first)) : [])];

/** Whether a mask has at least the share `least` of a followed thing; also when the thing is out of sight. */
export function hasMost(mask: Float32Array, thing: Float32Array, least: number): boolean {
	let whole = 0, both = 0;
	for (let i = 0; i < thing.length; i++) if (thing[i] >= 0.5) { whole++; if (mask[i] >= 0.5) both++; }
	return both >= least * whole;
}

/**
 * The mask of a followed thing. `colors` is the picture as RGBA and `shape` how much each pixel is the thing by the coarse
 * shape, from 0 to 1, both `side` pixels square (an even number). `reach` is how many pixels the coarse edge may be off.
 */
export function objectMask(colors: ArrayLike<number>, shape: Float32Array, side: number, reach: number): Float32Array {
	const far = Math.max(1, Math.round(reach / HALF)), mask = new Float32Array(side * side);
	// Three times as far from the shape as the filter looks, nothing of it is left: that part stays 0.
	const box = partWith(shape, side, 3 * far * HALF);
	if (!box) return mask;
	const size = { wide: (box.right - box.left) / HALF, high: (box.bottom - box.top) / HALF }, count = size.wide * size.high;
	const [red, green, blue, part] = Array.from({ length: 4 }, () => new Float32Array(count));
	for (let y = 0, i = 0; y < size.high; y++) {
		for (let x = 0; x < size.wide; x++, i++) {
			for (let k = 0; k < HALF * HALF; k++) {
				const pixel = (box.top + y * HALF + (k >> 1)) * side + box.left + x * HALF + (k & 1);
				red[i] += colors[pixel * 4] / 1020;
				green[i] += colors[pixel * 4 + 1] / 1020;
				blue[i] += colors[pixel * 4 + 2] / 1020;
				part[i] += shape[pixel] / 4;
			}
		}
	}
	const rows = new Float32Array(count), both = new Float32Array(count);
	const mean = (values: Float32Array, result = new Float32Array(count)) => { around(values, size, far, rows, result); return result; };
	const times = (a: Float32Array, b: Float32Array) => {
		for (let i = 0; i < count; i++) both[i] = a[i] * b[i];
		return mean(both);
	};
	const [r, g, b, p] = [red, green, blue, part].map((values) => mean(values));
	const [rr, rg, rb, gg, gb, bb] = [times(red, red), times(red, green), times(red, blue), times(green, green), times(green, blue), times(blue, blue)];
	const [rp, gp, bp] = [times(red, part), times(green, part), times(blue, part)];
	// Around each pixel: shape ≈ a colour's worth of red, green and blue, and a rest. They take the place of the colours, which are done.
	const [byRed, byGreen, byBlue, rest] = [red, green, blue, part];
	for (let i = 0; i < count; i++) {
		const A = rr[i] - r[i] * r[i] + SAME, B = rg[i] - r[i] * g[i], C = rb[i] - r[i] * b[i], D = gg[i] - g[i] * g[i] + SAME, E = gb[i] - g[i] * b[i], F = bb[i] - b[i] * b[i] + SAME;
		const u = rp[i] - r[i] * p[i], v = gp[i] - g[i] * p[i], w = bp[i] - b[i] * p[i];
		const one = D * F - E * E, two = C * E - B * F, three = B * E - C * D, whole = A * one + B * two + C * three;
		byRed[i] = (one * u + two * v + three * w) / whole;
		byGreen[i] = (two * u + (A * F - C * C) * v + (B * C - A * E) * w) / whole;
		byBlue[i] = (three * u + (B * C - A * E) * v + (A * D - B * B) * w) / whole;
		rest[i] = p[i] - byRed[i] * r[i] - byGreen[i] * g[i] - byBlue[i] * b[i];
	}
	const [smoothRed, smoothGreen, smoothBlue, smoothRest] = [mean(byRed, rr), mean(byGreen, rg), mean(byBlue, rb), mean(rest, gg)];
	for (let y = box.top; y < box.bottom; y++) {
		for (let x = box.left, pixel = y * side + x; x < box.right; x++, pixel++) {
			const i = ((y - box.top) >> 1) * size.wide + ((x - box.left) >> 1);
			const value = (smoothRed[i] * colors[pixel * 4] + smoothGreen[i] * colors[pixel * 4 + 1] + smoothBlue[i] * colors[pixel * 4 + 2]) / 255 + smoothRest[i];
			mask[pixel] = Math.min(1, Math.max(0, (value - EDGE[0]) / (EDGE[1] - EDGE[0])));
		}
	}
	return mask;
}
