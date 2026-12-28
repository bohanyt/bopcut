// How a whole picture moved since the one before: sideways, up and down, turned and nearer. Many small spots are looked
// for in the next picture, and what most of them agree on is the camera; the others belong to somebody who walks by.

import { halves } from "./match.js";

/** One spot is looked for in each field of so many across; and how far around it is compared, in points. */
const ACROSS = 14;
/** Fields down, for who is trusted. */
const FIELDS = 8;
const AROUND = 6;
/** A spot must have this much to hold on to, in steps of light a point, in the direction with the least. */
const CORNER = 0.8;
/** So alike a spot must be in both pictures. In a dark, plain place there is only noise, and that is never alike. */
const ALIKE = 0.6;
/** So many points a spot may be off what the others say, at first. */
const OFF = 1.2;
const CLOSE = 0.5;
const GUESSES = 160;

/** The best spot of each field: where the light changes most in every direction. */
export function spotsOf({ width, height, data }) {
	const down = Math.max(3, Math.round((ACROSS * height) / width));
	const [xx, yy, xy] = [0, 0, 0].map(() => new Float32Array(width * height));
	for (let y = 1; y < height - 1; y++)
		for (let x = 1; x < width - 1; x++) {
			const i = y * width + x;
			const [gx, gy] = [(data[i + 1] - data[i - 1]) / 2, (data[i + width] - data[i - width]) / 2];
			xx[i] = gx * gx;
			yy[i] = gy * gy;
			xy[i] = gx * gy;
		}
	// Sums over any box in four looks.
	const summed = (from) => {
		const out = new Float64Array((width + 1) * (height + 1));
		for (let y = 0; y < height; y++) for (let x = 0, line = 0; x < width; x++) out[(y + 1) * (width + 1) + x + 1] = out[y * (width + 1) + x + 1] + (line += from[y * width + x]);
		return (x0, y0, x1, y1) => out[y1 * (width + 1) + x1] - out[y0 * (width + 1) + x1] - out[y1 * (width + 1) + x0] + out[y0 * (width + 1) + x0];
	};
	const sums = [xx, yy, xy].map(summed);
	const [r, edge] = [3, AROUND + 3];
	const n = (2 * r + 1) ** 2;
	const out = [];
	for (let row = 0; row < down; row++)
		for (let col = 0; col < ACROSS; col++) {
			let best = { least: CORNER * CORNER };
			const [x0, x1] = [col, col + 1].map((c) => Math.round(edge + (c / ACROSS) * (width - 2 * edge)));
			const [y0, y1] = [row, row + 1].map((c) => Math.round(edge + (c / down) * (height - 2 * edge)));
			for (let y = y0; y < y1; y += 2)
				for (let x = x0; x < x1; x += 2) {
					const [a, b, c] = sums.map((sum) => sum(x - r, y - r, x + r + 1, y + r + 1) / n);
					const least = (a + b) / 2 - Math.hypot((a - b) / 2, c);
					if (least > best.least) best = { least, x, y };
				}
			if (best.x !== undefined) out.push([best.x, best.y]);
		}
	return out;
}

const SIDE = 2 * AROUND + 1;

/** The light of a square of `side` points around a place between the points, into `out`. Past the edge the last points go on. */
function square({ width, height, data }, x, y, side, out) {
	const half = (side - 1) / 2;
	const [left, top] = [Math.floor(x) - half, Math.floor(y) - half];
	const [fx, fy] = [x - Math.floor(x), y - Math.floor(y)];
	const [a, b, c, d] = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
	if (left >= 0 && top >= 0 && left + side < width && top + side < height) {
		for (let v = 0, i = 0; v < side; v++) for (let u = 0, k = (top + v) * width + left; u < side; u++, i++, k++) out[i] = a * data[k] + b * data[k + 1] + c * data[k + width] + d * data[k + width + 1];
		return;
	}
	const col = (at) => Math.max(0, Math.min(width - 1, at));
	const row = (at) => Math.max(0, Math.min(height - 1, at)) * width;
	for (let v = 0, i = 0; v < side; v++)
		for (let u = 0; u < side; u++, i++) {
			const [x0, x1, y0, y1] = [col(left + u), col(left + u + 1), row(top + v), row(top + v + 1)];
			out[i] = a * data[y0 + x0] + b * data[y0 + x1] + c * data[y1 + x0] + d * data[y1 + x1];
		}
}

const WIDE = new Float32Array((SIDE + 2) ** 2);
const [WAS, NOW, RISE_X, RISE_Y] = [0, 0, 0, 0].map(() => new Float32Array(SIDE * SIDE));

function alike(one, other) {
	let [sa, sb, aa, bb, ab] = [0, 0, 0, 0, 0];
	for (let i = 0; i < one.length; i++) {
		sa += one[i];
		sb += other[i];
		aa += one[i] * one[i];
		bb += other[i] * other[i];
		ab += one[i] * other[i];
	}
	const n = one.length;
	return (ab - (sa * sb) / n) / Math.sqrt(Math.max(1e-9, (aa - (sa * sa) / n) * (bb - (sb * sb) / n)));
}

/** Where a spot of one picture is in the next one, from a guess on: its place, or null when it is not found. */
function moved(before, after, [x, y], [gx, gy]) {
	let [dx, dy] = [gx, gy];
	for (let level = before.length - 1; level >= 0; level--) {
		const [from, to, shrink] = [before[level], after[level], 2 ** level];
		const [px, py] = [(x + 0.5) / shrink - 0.5, (y + 0.5) / shrink - 0.5];
		square(from, px, py, SIDE + 2, WIDE);
		let [xx, yy, xy, mean] = [0, 0, 0, 0];
		for (let v = 0, i = 0; v < SIDE; v++)
			for (let u = 0, k = (v + 1) * (SIDE + 2) + 1; u < SIDE; u++, i++, k++) {
				WAS[i] = WIDE[k];
				mean += WIDE[k];
				RISE_X[i] = (WIDE[k + 1] - WIDE[k - 1]) / 2;
				RISE_Y[i] = (WIDE[k + SIDE + 2] - WIDE[k - SIDE - 2]) / 2;
				xx += RISE_X[i] * RISE_X[i];
				yy += RISE_Y[i] * RISE_Y[i];
				xy += RISE_X[i] * RISE_Y[i];
			}
		mean /= WAS.length;
		const whole = xx * yy - xy * xy;
		if (!(whole > 1e-3 * xx * yy)) {
			// Too plain when it is so small: the finer picture decides.
			if (level > 0) continue;
			return null;
		}
		for (let round = 0; round < 10; round++) {
			const [qx, qy] = [px + dx / shrink, py + dy / shrink];
			if (qx < 0 || qy < 0 || qx > to.width - 1 || qy > to.height - 1) return null;
			square(to, qx, qy, SIDE, NOW);
			let now = 0;
			for (let i = 0; i < NOW.length; i++) now += NOW[i];
			// Somebody turned the light up a little: only the pattern counts.
			const lighter = now / NOW.length - mean;
			let [bx, by] = [0, 0];
			for (let i = 0; i < NOW.length; i++) {
				const d = WAS[i] - NOW[i] + lighter;
				bx += d * RISE_X[i];
				by += d * RISE_Y[i];
			}
			const [sx, sy] = [(yy * bx - xy * by) / whole, (xx * by - xy * bx) / whole];
			dx += sx * shrink;
			dy += sy * shrink;
			if (Math.hypot(sx, sy) < 0.01) break;
		}
	}
	if (alike(WAS, NOW) < ALIKE) return null;
	return Math.hypot(dx - gx, dy - gy) < 0.25 * after[0].width ? [x + dx, y + dy] : null;
}

/** The move that takes places to others best, each heard as its weight says: `[x, y, a, b]` about the middle of the picture. */
function fitted(pairs, weights) {
	let [n, mx, my, tx, ty] = [0, 0, 0, 0, 0];
	pairs.forEach(([x, y, u, v], i) => {
		const w = weights[i];
		n += w;
		mx += w * x;
		my += w * y;
		tx += w * u;
		ty += w * v;
	});
	if (!(n > 0)) return null;
	[mx, my, tx, ty] = [mx / n, my / n, tx / n, ty / n];
	let [square, along, aside] = [0, 0, 0];
	pairs.forEach(([x, y, u, v], i) => {
		const w = weights[i];
		square += w * ((x - mx) ** 2 + (y - my) ** 2);
		along += w * ((x - mx) * (u - tx) + (y - my) * (v - ty));
		aside += w * ((x - mx) * (v - ty) - (y - my) * (u - tx));
	});
	const [a, b] = square > 0 ? [along / square, aside / square] : [1, 0];
	return [tx - (a * mx - b * my), ty - (b * mx + a * my), a, b];
}
const offOf = ([dx, dy, a, b], [x, y, u, v]) => Math.hypot(dx + a * x - b * y - u, dy + b * x + a * y - v);

/** How well a move says where the spots went, each heard as much as it is trusted: its fifth number. */
export function heard(move, pairs) {
	let sum = 0;
	for (const pair of pairs) {
		const off = offOf(move, pair);
		sum += (pair[4] ?? 1) * (Math.max(0, 1 - off / OFF) + 0.5 * Math.max(0, 1 - off / CLOSE));
	}
	return sum;
}

/** What most of the pairs agree on, and which share of them does. */
export function agreed(pairs) {
	if (pairs.length < 4) return { move: [0, 0, 1, 0], share: 0 };
	let seed = 1;
	const any = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) % pairs.length;
	// Two spots say a move, not exactly: the best of these are laid on all spots that are close to them, and then judged.
	const guesses = [];
	for (let guess = 0; guess < GUESSES; guess++) {
		const [i, k] = [any(), any()];
		if (i === k || Math.hypot(pairs[i][0] - pairs[k][0], pairs[i][1] - pairs[k][1]) < 40) continue;
		const one = fitted([pairs[i], pairs[k]], [1, 1]);
		if (one && Math.abs(Math.hypot(one[2], one[3]) - 1) <= 0.25) guesses.push([heard(one, pairs), one]);
	}
	guesses.sort((a, b) => b[0] - a[0]);
	let [move, most] = [null, -1];
	for (const [, guess] of guesses.slice(0, 12)) {
		let one = guess;
		for (const limit of [OFF, 0.9, 0.9]) one = fitted(pairs, nearTo(one, pairs, limit)) ?? one;
		const sum = heard(one, pairs);
		if (sum > most) [move, most] = [one, sum];
	}
	if (!move) return { move: [0, 0, 1, 0], share: 0 };
	// And as exactly as the spots themselves are: what is some times as far off as is usual is far.
	let limit = OFF;
	for (let round = 0; round < 6; round++) {
		const offs = pairs.map((pair) => offOf(move, pair)).filter((off) => off < limit).sort((a, b) => a - b);
		if (offs.length < 4) break;
		limit = Math.min(OFF, Math.max(0.05, 3.5 * offs[offs.length >> 1]));
		move = fitted(pairs, nearTo(move, pairs, limit)) ?? move;
	}
	return { move, share: pairs.filter((pair) => offOf(move, pair) < OFF / 2).length / pairs.length };
}
/** How much each pair counts for a move: less the farther off it is, and nothing past `limit`. */
const nearTo = (move, pairs, limit) =>
	pairs.map((pair) => {
		const off = offOf(move, pair) / limit;
		return off < 1 ? (pair[4] ?? 1) * (1 - off * off) ** 2 : 0;
	});

/** Goes through the pictures of a film: `next` answers how the picture moved since the one before, about its middle. */
export class Shake {
	#before = null;
	#spots = [];
	#guess = [0, 0, 1, 0];
	/**
	 * How far the fields of the picture can be trusted to go with the camera: less where somebody went another way in the
	 * pictures before. For a moment he can go the very way of the camera, and then nothing else tells him from it.
	 */
	#trust = null;

	#field = ({ width, height }, x, y) => Math.max(0, Math.min(FIELDS - 1, Math.floor((y / height) * FIELDS))) * ACROSS + Math.max(0, Math.min(ACROSS - 1, Math.floor((x / width) * ACROSS)));

	#trusted(picture, x, y) {
		return this.#trust ? Math.max(0.1, this.#trust[this.#field(picture, x, y)]) : 1;
	}

	#learn(picture, { move, pairs }) {
		const before = this.#trust ?? new Float32Array(ACROSS * FIELDS).fill(1);
		const [sum, n] = [new Float32Array(before.length), new Float32Array(before.length)];
		for (const pair of pairs) {
			const at = this.#field(picture, pair[2] + (picture.width - 1) / 2, pair[3] + (picture.height - 1) / 2);
			sum[at] += offOf(move, pair) < OFF / 2 ? 1 : 0;
			n[at]++;
		}
		// A field without a spot is as its neighbours were: it slowly becomes trusted again.
		this.#trust = before.map((trust, i) => 0.7 * trust + 0.3 * (n[i] ? sum[i] / n[i] : 1));
	}

	/** `x`, `y` in points of the small picture, `turn` in degrees clockwise, `scale` 1 for as near as before, `sure` 0 to 1. */
	next(picture) {
		const pictures = halves(picture, 5);
		const before = this.#before;
		const spots = this.#spots;
		this.#before = pictures;
		this.#spots = spotsOf(picture);
		if (!before || before[0].width !== picture.width || before[0].height !== picture.height) return { x: 0, y: 0, turn: 0, scale: 1, sure: before ? 0 : 1 };
		const [mx, my] = [(picture.width - 1) / 2, (picture.height - 1) / 2];
		const found = (guess) => {
			const pairs = [];
			for (const [x, y] of spots) {
				const [u, v] = [x - mx, y - my];
				const to = moved(before, pictures, [x, y], [guess[0] + (guess[2] - 1) * u - guess[3] * v, guess[1] + guess[3] * u + (guess[2] - 1) * v]);
				if (to) pairs.push([u, v, to[0] - mx, to[1] - my, this.#trusted(picture, x, y)]);
			}
			return { pairs, ...agreed(pairs) };
		};
		this.pairs = null;
		let best = found(this.#guess);
		// It went on in another way than before.
		if (best.share < 0.5) {
			const other = found([0, 0, 1, 0]);
			if (other.share * other.pairs.length > best.share * best.pairs.length) best = other;
		}
		const agree = best.share * best.pairs.length;
		const sure = Math.min(1, best.share * 1.4) * Math.min(1, agree / 16) * Math.min(1, (2 * best.pairs.length) / Math.max(1, spots.length));
		if (sure < 0.15) {
			// Nothing says how it moved: another scene, or a plain picture.
			this.#guess = [0, 0, 1, 0];
			this.#trust = null;
			return { x: 0, y: 0, turn: 0, scale: 1, sure: 0 };
		}
		this.#guess = best.move;
		/** For the checks: where each spot was and is, from the middle. */
		this.pairs = best.pairs;
		this.#learn(picture, best);
		const [x, y, a, b] = best.move;
		return { x, y, turn: (Math.atan2(b, a) * 180) / Math.PI, scale: Math.hypot(a, b), sure };
	}
}
