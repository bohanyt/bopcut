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

/** The mean around each pixel of `values` (side by side), as far as `reach`; past the edges nothing is counted. */
function around(values: Float32Array, side: number, reach: number): Float32Array {
	const rows = new Float32Array(values.length), result = new Float32Array(values.length);
	const slide = (from: Float32Array, to: Float32Array, start: number, step: number) => {
		let sum = 0, count = 0;
		for (let i = 0; i < Math.min(reach, side); i++) { sum += from[start + i * step]; count++; }
		for (let i = 0; i < side; i++) {
			if (i + reach < side) { sum += from[start + (i + reach) * step]; count++; }
			if (i - reach - 1 >= 0) { sum -= from[start + (i - reach - 1) * step]; count--; }
			to[start + i * step] = sum / count;
		}
	};
	for (let row = 0; row < side; row++) slide(values, rows, row * side, 1);
	for (let column = 0; column < side; column++) slide(rows, result, column, side);
	return result;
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
	const small = side / HALF, count = small * small, far = Math.max(1, Math.round(reach / HALF));
	const [red, green, blue, part] = Array.from({ length: 4 }, () => new Float32Array(count));
	for (let y = 0, i = 0; y < small; y++) {
		for (let x = 0; x < small; x++, i++) {
			for (let k = 0; k < HALF * HALF; k++) {
				const pixel = (y * HALF + (k >> 1)) * side + x * HALF + (k & 1);
				red[i] += colors[pixel * 4] / 1020;
				green[i] += colors[pixel * 4 + 1] / 1020;
				blue[i] += colors[pixel * 4 + 2] / 1020;
				part[i] += shape[pixel] / 4;
			}
		}
	}
	const mean = (values: Float32Array) => around(values, small, far), times = (a: Float32Array, b: Float32Array) => mean(a.map((value, i) => value * b[i]));
	const [r, g, b, p] = [red, green, blue, part].map(mean);
	const [rr, rg, rb, gg, gb, bb] = [times(red, red), times(red, green), times(red, blue), times(green, green), times(green, blue), times(blue, blue)];
	const [rp, gp, bp] = [times(red, part), times(green, part), times(blue, part)];
	// Around each pixel: shape ≈ a colour's worth of red, green and blue, and a rest.
	const [byRed, byGreen, byBlue, rest] = Array.from({ length: 4 }, () => new Float32Array(count));
	for (let i = 0; i < count; i++) {
		const A = rr[i] - r[i] * r[i] + SAME, B = rg[i] - r[i] * g[i], C = rb[i] - r[i] * b[i], D = gg[i] - g[i] * g[i] + SAME, E = gb[i] - g[i] * b[i], F = bb[i] - b[i] * b[i] + SAME;
		const u = rp[i] - r[i] * p[i], v = gp[i] - g[i] * p[i], w = bp[i] - b[i] * p[i];
		const one = D * F - E * E, two = C * E - B * F, three = B * E - C * D, whole = A * one + B * two + C * three;
		byRed[i] = (one * u + two * v + three * w) / whole;
		byGreen[i] = (two * u + (A * F - C * C) * v + (B * C - A * E) * w) / whole;
		byBlue[i] = (three * u + (B * C - A * E) * v + (A * D - B * B) * w) / whole;
		rest[i] = p[i] - byRed[i] * r[i] - byGreen[i] * g[i] - byBlue[i] * b[i];
	}
	const [smoothRed, smoothGreen, smoothBlue, smoothRest] = [byRed, byGreen, byBlue, rest].map(mean);
	const mask = new Float32Array(side * side);
	for (let y = 0, pixel = 0; y < side; y++) {
		for (let x = 0; x < side; x++, pixel++) {
			const i = (y >> 1) * small + (x >> 1);
			const value = (smoothRed[i] * colors[pixel * 4] + smoothGreen[i] * colors[pixel * 4 + 1] + smoothBlue[i] * colors[pixel * 4 + 2]) / 255 + smoothRest[i];
			mask[pixel] = Math.min(1, Math.max(0, (value - EDGE[0]) / (EDGE[1] - EDGE[0])));
		}
	}
	return mask;
}
