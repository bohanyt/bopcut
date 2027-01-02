// The mix of an export as loud as it is asked for: heard once from end to end, then one gain for all of it, and where
// that would go over the ceiling, a limiter that sees each peak before it comes.
//
//   const mix = await leveled(mix, { seconds, loudness: -14, ceiling: -1 });
//   for await (const piece of mix.render(0, seconds)) …

import { BETWEEN, Loudness, REACH } from "../sound/loudness.js";

/** The limiter begins to turn down so many seconds before a peak, and has let go again after about so many. */
const BEFORE = 0.005;
const AFTER = 0.1;
/** No mix is made louder than by this: what is left to hear then is the noise of a room. */
const MOST = 40;

/**
 * Turns a sound up or down by `gain` and lets nothing over `ceiling`, both as factors: neither a sample nor the
 * sound between two of them. What it holds back comes with the next piece, the last of it with `end`.
 */
export class Ceiling {
	/** The least factor the limiter had to take. */
	least = 1;
	#gain;
	#ceiling;
	#wait;
	#back;
	/** What came and has not gone out: both sides, and how much each sample must be turned down. */
	#held = [new Float32Array(0), new Float32Array(0)];
	#tail = [new Float32Array(2 * REACH), new Float32Array(2 * REACH)];
	/** The factors the mean is taken of: a ring of `#wait` numbers, and their sum. */
	#ring;
	#at = 0;
	#sum;
	#now = 1;
	#isBegun = false;

	constructor(rate, gain, ceiling) {
		this.#gain = gain;
		// A hair below: what is between the quarters of a sample is not looked at.
		this.#ceiling = ceiling * 0.995;
		this.#wait = Math.max(1, Math.round(BEFORE * rate));
		this.#back = Math.exp(-1 / ((AFTER / 3) * rate));
		this.#ring = new Float64Array(this.#wait).fill(1);
		this.#sum = this.#wait;
	}

	/** `[left, right]` of what is ready now. */
	push(left, right) {
		const [a, b] = this.#held;
		const join = (old, more) => {
			const all = new Float32Array(old.length + more.length);
			all.set(old);
			for (let i = 0; i < more.length; i++) all[old.length + i] = more[i] * this.#gain;
			return all;
		};
		this.#held = [join(a, left), join(b, right)];
		return this.#go(this.#held[0].length - this.#wait - REACH);
	}

	/** The rest. */
	end() {
		const count = this.#held[0].length;
		const none = new Float32Array(this.#wait + REACH);
		this.#held = this.#held.map((side) => {
			const all = new Float32Array(count + none.length);
			all.set(side);
			return all;
		});
		return this.#go(count);
	}

	#go(count) {
		if (count <= 0) return [new Float32Array(0), new Float32Array(0)];
		const seen = count + this.#wait;
		const top = this.#peaks(seen);
		const need = top.map((x) => (x > this.#ceiling ? this.#ceiling / x : 1));
		// The least of the factors from each sample to `#wait` after it, with a list whose first is always the least.
		const out = [new Float32Array(count), new Float32Array(count)];
		const list = new Int32Array(seen);
		let [first, last] = [0, 0];
		const take = (i) => {
			while (last > first && need[list[last - 1]] >= need[i]) last--;
			list[last++] = i;
		};
		for (let i = 0; i < this.#wait; i++) take(i);
		if (!this.#isBegun) {
			// There was nothing before the first sample: it begins as far down as a peak close behind it needs.
			this.#isBegun = true;
			this.#now = need[list[first]];
			this.#ring.fill(this.#now);
			this.#sum = this.#now * this.#wait;
		}
		for (let i = 0; i < count; i++) {
			take(i + this.#wait);
			while (list[first] < i) first++;
			// Down at once, up again slowly; the mean of the last ones makes both smooth and is down in time.
			this.#now = Math.min(need[list[first]], 1 - (1 - this.#now) * this.#back);
			if (this.#now > 1 - 1e-7) this.#now = 1;
			this.#sum += this.#now - this.#ring[this.#at];
			this.#ring[this.#at] = this.#now;
			this.#at = (this.#at + 1) % this.#wait;
			// Once around, the sum is made anew: what rounding left in it is gone.
			if (this.#at === 0) this.#sum = this.#ring.reduce((sum, x) => sum + x, 0);
			const factor = Math.min(1, this.#sum / this.#wait);
			if (factor < this.least) this.least = factor;
			out[0][i] = this.#held[0][i] * factor;
			out[1][i] = this.#held[1][i] * factor;
		}
		for (let side = 0; side < 2; side++) {
			const held = this.#held[side];
			const tail = new Float32Array(2 * REACH);
			for (let k = 0; k < tail.length; k++) {
				const from = count - tail.length + k;
				tail[k] = from >= 0 ? held[from] : this.#tail[side][tail.length + from];
			}
			this.#tail[side] = tail;
			this.#held[side] = held.slice(count);
		}
		return out;
	}

	/** How high the sound gets at each sample and beside it, the louder of both sides. */
	#peaks(count) {
		const out = new Float32Array(count);
		for (let side = 0; side < 2; side++) {
			const held = this.#held[side];
			const tail = this.#tail[side];
			const before = tail.length;
			const all = new Float32Array(before + held.length);
			all.set(tail);
			all.set(held, before);
			for (let i = 0; i < count; i++) out[i] = Math.max(out[i], Math.abs(held[i]));
			// Between samples it can be higher than they are, but not three times: quiet stretches are passed over.
			const size = 64;
			for (let from = -1; from < count; from += size) {
				const to = Math.min(count, from + size);
				let loudest = 0;
				for (let i = Math.max(0, before + from - REACH); i < Math.min(all.length, before + to + REACH + 1); i++) loudest = Math.max(loudest, Math.abs(all[i]));
				if (loudest * 3 <= this.#ceiling) continue;
				for (let i = from; i < to; i++) {
					let high = 0;
					for (const taps of BETWEEN) {
						let sum = 0;
						for (let k = 0; k < 2 * REACH; k++) sum += taps[k] * (all[before + i - REACH + 1 + k] ?? 0);
						high = Math.max(high, Math.abs(sum));
					}
					if (i >= 0 && high > out[i]) out[i] = high;
					if (i + 1 < count && high > out[i + 1]) out[i + 1] = high;
				}
			}
		}
		return out;
	}
}

const factor = (db) => 10 ** (db / 20);
const said = (x) => String(Number(x.toFixed(1)));

/** A piece a second at a time, and between them the page gets a moment for itself. */
async function* slices(piece) {
	const [left, right] = [piece.getChannelData(0), piece.getChannelData(1)];
	for (let at = 0; at < left.length; at += piece.sampleRate) {
		yield [left.subarray(at, at + piece.sampleRate), right.subarray(at, at + piece.sampleRate)];
		await (globalThis.scheduler?.yield?.() ?? new Promise((done) => setTimeout(done)));
	}
}

/**
 * A mix like `mix` that is `loudness` LUFS loud (null: as it is) with no peak above `ceiling` decibels, for `seconds` from its start.
 * `level` says what became of it once it was rendered: `{ was, gain, lufs, peak }`, or null for silence and where nobody wants it (`tells`). `notes`: a
 * list that is told in plain words when it could not get as loud as it should.
 */
export async function leveled(mix, { seconds, loudness = null, ceiling = -1, signal = null, progress = null, notes = [], tells = true }) {
	if (loudness !== null && (!Number.isFinite(loudness) || loudness > 0 || loudness < -70)) throw Error("How loud a film is to be is a number of LUFS from -70 to 0, such as -14.");
	if (!Number.isFinite(ceiling) || ceiling > 0 || ceiling < -40) throw Error("The highest peak is a number of decibels from -40 to 0, such as -1.");
	let was = null;
	if (loudness !== null) {
		const before = new Loudness(mix.rate);
		for await (const piece of mix.render(0, seconds, { signal, progress })) for await (const [left, right] of slices(piece)) before.add(left, right);
		if (signal?.aborted) throw signal.reason;
		was = before.result();
	}
	const out = { rate: mix.rate, level: null };
	const gain = was ? Math.min(MOST, loudness - was.lufs) : 0;
	out.render = async function* (from, to, more = {}) {
		const after = tells ? new Loudness(mix.rate) : null;
		const limiter = new Ceiling(mix.rate, factor(gain), factor(ceiling));
		const made = ([left, right]) => {
			after?.add(left, right);
			const piece = new AudioBuffer({ numberOfChannels: 2, length: left.length, sampleRate: mix.rate });
			piece.copyToChannel(left, 0);
			piece.copyToChannel(right, 1);
			return piece;
		};
		for await (const piece of mix.render(from, to, more))
			for await (const [left, right] of slices(piece)) {
				const ready = limiter.push(left, right);
				if (ready[0].length) yield made(ready);
			}
		const rest = limiter.end();
		if (rest[0].length) yield made(rest);
		const now = after?.result();
		out.level = now ? { was: was?.lufs ?? null, gain, lufs: now.lufs, peak: now.peak } : null;
		if (now && loudness !== null && loudness - now.lufs > 1) notes.push(`The sound is ${said(now.lufs)} LUFS loud, not ${said(loudness)}: its peaks stand so far above the rest that more is not possible under ${said(ceiling)} dB.`);
	};
	return out;
}
