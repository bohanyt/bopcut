// How loud a sound is, after ITU-R BS.1770-4: integrated loudness in LUFS and the true peak in decibels.

/**
 * The two filters that weigh a sound as ears do: a shelf for the head and a high pass. The standard has their
 * numbers for 48,000 samples a second; for other rates they are made again from what these stand for (De Man:
 * "Evaluation of implementations of the EBU R128 loudness measurement", 2018).
 */
export function weighting(rate) {
	const filter = (hz, q, top, middle, bottom) => {
		const k = Math.tan((Math.PI * hz) / rate);
		const whole = 1 + k / q + k * k;
		const [a, b, c] = [top, (middle * k) / q, bottom * k * k];
		return [(a + b + c) / whole, (2 * (c - a)) / whole, (a - b + c) / whole, (2 * (k * k - 1)) / whole, (1 - k / q + k * k) / whole];
	};
	const high = 10 ** (3.999843853973347 / 20);
	const shelf = filter(1681.974450955533, 0.7071752369554196, high, high ** 0.4996667741545416, 1);
	const pass = filter(38.13547087602444, 0.5003270373238773, 1, 0, 0);
	// The standard writes the high pass with 1, -2, 1.
	return [shelf, [1, -2, 1, pass[3], pass[4]]];
}

/** A sinc in a Hann window: the sound between two samples, at a quarter, a half and three quarters of the way. */
export const REACH = 12;
export const BETWEEN = [0.25, 0.5, 0.75].map((share) => {
	const taps = Array.from({ length: 2 * REACH }, (_, i) => {
		const off = i - REACH + 1 - share;
		return (Math.sin(Math.PI * off) / (Math.PI * off)) * Math.cos((Math.PI * off) / (2 * REACH + 1)) ** 2;
	});
	const sum = taps.reduce((a, b) => a + b, 0);
	return Float64Array.from(taps, (x) => x / sum);
});

const loud = (power) => -0.691 + 10 * Math.log10(power);
/** Quieter blocks are no sound at all. */
const SILENT = -70;
/** Tenths of a second in what a meter calls short: three seconds. */
const SHORT = 30;
/** What the running measure counts blocks in: tenths of a LU, from `SILENT` to 20 above full. */
const BINS = 900;

export class Loudness {
	#shapes;
	#held = [new Float64Array(4), new Float64Array(4)];
	/** A tenth of a second; four in a row are a block. */
	#step;
	#inStep = 0;
	#power = 0;
	#steps = [0, 0, 0, 0];
	/** The last three seconds of steps, and which comes next. */
	#lately = new Float64Array(SHORT);
	#next = 0;
	#blocks = [];
	/** How many blocks have each loudness, and their power together: what `whole` needs, however long it goes on. */
	#many = new Uint32Array(BINS);
	#powers = new Float64Array(BINS);
	#count = 0;
	#peak = 0;
	#kept = [new Float32Array(2 * REACH), new Float32Array(2 * REACH)];

	constructor(rate) {
		this.#shapes = weighting(rate);
		this.#step = Math.round(rate / 10);
	}

	/** The next samples. A sound of one channel is heard from both sides. */
	add(left, right = left) {
		this.#highest(0, left);
		if (right !== left) this.#highest(1, right);
		const [[a0, a1, a2, c1, c2], [, , , d1, d2]] = this.#shapes;
		let at = 0;
		while (at < left.length) {
			const end = Math.min(left.length, at + this.#step - this.#inStep);
			for (let side = 0; side < (right === left ? 1 : 2); side++) {
				const data = side ? right : left;
				let [s1, s2, t1, t2] = this.#held[side];
				let sum = 0;
				for (let i = at; i < end; i++) {
					const x = data[i];
					const y = a0 * x + s1;
					s1 = a1 * x - c1 * y + s2;
					s2 = a2 * x - c2 * y;
					const z = y + t1;
					t1 = -2 * y - d1 * z + t2;
					t2 = y - d2 * z;
					sum += z * z;
				}
				this.#held[side].set([s1, s2, t1, t2]);
				this.#power += right === left ? 2 * sum : sum;
			}
			this.#inStep += end - at;
			this.#count += end - at;
			at = end;
			if (this.#inStep === this.#step) {
				this.#steps.shift();
				this.#steps.push(this.#power / this.#step);
				this.#lately[this.#next++ % SHORT] = this.#power / this.#step;
				this.#power = 0;
				this.#inStep = 0;
				if (this.#count >= 4 * this.#step) this.#block(this.#steps.reduce((a, b) => a + b, 0) / 4);
			}
		}
	}

	#block(power) {
		this.#blocks.push(power);
		if (!(power > 0) || loud(power) <= SILENT) return;
		const bin = Math.min(BINS - 1, Math.floor((loud(power) - SILENT) * 10));
		this.#many[bin]++;
		this.#powers[bin] += power;
	}

	/** The highest the sound gets, also between its samples. */
	#highest(side, data) {
		const kept = this.#kept[side];
		const size = 128;
		const piece = new Float32Array(size + 2 * REACH);
		for (let from = 0; from < data.length; from += size) {
			const count = Math.min(size, data.length - from);
			piece.set(kept);
			piece.set(data.subarray(from, from + count), 2 * REACH);
			let top = 0;
			for (let i = 0; i < count + 2 * REACH; i++) top = Math.max(top, Math.abs(piece[i]));
			// Between samples it can be higher than they are, but not three times.
			if (top * 3 > this.#peak) {
				this.#peak = Math.max(this.#peak, top);
				for (const taps of BETWEEN)
					for (let i = 1; i <= count; i++) {
						let sum = 0;
						for (let k = 0; k < 2 * REACH; k++) sum += taps[k] * piece[i + k];
						if (sum > this.#peak) this.#peak = sum;
						else if (-sum > this.#peak) this.#peak = -sum;
					}
			}
			kept.set(piece.subarray(count, count + 2 * REACH));
		}
	}

	/** The loudness of the last 0.4 seconds, for a meter, or null when they are silent. */
	get now() {
		const power = this.#steps.reduce((a, b) => a + b, 0) / 4;
		return power > 0 && loud(power) > SILENT ? loud(power) : null;
	}

	/** The loudness of the last three seconds, or of what there is of them. Null when they are silent. */
	get short() {
		const count = Math.min(SHORT, this.#next);
		const power = this.#lately.reduce((a, b) => a + b, 0) / count;
		return power > 0 && loud(power) > SILENT ? loud(power) : null;
	}

	/** The loudness of everything so far, as `result` says it at the end, but quick enough to ask ten times a second. */
	get whole() {
		const from = (first) => {
			let [many, power] = [0, 0];
			for (let bin = Math.max(0, first); bin < BINS; bin++) {
				many += this.#many[bin];
				power += this.#powers[bin];
			}
			return many ? loud(power / many) : null;
		};
		const all = from(0);
		return all === null ? null : from(Math.floor((all - 10 - SILENT) * 10));
	}

	/** The highest it got so far, in decibels. */
	get top() {
		return this.#peak > 0 ? 20 * Math.log10(this.#peak) : null;
	}

	/** `{ lufs, peak }`, or null for silence. */
	result() {
		let blocks = this.#blocks;
		// Shorter than a block: as loud as what there is.
		if (!blocks.length && this.#count) {
			const whole = this.#steps.reduce((a, b) => a + b, 0) * this.#step + this.#power;
			blocks = [whole / this.#count];
		}
		const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
		const heard = blocks.filter((power) => power > 0 && loud(power) > SILENT);
		if (!heard.length) return null;
		// What is 10 LU quieter than the rest doesn't count either.
		const gate = loud(mean(heard)) - 10;
		return { lufs: loud(mean(heard.filter((power) => loud(power) > gate))), peak: this.top };
	}
}
