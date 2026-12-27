/**
 * Follows one point (a nose) through a run of small grey frames, the way the earlier nose tracker
 * did: a patch around the point in the first frame is looked for near its last place in every next
 * frame (normalised cross-correlation), so lighting changes do not throw it off. A place further off has
 * to look more alike, and what it looks for keeps a share of the first frame's look: a plain drawn face has
 * two eyes that look the same, and a nose must not wander off to one of them. Where the best match is weak
 * (a hand in front, a cut) the point holds its last place and the sample is marked lost. A face that left
 * the picture or moved too fast is looked for in the whole picture, by all of the face (FaceFinder).
 */

/** One frame of grey values (0–255), row by row, at `time` seconds into the clip. */
export interface GrayFrame {
	time: number;
	width: number;
	height: number;
	data: Uint8Array | Uint8ClampedArray | Float32Array;
}

export interface TrackSample {
	time: number;
	x: number;
	y: number;
	/** The match's correlation, −1 to 1. */
	score: number;
	/** No good match: the point stayed where it was. */
	lost: boolean;
	/** The face was found again somewhere else than in the sample before: there is no way between the two. */
	apart?: true;
}

export interface TrackOptions {
	/** Half the patch's side, in frame pixels. */
	patch?: number;
	/** How far from its last place the point is looked for, in frame pixels. */
	search?: number;
	/** The weakest correlation still taken as the point. */
	minScore?: number;
	/** How much of a confident match goes into the patch (it follows slow changes of the face). */
	adapt?: number;
	/** How much of the first frame's look the patch keeps for good, 0 to 1. */
	keep?: number;
	/** How much more alike a place as far off as `search` has to look than the last place. */
	jump?: number;
}

const DEFAULTS: Required<TrackOptions> = { patch: 6, search: 12, minScore: 0.5, adapt: 0.1, keep: 0.5, jump: 0.3 };

type Patch = { values: Float32Array; mean: number; norm: number; size: number };

/** The patch around (cx, cy); past the frame's edge its last pixels go on, so a face in a corner can be followed. */
function readPatch(frame: GrayFrame, cx: number, cy: number, half: number): Patch | null {
	const size = half * 2 + 1, right = frame.width - 1, bottom = frame.height - 1;
	if (cx < 0 || cy < 0 || cx > right || cy > bottom) return null;
	const values = new Float32Array(size * size);
	let sum = 0;
	for (let y = 0; y < size; y++) {
		const row = Math.min(bottom, Math.max(0, cy - half + y)) * frame.width;
		for (let x = 0; x < size; x++) {
			const value = frame.data[row + Math.min(right, Math.max(0, cx - half + x))];
			values[y * size + x] = value;
			sum += value;
		}
	}
	const mean = sum / values.length;
	let squares = 0;
	for (let i = 0; i < values.length; i++) {
		values[i] -= mean;
		squares += values[i] * values[i];
	}
	return { values, mean, norm: Math.sqrt(squares), size };
}

/** Correlation of the patch with the frame around (cx, cy); null outside the frame. */
function correlate(frame: GrayFrame, template: Patch, cx: number, cy: number): number | null {
	const half = (template.size - 1) / 2;
	if (cx - half < 0 || cy - half < 0 || cx + half >= frame.width || cy + half >= frame.height) {
		const there = readPatch(frame, cx, cy, half);
		if (!there) return null;
		let cross = 0;
		for (let i = 0; i < there.values.length; i++) cross += there.values[i] * template.values[i];
		return there.norm * template.norm > 1e-6 ? cross / (there.norm * template.norm) : 0;
	}
	let sum = 0;
	for (let y = 0; y < template.size; y++) {
		const row = (cy - half + y) * frame.width + cx - half;
		for (let x = 0; x < template.size; x++) sum += frame.data[row + x];
	}
	const mean = sum / (template.size * template.size);
	let cross = 0, squares = 0;
	for (let y = 0; y < template.size; y++) {
		const row = (cy - half + y) * frame.width + cx - half;
		for (let x = 0; x < template.size; x++) {
			const value = frame.data[row + x] - mean;
			cross += value * template.values[y * template.size + x];
			squares += value * value;
		}
	}
	const denominator = Math.sqrt(squares) * template.norm;
	// A flat patch (no texture) matches nothing.
	return denominator > 1e-6 ? cross / denominator : 0;
}

/** Half the side of what is known of the face, against the patch around the nose: eyes, hair and chin. */
const FACE = 2.5;
/** The face is looked at in every so many pixels, and looked for in steps of so many. */
const FACE_PIXELS = 4, FACE_STEPS = 3;
/** From this on it is the face; on real recordings other places stay under 0.5. */
const IS_FACE = 0.58;
/** While the face stays away, it is looked for in every so many frames: the whole picture takes longer than the rest together. */
const GONE_EVERY = 3;
/** After so much work (ms) the page gets a turn. */
const TURN = 50;
/** With a match for the nose this good, the face is not looked for elsewhere: a turned head is not left for another face. */
const SURE_NOSE = 0.75;
/** With a match for the nose, the face is only looked for elsewhere when it is less alike than this where the nose is. */
const NO_FACE = 0.45;
/** How much more alike another place has to be than where the point is: around a face that turns, the best match is near it. */
const MORE_ALIKE = 0.15;
/** How alike the nose itself has to be there: what stands still behind a small face looks the same without it. */
const NOSE_TOO = 0.45;

/**
 * Finds the face again anywhere in the picture. The nose alone is too small to be told from the rest of a picture;
 * all of the face as it was in the first frame is not.
 */
class FaceFinder {
	private readonly half: number;
	private readonly offsets: { x: number; y: number }[] = [];
	private readonly face: Float32Array;
	private wide = new Float32Array(0);

	constructor(start: GrayFrame, x: number, y: number, private readonly nose: Patch) {
		this.half = FACE_PIXELS * Math.round((((nose.size - 1) / 2) * FACE) / FACE_PIXELS);
		for (let dy = -this.half; dy <= this.half; dy += FACE_PIXELS) for (let dx = -this.half; dx <= this.half; dx += FACE_PIXELS) this.offsets.push({ x: dx, y: dy });
		this.face = new Float32Array(this.offsets.length);
		const wide = this.widened(start);
		for (const [i, offset] of this.offsets.entries()) this.face[i] = wide.data[(y + this.half + offset.y) * wide.width + x + this.half + offset.x];
		const mean = this.face.reduce((sum, value) => sum + value, 0) / this.face.length;
		const norm = Math.hypot(...this.face.map((value) => value - mean));
		for (let i = 0; i < this.face.length; i++) this.face[i] = norm > 1e-6 ? (this.face[i] - mean) / norm : 0;
	}

	/** The frame with its last pixels going on past its edges: a facecam often cuts the face off. */
	private widened({ width, height, data }: GrayFrame): { width: number; data: Float32Array } {
		const wide = width + 2 * this.half, size = wide * (height + 2 * this.half);
		if (this.wide.length !== size) this.wide = new Float32Array(size);
		const result = this.wide;
		for (let y = 0, i = 0; y < height + 2 * this.half; y++) {
			const row = Math.min(height - 1, Math.max(0, y - this.half)) * width;
			for (let x = 0; x < wide; x++, i++) result[i] = data[row + Math.min(width - 1, Math.max(0, x - this.half))];
		}
		return { width: wide, data: result };
	}

	/** The most alike place from (left, top) to (right, bottom). */
	private best(wide: { width: number; data: Float32Array }, places: number[], [left, top, right, bottom]: number[]) {
		let score = -1, x = left, y = top;
		const look = (fromX: number, fromY: number, toX: number, toY: number, step: number) => {
			for (let cy = fromY; cy <= toY; cy += step) for (let cx = fromX; cx <= toX; cx += step) {
				const at = (cy + this.half) * wide.width + cx + this.half;
				let sum = 0, squares = 0, cross = 0;
				for (let i = 0; i < places.length; i++) {
					const value = wide.data[at + places[i]];
					sum += value;
					squares += value * value;
					cross += value * this.face[i];
				}
				const spread = squares - (sum * sum) / places.length;
				const alike = spread > 1 ? cross / Math.sqrt(spread) : 0;
				if (alike > score) [score, x, y] = [alike, cx, cy];
			}
		};
		look(left, top, right, bottom, FACE_STEPS);
		// Between the steps.
		const beside = FACE_STEPS - 1;
		look(Math.max(left, x - beside), Math.max(top, y - beside), Math.min(right, x + beside), Math.min(bottom, y + beside), 1);
		return { score, x, y };
	}

	/** Where the nose is when the face is clearly somewhere else than within `near` pixels of (x, y), where `found` tells that a nose is; null otherwise. */
	elsewhere(frame: GrayFrame, x: number, y: number, near: number, found: boolean): { x: number; y: number; score: number } | null {
		const wide = this.widened(frame), places = this.offsets.map((offset) => offset.y * wide.width + offset.x);
		const { width, height } = frame, within = (value: number, most: number) => Math.min(most, Math.max(0, value));
		const here = this.best(wide, places, [within(x - near, width - 1), within(y - near, height - 1), within(x + near, width - 1), within(y + near, height - 1)]);
		if (here.score >= (found ? NO_FACE : IS_FACE)) return null;
		const there = this.best(wide, places, [0, 0, width - 1, height - 1]);
		if (there.score < IS_FACE || there.score < here.score + MORE_ALIKE || Math.max(Math.abs(there.x - x), Math.abs(there.y - y)) <= near) return null;
		let score = -1, noseX = there.x, noseY = there.y;
		const reach = 2 * FACE_STEPS;
		for (let cy = there.y - reach; cy <= there.y + reach; cy++) {
			for (let cx = there.x - reach; cx <= there.x + reach; cx++) {
				const alike = correlate(frame, this.nose, cx, cy);
				if (alike !== null && alike > score) [score, noseX, noseY] = [alike, cx, cy];
			}
		}
		return score >= NOSE_TOO ? { x: noseX, y: noseY, score } : null;
	}
}

/**
 * How much detail the patch around a point has (the standard deviation of its grey values): a flat
 * patch (a wall, a colour bar) cannot be followed.
 */
export function patchDetail({ frame, x, y, half = DEFAULTS.patch }: { frame: GrayFrame; x: number; y: number; half?: number }): number {
	const patch = readPatch(frame, Math.round(x), Math.round(y), half);
	return patch ? patch.norm / Math.sqrt(patch.values.length) : 0;
}

/** Tracks from `seed` (in `frames[seed.index]`) forwards and backwards; one sample per frame, in time order. */
export async function trackPoint({ frames, seed, options = {}, signal }: {
	frames: GrayFrame[];
	seed: { index: number; x: number; y: number };
	options?: TrackOptions;
	signal?: AbortSignal;
}): Promise<TrackSample[]> {
	const { patch, search, minScore, adapt, keep, jump } = { ...DEFAULTS, ...options };
	const start = frames[seed.index];
	const seedX = Math.round(seed.x), seedY = Math.round(seed.y);
	const first = start && readPatch(start, seedX, seedY, patch);
	if (!first) return frames.map(({ time }) => ({ time, x: seed.x, y: seed.y, score: 0, lost: true }));

	// The nearest places first: once one is alike enough, those further off cannot make up for their distance.
	const places: { dx: number; dy: number; far: number }[] = [];
	for (let dy = -search; dy <= search; dy++) {
		for (let dx = -search; dx <= search; dx++) places.push({ dx, dy, far: (jump * Math.hypot(dx, dy)) / Math.max(1, search) });
	}
	places.sort((a, b) => a.far - b.far);
	/** What is looked for: the first look and how it looks now, each at the same strength. */
	const mixed = (now: Patch): Patch => {
		const values = now.values.map((value, i) => (first.norm > 0 ? (keep * first.values[i]) / first.norm : 0) + (now.norm > 0 ? ((1 - keep) * value) / now.norm : 0));
		return { ...now, values, norm: 1 };
	};

	const finder = new FaceFinder(start, seedX, seedY, first), apart = new Set<number>();
	const samples: TrackSample[] = new Array(frames.length);
	samples[seed.index] = { time: start.time, x: seedX, y: seedY, score: 1, lost: false };
	let turn = performance.now();
	const run = async (step: 1 | -1) => {
		let template = { ...first, values: first.values.slice() };
		let x = seedX, y = seedY, gone = 0;
		for (let index = seed.index + step; index >= 0 && index < frames.length; index += step) {
			if (performance.now() - turn > TURN) {
				await new Promise((resolve) => setTimeout(resolve));
				signal?.throwIfAborted();
				turn = performance.now();
			}
			const frame = frames[index];
			const look = mixed(template);
			let best = -Infinity, worth = -Infinity, bestX = x, bestY = y;
			// Every pixel of the search square: a sharp patch's peak is one pixel wide, so a coarser step misses it.
			for (const { dx, dy, far } of places) {
				if (1 - far <= worth) break;
				const score = correlate(frame, look, x + dx, y + dy);
				if (score !== null && score - far > worth) [worth, best, bestX, bestY] = [score - far, score, x + dx, y + dy];
			}
			const near = best >= minScore;
			const again = best >= SURE_NOSE || (!near && gone % GONE_EVERY) ? null : finder.elsewhere(frame, near ? bestX : x, near ? bestY : y, search, near);
			if (again) {
				[best, bestX, bestY] = [Math.max(minScore, again.score), again.x, again.y];
				template = { ...first, values: first.values.slice() };
				// In time order; backwards the way ends at the sample that comes after.
				if (step === 1) apart.add(index);
				else apart.add(index + 1);
			}
			const found = best >= minScore;
			gone = found ? 0 : gone + 1;
			if (found) {
				[x, y] = [bestX, bestY];
				const current = readPatch(frame, x, y, patch);
				if (current && adapt > 0) {
					let squares = 0;
					for (let i = 0; i < template.values.length; i++) {
						template.values[i] = template.values[i] * (1 - adapt) + current.values[i] * adapt;
						squares += template.values[i] * template.values[i];
					}
					template.norm = Math.sqrt(squares);
				}
			}
			samples[index] = { time: frame.time, x, y, score: Number.isFinite(best) ? best : 0, lost: !found };
		}
	};
	await run(1);
	await run(-1);
	for (const index of apart) if (samples[index]) samples[index].apart = true;
	return samples;
}

/**
 * Smooths a track over a window of `radius` samples on each side, leaving lost samples out of the
 * average, so a jittery match does not make the picture shake. A place found apart from the one before is not mixed with it.
 */
export function smoothTrack(samples: TrackSample[], radius = 2): TrackSample[] {
	return samples.map((sample, index) => {
		let x = 0, y = 0, weight = 0;
		let from = 0, to = 0;
		while (from > -radius && samples[index + from] && !samples[index + from].apart) from--;
		while (to < radius && samples[index + to + 1] && !samples[index + to + 1].apart) to++;
		for (let offset = from; offset <= to; offset++) {
			const other = samples[index + offset];
			if (!other || other.lost) continue;
			const w = radius + 1 - Math.abs(offset);
			x += other.x * w;
			y += other.y * w;
			weight += w;
		}
		return weight > 0 ? { ...sample, x: x / weight, y: y / weight } : sample;
	});
}

/**
 * The fewest samples whose straight lines stay within `tolerance` of the track (Ramer–Douglas–Peucker
 * on x and y against time): the keyframes of the path. The first and last samples are always kept.
 */
export function simplifyTrack(samples: TrackSample[], tolerance: number): TrackSample[] {
	if (samples.length <= 2) return samples.slice();
	const keep = new Uint8Array(samples.length);
	keep[0] = keep[samples.length - 1] = 1;
	const stack: [number, number][] = [[0, samples.length - 1]];
	while (stack.length) {
		const [from, to] = stack.pop()!;
		const a = samples[from], b = samples[to];
		const span = b.time - a.time || 1;
		let worst = -1, worstIndex = -1;
		for (let index = from + 1; index < to; index++) {
			const sample = samples[index];
			const t = (sample.time - a.time) / span;
			const error = Math.hypot(sample.x - (a.x + (b.x - a.x) * t), sample.y - (a.y + (b.y - a.y) * t));
			if (error > worst) [worst, worstIndex] = [error, index];
		}
		if (worst > tolerance) {
			keep[worstIndex] = 1;
			stack.push([from, worstIndex], [worstIndex, to]);
		}
	}
	return samples.filter((_, index) => keep[index]);
}
