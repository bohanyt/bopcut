// A sound at another pitch, or at another speed with its pitch kept.
//
// The sound is laid out in short grains that overlap; each is moved by a few milliseconds so that its waves go on
// from those of the one before it (WSOLA: Verhelst, Hejna, "Waveform similarity based overlap-add", 1993/1991).
// Every few seconds, and where the clip begins and ends, a grain stands exactly where the clip says. From there the
// others follow. So any window can be made without all that came before it, it is the same whatever its size, and a
// clip cut in two goes on without a step.

import { between, rowOf } from "./between.js";

/** Seconds: from one grain to the next, how far one may be moved, what is compared on each side, between two fixed ones. */
const HOP = 0.02;
const REACH = 0.0125;
const LOOK = 0.01;
const FIXED = 5;
/** The last grains before a fixed one: somewhere in them those that follow and those that lead up to it meet. */
const MEET = 25;
/** The first look is at every eighth sample. */
const COARSE = 8;
/** From this speed on a sound is read here too when its pitch goes up with it: read plainly, its highest tones fold back. */
const FAST = 1.2;
/** Seconds: a silence longer than this parts a sound in two, and what the file has there is not read. */
const SILENT = 0.04;
/** A sinc in a Hann window: so many of its waves on each side, each in so many steps. */
const WAVES = 8;
const FINE = 256;
const SINC = Float64Array.from({ length: WAVES * FINE + 2 }, (_, i) => {
	const x = i / FINE;
	return x >= WAVES ? 0 : x === 0 ? 1 : (Math.sin(Math.PI * x) / (Math.PI * x)) * Math.cos((Math.PI * x) / (2 * WAVES)) ** 2;
});
/** Faster than this, only every so many samples are kept from folding. */
const MOST = 16;

const semitones = (pitch) => {
	const x = Number(pitch);
	return Number.isFinite(x) ? Math.min(12, Math.max(-12, x)) : 0;
};

/**
 * The stretches where points are heard: from and to which second of the timeline, and between which seconds of the file.
 * A clip may be a hundred times as fast where it is silent: whoever read its file there would read a lot for nothing.
 */
export function heard(points) {
	const out = [];
	for (let p = 3, next; p < points.length; p = next) {
		// A silence on a curve is many short pieces: together they are as long as they are heard to be.
		next = p;
		while (next < points.length && points[next - 2] === 0 && points[next + 1] === 0) next += 3;
		const [from, isSilent] = [points[p - 3], next > p];
		if (isSilent && points[next - 3] - from > SILENT) continue;
		if (!isSilent) next += 3;
		let last = out.at(-1);
		if (last?.to !== from) out.push((last = { from, to: from, low: Infinity, high: -Infinity }));
		last.to = points[next - 3];
		for (let i = p - 1; i < next; i += 3) [last.low, last.high] = [Math.min(last.low, points[i]), Math.max(last.high, points[i])];
	}
	return out;
}

/**
 * The same for a window of `frames` samples from `seconds` on: `first` and `count` are samples of the window, and `low` and
 * `high` are only what the window plays. Points can be those of a whole file, hours of it.
 */
export function spans(points, seconds, frames, rate) {
	const all = heard(points).map((span) => ({ ...span, ...played(points, Math.max(seconds, span.from), Math.min(seconds + frames / rate, span.to)) }));
	// Nothing is left out: the window is read as a whole. One that the sound only touches plays nothing of it.
	if (all.length === 1) return all[0].low <= all[0].high ? [{ ...all[0], first: 0, count: frames }] : [];
	return all.flatMap((span) => {
		const first = Math.max(0, Math.ceil((span.from - seconds) * rate - 1e-9));
		const count = Math.min(frames, Math.ceil((span.to - seconds) * rate - 1e-9)) - first;
		return count > 0 ? [{ ...span, first, count }] : [];
	});
}

/** Between which seconds of the file the points are from one second of the timeline to another. */
function played(points, from, to) {
	let [low, high] = [Infinity, -Infinity];
	if (from > to) return { low, high };
	for (let p = 3; p < points.length; p += 3) {
		const [a, b] = [points[p - 3], points[p]];
		if (b < from || a > to) continue;
		for (const time of [Math.max(a, from), Math.min(b, to)]) {
			const media = b > a ? points[p - 1] + ((points[p + 2] - points[p - 1]) * (time - a)) / (b - a) : points[p + 2];
			[low, high] = [Math.min(low, media), Math.max(high, media)];
		}
		if (!(b > a)) [low, high] = [Math.min(low, points[p - 1]), Math.max(high, points[p - 1])];
	}
	return { low, high };
}

export class Stretch {
	/** Whether a sound needs this at all: else it is read at the speed of its points. */
	static needed(points, { pitch = 0, keepsPitch = false } = {}) {
		if (semitones(pitch) !== 0) return true;
		for (let p = 3; p < points.length; p += 3) {
			const time = points[p] - points[p - 3];
			// A jump takes one tick of the timeline: no speed. And where it is silent nothing is needed.
			if (!(time > 1e-4) || (points[p - 2] === 0 && points[p + 1] === 0)) continue;
			const speed = Math.abs((points[p + 2] - points[p - 1]) / time);
			if (keepsPitch ? Math.abs(speed - 1) > 1e-3 : speed > FAST) return true;
		}
		return false;
	}

	#points;
	#rate;
	#keeps;
	#ratio;
	#fastest = 1;
	#parts = new Map();
	/** The stretches it is heard in, each of `count` parts from `index` on. */
	#runs = [];
	#at = 0;

	constructor({ points, rate, pitch = 0, keepsPitch = false }) {
		this.#points = points;
		this.#rate = rate;
		this.#keeps = !!keepsPitch;
		this.#ratio = 2 ** (semitones(pitch) / 12);
		let index = 0;
		for (const { from, to } of heard(points)) {
			const count = Math.max(1, Math.round((to - from) / FIXED));
			this.#runs.push({ from, to, long: (to - from) / count, count, index });
			index += count;
		}
		for (let p = 3; p < points.length; p += 3) {
			const time = points[p] - points[p - 3];
			// A jump takes one tick of the timeline: no speed.
			if (time > 1e-4 && (points[p - 2] !== 0 || points[p + 1] !== 0)) this.#fastest = Math.max(this.#fastest, this.#ratio * (this.#keeps ? 1 : Math.abs((points[p + 2] - points[p - 1]) / time)));
		}
	}

	/** Which two points a time lies between: the index of the second. */
	#between(time) {
		const points = this.#points;
		if (this.#at < 3 || points[this.#at - 3] > time) this.#at = 3;
		while (this.#at < points.length - 3 && points[this.#at] <= time) this.#at += 3;
		return this.#at;
	}

	/** The sample of the file that is heard at a time, and how fast it is read there. */
	#place(time) {
		const points = this.#points;
		let p = this.#between(time);
		// The last point of all belongs to the stretch before it.
		while (p > 3 && points[p] - points[p - 3] <= 1e-4) p -= 3;
		const long = points[p] - points[p - 3];
		const speed = long > 0 ? (points[p + 2] - points[p - 1]) / long : 1;
		const step = this.#keeps ? (speed < 0 ? -1 : 1) : speed;
		return [(points[p - 1] + (time - points[p - 3]) * speed) * this.#rate, step * this.#ratio];
	}

	/** The part between two fixed grains, and what is known of it so far. */
	#part(run, nth) {
		const index = run.index + nth;
		let part = this.#parts.get(index);
		if (part) return part;
		const { long } = run;
		const from = run.from + nth * long;
		const grains = Math.max(1, Math.round(long / HOP));
		part = { from, hop: long / grains, grains, homes: [], steps: [], ahead: [0], back: null, meet: -1 };
		for (let k = 0; k <= grains; k++) {
			// A hair inside at the end, or it would be the first of the next stretch of the clip.
			const [home, step] = this.#place(k === grains ? from + long - 1e-9 : from + k * part.hop);
			part.homes.push(home);
			part.steps.push(step);
		}
		this.#parts.set(index, part);
		if (this.#parts.size > 8) this.#parts.delete(this.#parts.keys().next().value);
		return part;
	}

	/** The parts a window touches, each with the first and the last grain that have to be known. */
	#touched(seconds, frames) {
		const out = [];
		for (const run of this.#runs) {
			const until = Math.min(run.to, seconds + frames / this.#rate);
			const { long } = run;
			if (!(long > 0) || until <= run.from || seconds >= run.to) continue;
			const first = Math.max(0, Math.floor((seconds - run.from) / long - 1e-9));
			for (let nth = first; nth < run.count && run.from + nth * long < until; nth++) {
				const part = this.#part(run, nth);
				let last = Math.min(part.grains, Math.ceil((until - part.from) / part.hop) + 1);
				if (last > part.grains - MEET) last = part.grains;
				out.push({ part, from: Math.max(0, Math.floor((seconds - part.from) / part.hop) - 1), last });
			}
		}
		return out;
	}

	/** The seconds of the file that `fill` with the same window is going to read. */
	reach(seconds, frames) {
		const [from, to] = this.#samples(this.#touched(seconds, frames));
		return [from / this.#rate, to / this.#rate];
	}

	#samples(touched) {
		let [low, high] = [Infinity, -Infinity];
		for (const { part, from, last } of touched) {
			// Grains that are known don't have to be looked for again.
			const known = part.meet >= 0 ? from : Math.min(from, part.ahead.length - 1);
			for (let k = known; k <= last; k++) {
				low = Math.min(low, part.homes[k]);
				high = Math.max(high, part.homes[k]);
			}
		}
		if (low > high) return [0, 0];
		const margin = Math.ceil((REACH + LOOK + 1.1 * this.#fastest * HOP * 1.5) * this.#rate + WAVES * Math.min(MOST, this.#fastest)) + 4 * COARSE;
		return [Math.floor(low) - margin, Math.ceil(high) + margin];
	}

	/**
	 * Writes the window: `frames` samples from `seconds` of the timeline on, with the gain of the points, silence
	 * outside them. `read(first, count, left, right)` writes samples of the file at the rate of the mix.
	 */
	fill(seconds, frames, read, left, right) {
		left.fill(0, 0, frames);
		right.fill(0, 0, frames);
		const touched = this.#touched(seconds, frames);
		if (!touched.length) return;
		const [first, end] = this.#samples(touched);
		const file = new Source(first, end - first, read);
		for (const { part, last } of touched) this.#know(part, last, file);
		for (const { part } of touched) this.#write(part, seconds, frames, file, left, right);
	}

	/** Finds how far each grain up to `last` is moved. */
	#know(part, last, file) {
		const { homes, steps, hop, grains, ahead } = part;
		const far = hop * this.#rate;
		if (part.meet >= 0) return;
		if (!this.#keeps && this.#ratio === 1) {
			// Read like a tape, every grain goes on from the one before it by itself.
			part.ahead = new Array(grains + 1).fill(0);
			part.meet = grains;
			return;
		}
		for (let k = ahead.length; k <= Math.min(last, grains - 1); k++) ahead.push(file.like(homes[k - 1] + ahead[k - 1] + steps[k - 1] * far, homes[k], this.#rate));
		if (last < grains) return;
		// From the fixed grain at the end backwards, then the place where the two rows differ least.
		const from = Math.max(0, grains - MEET);
		part.back = new Array(grains + 1).fill(0);
		for (let k = grains - 1; k > from; k--) part.back[k] = file.like(homes[k + 1] + part.back[k + 1] - steps[k + 1] * far, homes[k], this.#rate);
		let least = Infinity;
		for (let k = from; k < grains; k++) {
			const apart = file.apart(homes[k] + ahead[k], steps[k], homes[k + 1] + part.back[k + 1] - steps[k + 1] * far, steps[k + 1], far);
			if (apart < least) {
				least = apart;
				part.meet = k;
			}
		}
	}

	#write(part, seconds, frames, file, left, right) {
		const { from, hop, homes, steps, grains } = part;
		const rate = this.#rate;
		const points = this.#points;
		const moved = (k) => homes[k] + (part.meet < 0 || k <= part.meet ? part.ahead[k] : part.back[k]);
		const first = Math.max(0, Math.ceil((from - seconds) * rate - 1e-6));
		const last = Math.min(frames, Math.ceil((from + hop * grains - seconds) * rate - 1e-6));
		let grain = -1;
		let [here, next] = [0, 0];
		for (let i = first; i < last; i++) {
			const time = seconds + i / rate;
			const place = Math.max(0, (time - from) / hop);
			const k = Math.min(grains - 1, Math.floor(place + 1e-9));
			if (k !== grain) {
				grain = k;
				here = moved(k);
				next = moved(k + 1);
			}
			const share = Math.max(0, place - k);
			const p = this.#between(time);
			const gain = points[p - 2] + ((points[p + 1] - points[p - 2]) * (time - points[p - 3])) / (points[p] - points[p - 3]);
			if (gain === 0) continue;
			// The two halves of a raised cosine: together they are 1 everywhere.
			const comes = 0.5 - 0.5 * Math.cos(Math.PI * share);
			const a = here + steps[k] * share * hop * rate;
			const b = next + steps[k + 1] * (share - 1) * hop * rate;
			left[i] = gain * ((1 - comes) * file.read(file.left, a, steps[k]) + comes * file.read(file.left, b, steps[k + 1]));
			right[i] = gain * ((1 - comes) * file.read(file.right, a, steps[k]) + comes * file.read(file.right, b, steps[k + 1]));
		}
	}
}

/** A piece of the file, and how alike two places of it are. */
class Source {
	constructor(first, count, read) {
		// On a grid of the file, so that the coarse look sees the same whichever piece it has.
		this.first = Math.floor(first / COARSE) * COARSE;
		this.count = Math.ceil((first + count - this.first) / COARSE) * COARSE;
		this.left = new Float32Array(this.count);
		this.right = new Float32Array(this.count);
		read(this.first, this.count, this.left, this.right);
		this.both = new Float32Array(this.count);
		this.coarse = new Float32Array(this.count / COARSE);
		for (let i = 0; i < this.count; i++) {
			this.both[i] = this.left[i] + this.right[i];
			this.coarse[(i / COARSE) | 0] += this.both[i] / COARSE;
		}
	}

	/** Between samples, the curve through the four around it. */
	at(data, place) {
		const from = place - this.first;
		const i = Math.floor(from);
		if (i < 1 || i + 2 >= data.length) return 0;
		const t = from - i;
		const [a, b, c, d] = [data[i - 1], data[i], data[i + 1], data[i + 2]];
		if (t < 1e-6) return b;
		// Lagrange's cubic.
		return b + t * ((-2 * a - 3 * b + 6 * c - d) / 6 + t * ((a - 2 * b + c) / 2 + (t * (d - a + 3 * (b - c))) / 6));
	}

	/** A sample of a sound that is read at a speed: tones that would then lie beyond what the mix can hold are left out. */
	read(data, place, speed) {
		const every = Math.min(MOST, Math.abs(speed));
		const from = place - this.first;
		if (every <= 1) {
			const whole = Math.floor(from);
			const { half, shares } = between(1);
			const [first, row] = [whole - half + 1, rowOf(from - whole, half)];
			if (from - whole < 1e-6 || first < 0 || first + 2 * half > data.length) return this.at(data, place);
			let sum = 0;
			for (let k = 0; k < 2 * half; k++) sum += data[first + k] * shares[row + k];
			return sum;
		}
		const wide = WAVES * every;
		const last = Math.min(data.length - 1, Math.floor(from + wide));
		let [sum, all] = [0, 0];
		for (let i = Math.max(0, Math.ceil(from - wide)); i <= last; i++) {
			const at = (Math.abs(i - from) / every) * FINE;
			const step = at | 0;
			const share = SINC[step] + (SINC[step + 1] - SINC[step]) * (at - step);
			sum += data[i] * share;
			all += share;
		}
		return all ? sum / all : 0;
	}

	/** How far to move away from `home` to find what the file has around `wanted`, in samples. */
	like(wanted, home, rate) {
		const { first, both, coarse } = this;
		const far = Math.round((REACH * rate) / COARSE);
		const look = Math.round((LOOK * rate) / COARSE);
		// First on the coarse grid: the best of all places there.
		const goal = Math.round((wanted - first) / COARSE);
		const start = Math.round((home - first) / COARSE);
		let best = 0;
		let most = -Infinity;
		for (let j = -far; j <= far; j++) {
			// Of two that are as good, the nearer one.
			const score = alike(coarse, goal, start + j, look, 1) - 0.02 * Math.abs(j / far);
			if (score > most) {
				most = score;
				best = j;
			}
		}
		// Then around it on every sample, and between them by the top of a parabola.
		const exact = Math.round(wanted) - first;
		const middle = exact + (start + best - goal) * COARSE;
		const wide = COARSE + 2;
		const scores = new Float64Array(2 * wide + 1);
		let top = wide;
		for (let j = 0; j <= 2 * wide; j++) {
			scores[j] = alike(both, exact, middle + j - wide, look * COARSE, 2);
			if (scores[j] > scores[top]) top = j;
		}
		let part = 0;
		if (top > 0 && top < 2 * wide) {
			const [a, b, c] = [scores[top - 1], scores[top], scores[top + 1]];
			const bend = a - 2 * b + c;
			if (bend < 0) part = (0.5 * (a - c)) / bend;
		}
		return middle + top - wide + part - exact + wanted - home;
	}

	/** How much two grains differ where one leaves and the other comes in. */
	apart(a, stepA, b, stepB, far) {
		let sum = 0;
		for (let u = 0; u <= 1; u += 1 / 128) sum += (this.at(this.both, a + stepA * u * far) - this.at(this.both, b + stepB * u * far)) ** 2;
		return sum;
	}
}

/** From 1 for two places with the same waves to -1 for opposite ones; 0 where it is silent. */
function alike(data, a, b, look, step) {
	let [both, one, other] = [0, 0, 0];
	for (let u = -look; u <= look; u += step) {
		const x = data[a + u];
		const y = data[b + u];
		both += x * y;
		one += x * x;
		other += y * y;
	}
	return both / Math.sqrt(one * other + 1e-12);
}
