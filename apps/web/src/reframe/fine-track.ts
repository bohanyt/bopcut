// Follows a point of a video from frame to frame, closely enough for a text or a sticker to sit on it: every
// frame, to a fraction of a pixel. What is around the point in the frame it was picked in is found again in each
// frame, also when it has grown, shrunk or turned, so the point does not creep away from its place. (point-track
// follows a face for a window that only has to keep it in view.)
import type { GrayFrame } from "./point-track";

export interface FinePoint {
	x: number;
	y: number;
	/** How much larger what is around it is than where it was picked, and how far it has turned (radians, clockwise on screen). */
	scale: number;
	turn: number;
	/** How alike it is there, −1 to 1. */
	score: number;
	/** Not found: it stays where it was. */
	lost: boolean;
}

/** Half the side of what is looked for, as a share of the frame's longer side: the first one with enough detail in it. */
const SIZES = [0.025, 0.04, 0.06];
/** How far a point goes from one frame to the next, as a share of the frame's longer side. */
const REACH = 0.07;
/** Once lost it is looked for further away with every frame, up to this share. */
const MOST_REACH = 0.25;
/** The least likeness that still counts as the point, and the least once it was lost: other things look a little like it too. */
const ALIKE = 0.7;
const ALIKE_AGAIN = 0.8;
/** How far from the point a click on it lands at most, as a share of the frame's longer side. */
const CLICK_OFF = 0.04;
/** How much more alike it has to be as far away as it is looked for. */
const JUMP = 0.15;
/** So alike that no other place has to be looked at. */
const SURE = 0.95;
/** Each frame, so many places that look like it at first are looked at closely, if they are this much alike. */
const CANDIDATES = 4;
const LEAST_WORTH = 0.3;
/** Below this likeness for so many frames, it goes on from how it looks now: a head has turned, a car has come round. */
const CHANGED = 0.85;
const CHANGED_FOR = 6;
/** What is around a point must differ from itself moved a little, in every direction (grey values a pixel): not flat, and not one straight edge. */
const LEAST_DETAIL = 0.8;
/** More than this from one frame to the next is another thing. */
const MOST_GROWTH = 0.12;
const MOST_TURN = 0.25;

type Place = { x: number; y: number; scale: number; turn: number };
/** What is looked for: the grey values around a point, with what moving, growing and turning it would change. */
interface Look {
	half: number;
	values: Float32Array;
	weights: Float32Array;
	mean: number;
	spread: number;
	/** For each value, how it changes as the place grows, turns, goes right and goes down. */
	changes: Float32Array[];
	solve: (sums: readonly number[]) => [number, number, number, number];
	detail: number;
}

/** The grey value between four pixels. */
function grey({ data, width, height }: GrayFrame, x: number, y: number): number {
	const left = Math.max(0, Math.min(width - 2, Math.floor(x))), top = Math.max(0, Math.min(height - 2, Math.floor(y)));
	const right = Math.max(0, Math.min(1, x - left)), down = Math.max(0, Math.min(1, y - top));
	const i = top * width + left;
	return (data[i] * (1 - right) + data[i + 1] * right) * (1 - down) + (data[i + width] * (1 - right) + data[i + width + 1] * right) * down;
}

/** The grey values of a square around a place, grown and turned as the place is. */
function seen(frame: GrayFrame, { x, y, scale, turn }: Place, half: number, into: Float32Array): Float32Array {
	const across = Math.cos(turn) * scale, up = Math.sin(turn) * scale;
	for (let v = -half, i = 0; v <= half; v++) {
		for (let u = -half; u <= half; u++) into[i++] = grey(frame, x + u * across - v * up, y + u * up + v * across);
	}
	return into;
}

/** The weighted mean of values and how far they are spread around it. */
function meanAndSpread(values: Float32Array, weights: Float32Array): [number, number] {
	let mean = 0, squares = 0;
	for (let i = 0; i < values.length; i++) mean += values[i] * weights[i];
	for (let i = 0; i < values.length; i++) squares += weights[i] * (values[i] - mean) ** 2;
	return [mean, Math.sqrt(squares)];
}

/** Solves four equations with four unknowns (Gauss-Jordan); null when they do not settle them. */
function inverse(matrix: number[][]): number[][] | null {
	const rows = matrix.map((row, index) => [...row, ...row.map((_, column) => (column === index ? 1 : 0))]);
	for (let column = 0; column < rows.length; column++) {
		let pivot = column;
		for (let row = column + 1; row < rows.length; row++) if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
		[rows[column], rows[pivot]] = [rows[pivot], rows[column]];
		const by = rows[column][column];
		if (Math.abs(by) < 1e-9) return null;
		rows[column] = rows[column].map((value) => value / by);
		for (let row = 0; row < rows.length; row++) {
			if (row === column) continue;
			const factor = rows[row][column];
			rows[row] = rows[row].map((value, index) => value - factor * rows[column][index]);
		}
	}
	return rows.map((row) => row.slice(matrix.length));
}

/** The least that a pixel's move changes a square, whichever way it goes: without the noise of single pixels. */
function detailOf(values: Float32Array, weights: Float32Array, size: number): number {
	const even = new Float32Array(values.length);
	for (let y = 2; y < size - 2; y++) {
		for (let x = 2; x < size - 2; x++) {
			let sum = 0;
			for (let v = -2; v <= 2; v++) for (let u = -2; u <= 2; u++) sum += values[(y + v) * size + x + u];
			even[y * size + x] = sum / 25;
		}
	}
	let xx = 0, yy = 0, xy = 0;
	for (let y = 3; y < size - 3; y++) {
		for (let x = 3; x < size - 3; x++) {
			const i = y * size + x;
			const right = (even[i + 1] - even[i - 1]) / 2, down = (even[i + size] - even[i - size]) / 2;
			xx += weights[i] * right * right;
			yy += weights[i] * down * down;
			xy += weights[i] * right * down;
		}
	}
	return Math.sqrt(Math.max(0, (xx + yy) / 2 - Math.hypot((xx - yy) / 2, xy)));
}

function lookAt(frame: GrayFrame, place: Place, half: number): Look | null {
	const size = half * 2 + 1;
	const values = seen(frame, place, half, new Float32Array(size * size));
	// The middle counts most: what is behind a small thing is in the corners.
	const weights = new Float32Array(size * size);
	let total = 0;
	for (let v = -half, i = 0; v <= half; v++) for (let u = -half; u <= half; u++) total += weights[i++] = Math.exp(-(u * u + v * v) / (half * half));
	for (let i = 0; i < weights.length; i++) weights[i] /= total;
	const [mean, spread] = meanAndSpread(values, weights);
	if (spread < 1) return null;

	const changes = [0, 1, 2, 3].map(() => new Float32Array(size * size));
	for (let v = -half, i = 0; v <= half; v++) {
		for (let u = -half; u <= half; u++, i++) {
			const right = (values[i + (u < half ? 1 : 0)] - values[i - (u > -half ? 1 : 0)]) / (u < half && u > -half ? 2 : 1);
			const down = (values[i + (v < half ? size : 0)] - values[i - (v > -half ? size : 0)]) / (v < half && v > -half ? 2 : 1);
			changes[0][i] = right * u + down * v;
			changes[1][i] = down * u - right * v;
			changes[2][i] = right;
			changes[3][i] = down;
		}
	}
	// Another light changes all values alike: that part of a change says nothing.
	for (const change of changes) {
		let plain = 0, same = 0;
		for (let i = 0; i < change.length; i++) {
			plain += weights[i] * change[i];
			same += weights[i] * change[i] * (values[i] - mean);
		}
		same /= spread * spread;
		for (let i = 0; i < change.length; i++) change[i] -= plain + same * (values[i] - mean);
	}
	const sums = changes.map((one) => changes.map((other) => {
		let sum = 0;
		for (let i = 0; i < one.length; i++) sum += weights[i] * one[i] * other[i];
		return sum;
	}));
	const solved = inverse(sums);
	if (!solved) return null;
	return { half, values, weights, mean, spread, changes, detail: detailOf(values, weights, size), solve: (right) => solved.map((row) => row.reduce((sum, value, index) => sum + value * right[index], 0)) as [number, number, number, number] };
}

/** Moves, grows and turns a place until what is there is as much like the look as it gets (Lucas-Kanade). */
function settle(frame: GrayFrame, look: Look, from: Place, scratch: Float32Array): Place & { score: number } {
	let { x, y, scale, turn } = from;
	const place = () => ({ x, y, scale, turn });
	for (let round = 0; round < 20; round++) {
		const now = seen(frame, place(), look.half, scratch);
		const [mean, spread] = meanAndSpread(now, look.weights);
		if (spread < 1) break;
		const gain = look.spread / spread;
		const sums = [0, 0, 0, 0];
		for (let i = 0; i < now.length; i++) {
			const off = look.weights[i] * ((now[i] - mean) * gain - (look.values[i] - look.mean));
			for (let n = 0; n < 4; n++) sums[n] += look.changes[n][i] * off;
		}
		const [growth, turned, right, down] = look.solve(sums);
		if (![growth, turned, right, down].every(Number.isFinite)) break;
		const c = Math.cos(turn) * scale, s = Math.sin(turn) * scale;
		x -= right * c - down * s;
		y -= right * s + down * c;
		scale *= Math.exp(-Math.max(-0.2, Math.min(0.2, growth)));
		turn -= Math.max(-0.2, Math.min(0.2, turned));
		if (Math.hypot(right, down) * scale < 0.005 && Math.abs(growth) * look.half < 0.01 && Math.abs(turned) * look.half < 0.01) break;
	}
	const now = seen(frame, place(), look.half, scratch);
	const [mean, spread] = meanAndSpread(now, look.weights);
	let same = 0;
	for (let i = 0; i < now.length; i++) same += look.weights[i] * (now[i] - mean) * (look.values[i] - look.mean);
	return { ...place(), score: spread < 1 ? 0 : same / (spread * look.spread) };
}

/** The frame at half its size. */
function halved({ time, data, width, height }: GrayFrame): GrayFrame {
	const w = width >> 1, h = height >> 1;
	const small = new Uint8Array(w * h);
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const i = y * 2 * width + x * 2;
			small[y * w + x] = (data[i] + data[i + 1] + data[i + width] + data[i + width + 1] + 2) >> 2;
		}
	}
	return { time, data: small, width: w, height: h };
}

/**
 * The places in a small frame most like `values` (a square of it, around its mean, `norm` long) within `reach` of
 * one, whole pixels, best first and apart from each other; of two as good, the nearer one comes first. Beyond the
 * edge of the frame its last pixels go on, as they did where `values` was taken.
 */
function search({ data, width, height }: GrayFrame, { values, norm, half }: { values: Float32Array; norm: number; half: number }, at: { x: number; y: number }, reach: number): { x: number; y: number }[] {
	const size = half * 2 + 1;
	const cx = Math.round(at.x), cy = Math.round(at.y);
	const seen: { x: number; y: number; worth: number }[] = [];
	const within = (at: number, length: number) => Math.max(0, Math.min(length - 1, at));
	for (let y = Math.max(0, cy - reach); y <= Math.min(height - 1, cy + reach); y++) {
		for (let x = Math.max(0, cx - reach); x <= Math.min(width - 1, cx + reach); x++) {
			const isWhole = x >= half && x < width - half;
			let sum = 0, squares = 0, cross = 0;
			for (let v = 0, i = 0; v < size; v++) {
				const row = within(y - half + v, height) * width;
				for (let u = 0; u < size; u++) {
					const value = data[row + (isWhole ? x - half + u : within(x - half + u, width))];
					sum += value;
					squares += value * value;
					cross += value * values[i++];
				}
			}
			const spread = Math.sqrt(Math.max(0, squares - (sum * sum) / (size * size))) * norm;
			const worth = (spread > 1e-3 ? cross / spread : 0) - (0.05 * ((x - cx) ** 2 + (y - cy) ** 2)) / (reach * reach);
			if (worth > LEAST_WORTH) seen.push({ x, y, worth });
		}
	}
	seen.sort((one, other) => other.worth - one.worth);
	const best: { x: number; y: number }[] = [];
	for (const place of seen) {
		if (best.length === CANDIDATES) break;
		if (best.every(({ x, y }) => Math.max(Math.abs(x - place.x), Math.abs(y - place.y)) > half / 2)) best.push(place);
	}
	return best;
}

/** Follows a point from the frame it was picked in through the frames after it, or before it, given one by one. */
export class FineTracker {
	private look: Look | null = null;
	private readonly scratch: Float32Array;
	/** The point now, and as it was when the look was taken. */
	private at: Place;
	private taken: Place;
	private speed = { x: 0, y: 0 };
	private lostFor = 0;
	private changedFor = 0;
	/** What the small frame had around the point when it was last found. */
	private small: { values: Float32Array; norm: number; half: number } | null = null;

	constructor(frame: GrayFrame, point: { x: number; y: number }) {
		this.at = this.taken = { ...point, scale: 1, turn: 0 };
		for (const size of SIZES) {
			const look = lookAt(frame, this.at, Math.max(6, Math.round(Math.max(frame.width, frame.height) * size)));
			if (!look || (this.look && look.detail < this.look.detail)) continue;
			this.look = look;
			if (look.detail >= LEAST_DETAIL * 2) break;
		}
		this.scratch = new Float32Array(this.look?.values.length ?? 0);
		if (this.look) this.remember(halved(frame));
	}

	/** Whether there is enough around the point to know it by. */
	get canFollow(): boolean {
		return !!this.look && this.look.detail >= LEAST_DETAIL;
	}

	private remember(small: GrayFrame): void {
		const half = this.look!.half >> 1;
		const values = seen(small, { x: (this.at.x - 0.5) / 2, y: (this.at.y - 0.5) / 2, scale: 1, turn: 0 }, half, new Float32Array((half * 2 + 1) ** 2));
		let sum = 0, squares = 0;
		for (const value of values) sum += value;
		for (let i = 0; i < values.length; i++) squares += (values[i] -= sum / values.length) ** 2;
		this.small = { values, norm: Math.sqrt(squares), half };
	}

	next(frame: GrayFrame): FinePoint {
		const small = halved(frame);
		const found = this.find(frame, small);
		if (!found) {
			this.lostFor++;
			this.speed = { x: 0, y: 0 };
			return { ...this.at, score: 0, lost: true };
		}
		// How it went last time says where to look next.
		this.speed = this.lostFor > 0 ? { x: 0, y: 0 } : { x: found.x - this.at.x, y: found.y - this.at.y };
		this.lostFor = 0;
		const { score, ...place } = found;
		this.at = place;
		// From a sure match only: not with a hand half in front of it.
		if (score >= CHANGED) this.remember(small);
		this.changedFor = score < CHANGED ? this.changedFor + 1 : 0;
		if (this.changedFor >= CHANGED_FOR) {
			const look = lookAt(frame, { x: place.x, y: place.y, scale: 1, turn: 0 }, this.look!.half);
			if (look && look.detail >= LEAST_DETAIL) {
				[this.look, this.taken, this.changedFor] = [look, place, 0];
				this.remember(small);
			}
		}
		return { ...place, score, lost: false };
	}

	/** Goes on at a place it was pointed at in a frame: at the point itself, where that is near. Null when nothing like it is there. */
	nextNear(frame: GrayFrame, place: { x: number; y: number }): FinePoint | null {
		[this.at, this.speed, this.lostFor] = [{ ...this.at, ...place }, { x: 0, y: 0 }, 4];
		const found = this.next(frame);
		return found.lost || Math.hypot(found.x - place.x, found.y - place.y) > CLICK_OFF * Math.max(frame.width, frame.height) ? null : found;
	}

	private find(frame: GrayFrame, small: GrayFrame): (Place & { score: number }) | null {
		const { look, at, taken } = this;
		if (!look || !this.small) return null;
		const reach = Math.max(3, Math.round(Math.max(small.width, small.height) * Math.min(MOST_REACH, REACH * (1 + this.lostFor / 4))));
		let best: (Place & { score: number }) | null = null;
		const slack = Math.min(2, 1 + this.lostFor / 4);
		for (const rough of search(small, this.small, { x: (at.x + this.speed.x - 0.5) / 2, y: (at.y + this.speed.y - 0.5) / 2 }, reach)) {
			// The look has the size and turn it was taken with.
			const from = { x: rough.x * 2 + 0.5, y: rough.y * 2 + 0.5, scale: at.scale / taken.scale, turn: at.turn - taken.turn };
			const { score, ...there } = settle(frame, look, from, this.scratch);
			const place = { x: there.x, y: there.y, scale: there.scale * taken.scale, turn: there.turn + taken.turn };
			const isSame = Math.hypot(place.x - from.x, place.y - from.y) < look.half / 2 &&
				Math.abs(Math.log(place.scale / at.scale)) < MOST_GROWTH * slack && Math.abs(place.turn - at.turn) < MOST_TURN * slack;
			const isInside = place.x >= 0 && place.y >= 0 && place.x < frame.width && place.y < frame.height;
			// The further it would have jumped, the surer it has to be.
			const jump = Math.hypot(place.x - at.x - this.speed.x, place.y - at.y - this.speed.y) / (reach * 2);
			const least = (this.lostFor > 0 ? ALIKE_AGAIN : ALIKE) + JUMP * Math.min(1, jump);
			if (!isSame || !isInside || score < least || (best && score <= best.score)) continue;
			best = { ...place, score };
			if (score >= SURE) break;
		}
		return best;
	}
}
