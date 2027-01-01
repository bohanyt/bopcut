// Sound as tones: what the beats and the sounds nobody hears are found with.

/** Turns `size` samples, a power of two, into as many tones: put sample i into `re[order[i]]` and `im[order[i]]`, then `turn`. */
export class Fourier {
	constructor(size) {
		this.size = size;
		this.re = new Float64Array(size);
		this.im = new Float64Array(size);
		this.cos = Float64Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size));
		this.sin = Float64Array.from({ length: size / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / size));
		const bits = Math.log2(size);
		this.order = Uint32Array.from({ length: size }, (_, i) => {
			let turned = 0;
			for (let b = 0; b < bits; b++) if (i & (1 << b)) turned |= 1 << (bits - 1 - b);
			return turned;
		});
	}

	turn() {
		const { size, re, im } = this;
		// Cooley and Tukey, 1965: halves of halves, each pair of them turned and added.
		for (let half = 1; half < size; half *= 2) {
			const stride = size / (2 * half);
			for (let start = 0; start < size; start += 2 * half)
				for (let k = 0; k < half; k++) {
					const low = start + k;
					const high = low + half;
					const c = this.cos[k * stride];
					const s = this.sin[k * stride];
					const x = re[high] * c - im[high] * s;
					const y = re[high] * s + im[high] * c;
					re[high] = re[low] - x;
					im[high] = im[low] - y;
					re[low] += x;
					im[low] += y;
				}
		}
	}
}

/** The strength of each tone in `size` samples, a power of two. `strengths` answers `size / 2` of them. */
export class Spectrum extends Fourier {
	constructor(size) {
		super(size);
		this.out = new Float64Array(size / 2);
	}

	/** `data` from `at` on, under a raised cosine `length` samples long; the rest of `size` is silence. */
	strengths(data, at, length = this.size) {
		const { re, im, order, out } = this;
		im.fill(0);
		re.fill(0);
		for (let i = 0; i < length; i++) re[order[i]] = (data[at + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / length));
		this.turn();
		for (let k = 0; k < out.length; k++) out[k] = re[k] * re[k] + im[k] * im[k];
		return out;
	}
}

/** Collects a sound as one channel at a lower rate: each sample is the mean of `every` of both sides. */
export class Mono {
	#left = 0;
	#sum = 0;
	#pieces = [];

	/** `rate` is the lowest rate it may have. */
	constructor(from, rate) {
		this.every = Math.max(1, Math.floor(from / rate));
		this.rate = from / this.every;
		this.length = 0;
	}

	add(left, right) {
		const out = new Float32Array(Math.floor((left.length + this.#left) / this.every));
		let n = 0;
		for (let i = 0; i < left.length; i++) {
			this.#sum += left[i] + right[i];
			if (++this.#left < this.every) continue;
			out[n++] = this.#sum / (2 * this.every);
			this.#sum = 0;
			this.#left = 0;
		}
		this.#pieces.push(out);
		this.length += out.length;
	}

	all() {
		const out = new Float32Array(this.length);
		let at = 0;
		for (const piece of this.#pieces) {
			out.set(piece, at);
			at += piece.length;
		}
		return out;
	}
}
