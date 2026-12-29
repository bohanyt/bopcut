// Takes the voice of a recording apart from what plays under it, with nothing but the times at which words are said.
//
// Where nobody speaks only the music is heard. From there a set of spectra is learned that make up the music when they
// are added, and how loud each of them gets. While somebody speaks the sound is made up of those spectra, none louder
// than it was without the voice, and of others that are free to become the voice. Each pitch then goes to the voice by
// its share of the power. What is left of the sound is the background, so the two add up to it.
//
// The music changes along a recording, so this is done for one piece after the other, each with the moments without
// words that are nearest to it. `check/separate.mjs` measures how much is taken away.

/** Samples in one spectrum, a power of two, and how far the next one is. */
const SIZE = 4096;
const HOP = SIZE / 4;
/** Up to here (Hz) each pitch is looked at by itself, above it in bands of so much more each. */
const FINE = 3000;
const WIDER = 1.05;
/** So many seconds are taken apart together, and so many spectra are learned from around them. */
const PIECE = 24;
const LEARNED = 700;
/** The spectra that make up the music, and the voice of one piece. */
const MUSIC = 40;
const VOICE = 28;
/** A word is said from a little before its time to a little after it, and a shorter pause belongs to the voice. */
const BEFORE = 0.12;
const AFTER = 0.2;
const PAUSE = 0.3;
/** So many times the usual power of the moments without words may be a laugh. */
const LOUDER = 1.8;
/** Without so many seconds of nobody speaking there is nothing to learn from. */
export const LEAST = 0.8;
/** Next to nothing: what is below it is no music. */
const TINY = 1e-7;

/** The spectrum of real sound, two at a time: one as the real part and one as the imaginary part. */
class Spectrum {
	constructor(size) {
		this.size = size;
		this.cos = Float64Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size));
		this.sin = Float64Array.from({ length: size / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / size));
		this.order = new Uint32Array(size);
		const bits = Math.log2(size);
		for (let i = 0; i < size; i++) this.order[i] = (this.order[i >> 1] >> 1) | ((i & 1) << (bits - 1));
	}

	/** In place. Backwards without the division by the size. */
	turn(re, im, backwards = false) {
		const { size, cos, sin, order } = this;
		for (let i = 0; i < size; i++) {
			const j = order[i];
			if (j > i) {
				[re[i], re[j]] = [re[j], re[i]];
				[im[i], im[j]] = [im[j], im[i]];
			}
		}
		for (let half = 1; half < size; half *= 2) {
			const step = size / (2 * half);
			for (let k = 0; k < half; k++) {
				const [c, s] = [cos[k * step], backwards ? sin[k * step] : -sin[k * step]];
				for (let i = k; i < size; i += 2 * half) {
					const j = i + half;
					const x = re[j] * c - im[j] * s;
					const y = re[j] * s + im[j] * c;
					re[j] = re[i] - x;
					im[j] = im[i] - y;
					re[i] += x;
					im[i] += y;
				}
			}
		}
	}
}

/** Numbers that look like chance and are the same each time. */
function chance(seed) {
	let x = seed >>> 0 || 1;
	return () => {
		x ^= x << 13;
		x >>>= 0;
		x ^= x >>> 17;
		x ^= x << 5;
		x >>>= 0;
		return x / 4294967296;
	};
}

/** The stretches in which somebody speaks, `[from, to]` in seconds, from the words `[text, from, to]`. */
export function spokenIn(words, seconds) {
	const out = [];
	const times = words.map(([, from, to]) => [Math.max(0, from - BEFORE), Math.min(seconds, to + AFTER)]).filter(([from, to]) => to > from).sort((a, b) => a[0] - b[0]);
	for (const [from, to] of times) {
		const last = out.at(-1);
		if (last && from - last[1] < PAUSE) last[1] = Math.max(last[1], to);
		else out.push([from, to]);
	}
	return out;
}

/** How many seconds of so many nobody speaks. */
export const quietIn = (words, seconds) => seconds - spokenIn(words, seconds).reduce((sum, [from, to]) => sum + to - from, 0);

/** Which pitches of a spectrum are looked at together: the first pitch of each band, and the end. */
function bandsOf(rate) {
	const last = SIZE / 2 + 1;
	const edges = [];
	for (let k = 0; k < last; ) {
		edges.push(k);
		k = k * (rate / SIZE) < FINE ? k + 1 : Math.max(k + 1, Math.round(k * WIDER));
	}
	edges.push(last);
	return Uint32Array.from(edges);
}

/**
 * Finds `kinds` spectra and how loud each is at every moment, so that they add up to `seen` (`rows` moments of `wide`
 * bands). The first `kept` spectra of `spectra` stay as they are, and none of them gets louder than `most` says.
 */
function madeUpOf(seen, rows, wide, { spectra, kinds, kept = 0, most, turns, random }) {
	const loud = new Float32Array(rows * kinds);
	let sum = 0;
	for (let i = 0; i < seen.length; i++) sum += seen[i];
	const mean = sum / Math.max(1, rows * kinds);
	for (let i = 0; i < loud.length; i++) loud[i] = mean * (0.5 + random());
	const model = new Float32Array(wide);
	const share = new Float32Array(wide);
	const up = new Float32Array(kinds * wide);
	const total = new Float32Array(kinds);
	const better = new Float64Array(kinds);
	for (let turn = 0; turn < turns; turn++) {
		const isLast = turn === turns - 1;
		up.fill(0);
		total.fill(0);
		for (let t = 0; t < rows; t++) {
			const row = t * wide;
			const mine = t * kinds;
			model.fill(TINY);
			// Four spectra at a time: that takes half as long.
			let k = 0;
			for (; k + 3 < kinds; k += 4) {
				const [a, b, c, d] = [loud[mine + k], loud[mine + k + 1], loud[mine + k + 2], loud[mine + k + 3]];
				if (a + b + c + d < TINY) continue;
				const [p, q, r, s] = [k * wide, (k + 1) * wide, (k + 2) * wide, (k + 3) * wide];
				for (let f = 0; f < wide; f++) model[f] += a * spectra[p + f] + b * spectra[q + f] + c * spectra[r + f] + d * spectra[s + f];
			}
			for (; k < kinds; k++) for (let f = 0; f < wide; f++) model[f] += loud[mine + k] * spectra[k * wide + f];
			for (let f = 0; f < wide; f++) share[f] = seen[row + f] / model[f];
			for (k = 0; k + 3 < kinds; k += 4) {
				const [p, q, r, s] = [k * wide, (k + 1) * wide, (k + 2) * wide, (k + 3) * wide];
				let [a, b, c, d] = [0, 0, 0, 0];
				for (let f = 0; f < wide; f++) {
					const by = share[f];
					a += by * spectra[p + f];
					b += by * spectra[q + f];
					c += by * spectra[r + f];
					d += by * spectra[s + f];
				}
				better[k] = a;
				better[k + 1] = b;
				better[k + 2] = c;
				better[k + 3] = d;
			}
			for (; k < kinds; k++) {
				better[k] = 0;
				for (let f = 0; f < wide; f++) better[k] += share[f] * spectra[k * wide + f];
			}
			for (k = 0; k < kinds; k++) {
				const at = k * wide;
				const was = loud[mine + k];
				let now = was * better[k];
				if (k < kept && most && now > most[k]) now = most[k];
				loud[mine + k] = now;
				if (k < kept || isLast) continue;
				total[k] += was;
				if (was >= TINY) for (let f = 0; f < wide; f++) up[at + f] += was * share[f];
			}
		}
		if (isLast) break;
		for (let k = kept; k < kinds; k++) {
			const at = k * wide;
			let all = 0;
			for (let f = 0; f < wide; f++) all += spectra[at + f] = spectra[at + f] * (up[at + f] / (total[k] + TINY)) + 1e-9;
			// Each spectrum adds up to one: then how loud it is says all.
			for (let f = 0; f < wide; f++) spectra[at + f] /= all;
			for (let t = 0; t < rows; t++) loud[t * kinds + k] *= all;
		}
	}
	return loud;
}

function anySpectra(kinds, wide, random, into = new Float32Array(kinds * wide), first = 0) {
	for (let k = first; k < kinds; k++) {
		let all = 0;
		for (let f = 0; f < wide; f++) all += into[k * wide + f] = 0.2 + random();
		for (let f = 0; f < wide; f++) into[k * wide + f] /= all;
	}
	return into;
}

const rank = (list, share) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * share))] ?? 0;

/** One line of sound, taken apart piece by piece. */
class Line {
	/** `isSpoken(second)`; `read(from, count)` its samples. */
	constructor({ rate, count, read, isSpoken }) {
		Object.assign(this, { rate, count, read, isSpoken });
		this.edges = bandsOf(rate);
		this.wide = this.edges.length - 1;
		this.spectrum = new Spectrum(SIZE);
		this.window = Float32Array.from({ length: SIZE }, (_, i) => Math.sin((Math.PI * (i + 0.5)) / SIZE));
		this.frames = Math.ceil(count / HOP) + 3;
		/** Bands in which a voice is loudest. */
		this.speaks = [150, 5000].map((hertz) => this.edges.findIndex((k) => k * (rate / SIZE) >= hertz));
	}

	/** The second in the middle of a spectrum. Spectrum 0 begins 3 steps before the sound. */
	at(frame) {
		return ((frame - 3) * HOP + SIZE / 2) / this.rate;
	}

	/** The spectra from `first` to before `last`: `{ re, im }` of each, and `bands`, how loud each band is. */
	look(first, last, { spectra = true } = {}) {
		const { wide, edges, window } = this;
		const half = SIZE / 2 + 1;
		const rows = last - first;
		const sound = this.read((first - 3) * HOP, (rows - 1) * HOP + SIZE);
		const bands = new Float32Array(rows * wide);
		const [allRe, allIm] = spectra ? [new Float32Array(rows * half), new Float32Array(rows * half)] : [];
		const [re, im] = [new Float64Array(SIZE), new Float64Array(SIZE)];
		for (let t = 0; t < rows; t += 2) {
			const second = t + 1 < rows;
			for (let i = 0; i < SIZE; i++) {
				re[i] = sound[t * HOP + i] * window[i];
				im[i] = second ? sound[(t + 1) * HOP + i] * window[i] : 0;
			}
			this.spectrum.turn(re, im);
			for (let who = 0; who < (second ? 2 : 1); who++) {
				const row = t + who;
				for (let b = 0; b < wide; b++) {
					let power = 0;
					for (let k = edges[b]; k < edges[b + 1]; k++) {
						const o = (SIZE - k) % SIZE;
						const x = who ? (im[k] + im[o]) / 2 : (re[k] + re[o]) / 2;
						const y = who ? (re[o] - re[k]) / 2 : (im[k] - im[o]) / 2;
						power += x * x + y * y;
						if (spectra) [allRe[row * half + k], allIm[row * half + k]] = [x, y];
					}
					bands[row * wide + b] = Math.sqrt(power);
				}
			}
		}
		return { re: allRe, im: allIm, bands, rows };
	}

	/** Keeps spectra of the moments without words, evenly spread, no more than fit in memory. */
	learn() {
		const free = [];
		for (let t = 0; t < this.frames; t++) if (this.#isFree(t)) free.push(t);
		const each = Math.max(1, Math.ceil(free.length / 60000));
		const some = free.filter((_, i) => i % each === 0);
		this.known = { at: Int32Array.from(some), bands: new Float32Array(some.length * this.wide) };
		for (let i = 0; i < some.length; ) {
			// Those that follow each other are looked at together.
			let j = i + 1;
			while (j < some.length && j - i < 256 && some[j] - some[j - 1] <= 4) j++;
			const { bands } = this.look(some[i], some[j - 1] + 1, { spectra: false });
			for (let k = i; k < j; k++) this.known.bands.set(bands.subarray((some[k] - some[i]) * this.wide, (some[k] - some[i] + 1) * this.wide), k * this.wide);
			i = j;
		}
	}

	/** A spectrum is of a moment without words when its middle half is. */
	#isFree(t) {
		const [at, reach] = [this.at(t), SIZE / 4 / this.rate];
		return at > -reach && at < this.count / this.rate + reach && !this.isSpoken(at - reach, at + reach);
	}

	/** How loud a voice could be in a row. */
	#power(bands, row) {
		let sum = 0;
		for (let b = this.speaks[0]; b < this.speaks[1]; b++) sum += bands[row * this.wide + b] ** 2;
		return sum;
	}

	/** The spectra of the music around some moments, and how loud each gets there. The last answer is kept: the next piece often asks for the same. */
	#music(first, last) {
		const { known, wide } = this;
		let [from, to] = [0, known.at.length];
		if (to > LEARNED) {
			const inside = known.at.findIndex((t) => t >= first);
			from = to = inside < 0 ? known.at.length : inside;
			while (to < known.at.length && known.at[to] < last) to++;
			while (to - from < LEARNED) {
				const [before, after] = [from > 0 ? first - known.at[from - 1] : Infinity, to < known.at.length ? known.at[to] - last : Infinity];
				if (before <= after) from--;
				else to++;
			}
		}
		if (this.last?.from === from && this.last.to === to) return this.last;
		const rows = to - from;
		const bands = known.bands.subarray(from * wide, to * wide);
		const random = chance(from + 7);
		const loudness = Float64Array.from({ length: rows }, (_, i) => this.#power(bands, i));
		const middle = rank(loudness, 0.5);
		// A laugh is no word, but it is the voice. What is much louder than the rest is learned only if it is made up of
		// the same, or if there is a lot of it.
		const plain = [];
		const loudOnes = [];
		for (let i = 0; i < rows; i++) (loudness[i] <= LOUDER * middle ? plain : loudOnes).push(i);
		const pick = (list) => {
			const out = new Float32Array(list.length * wide);
			list.forEach((i, k) => out.set(bands.subarray(i * wide, (i + 1) * wide), k * wide));
			return out;
		};
		const learned = (list) => {
			const kinds = Math.min(MUSIC, Math.max(2, Math.ceil(list.length / 3)));
			const spectra = anySpectra(kinds, wide, random);
			const loud = madeUpOf(pick(list), list.length, wide, { spectra, kinds, turns: 40, random });
			const most = Float32Array.from({ length: kinds }, (_, k) => 1.2 * rank(Array.from({ length: list.length }, (_, t) => loud[t * kinds + k]), 0.98));
			return { spectra, kinds, most };
		};
		let music = learned(plain);
		if (loudOnes.length) {
			const odd = this.#strange(pick(loudOnes), loudOnes.length, music, random);
			const strange = loudOnes.filter((_, i) => odd[i]).length;
			if (strange > rows * 0.3) music = learned([...plain, ...loudOnes].sort((a, b) => a - b));
			else if (strange < loudOnes.length) music = learned([...plain, ...loudOnes.filter((_, i) => !odd[i])].sort((a, b) => a - b));
		}
		return (this.last = { from, to, middle, ...music });
	}

	/** Which rows the music does not explain: most of what is heard in them is something else. */
	#strange(bands, rows, { spectra, kinds, most }, random) {
		const { wide } = this;
		const loud = madeUpOf(bands, rows, wide, { spectra, kinds, kept: kinds, most, turns: 12, random });
		return Uint8Array.from({ length: rows }, (_, t) => {
			let [all, left] = [0, 0];
			for (let b = this.speaks[0]; b < this.speaks[1]; b++) {
				let model = 0;
				for (let k = 0; k < kinds; k++) model += loud[t * kinds + k] * spectra[k * wide + b];
				const x = bands[t * wide + b];
				all += x * x;
				left += Math.max(0, x - model) ** 2;
			}
			return left > 0.35 * all ? 1 : 0;
		});
	}

	/** The voice in the spectra from `first` to before `last`: `{ re, im, rows }`. */
	voice(first, last) {
		const { wide, edges } = this;
		const half = SIZE / 2 + 1;
		const { re, im, bands, rows } = this.look(first, last);
		const music = this.#music(first, last);
		const { spectra: known, kinds, most, middle } = music;
		const random = chance(first + 11);
		const spoken = [];
		const loudOnes = [];
		for (let t = 0; t < rows; t++) {
			if (!this.#isFree(first + t)) spoken.push(t);
			else if (this.#power(bands, t) > LOUDER * middle) loudOnes.push(t);
		}
		const pick = (list) => {
			const out = new Float32Array(list.length * wide);
			list.forEach((t, k) => out.set(bands.subarray(t * wide, (t + 1) * wide), k * wide));
			return out;
		};
		if (loudOnes.length) {
			const odd = this.#strange(pick(loudOnes), loudOnes.length, music, random);
			loudOnes.forEach((t, i) => odd[i] && spoken.push(t));
			spoken.sort((a, b) => a - b);
		}
		const share = new Float32Array(rows * wide);
		if (spoken.length) {
			const all = kinds + VOICE;
			const spectra = new Float32Array(all * wide);
			spectra.set(known);
			anySpectra(all, wide, random, spectra, kinds);
			const seen = pick(spoken);
			const loud = madeUpOf(seen, spoken.length, wide, { spectra, kinds: all, kept: kinds, most, turns: 40, random });
			spoken.forEach((t, i) => {
				for (let b = 0; b < wide; b++) {
					let [under, over] = [0, 0];
					for (let k = 0; k < all; k++) {
						const part = loud[i * all + k] * spectra[k * wide + b];
						if (k < kinds) under += part;
						else over += part;
					}
					share[t * wide + b] = over * over / (over * over + under * under + 1e-20);
				}
			});
		}
		for (let t = 0; t < rows; t++)
			for (let b = 0; b < wide; b++) {
				const by = share[t * wide + b];
				for (let k = edges[b]; k < edges[b + 1]; k++) {
					re[t * half + k] *= by;
					im[t * half + k] *= by;
				}
			}
		return { re, im, rows };
	}

	/** The voice of all of it in order and without a gap, `{ from, samples, share }`: `share` is how far this is. */
	*pieces() {
		const half = SIZE / 2 + 1;
		const piece = Math.max(8, Math.round((PIECE * this.rate) / HOP));
		const [re, im] = [new Float64Array(SIZE), new Float64Array(SIZE)];
		let carried = new Float32Array(SIZE - HOP);
		for (let first = 0; first < this.frames; first += piece) {
			const last = Math.min(this.frames, first + piece);
			const voice = this.voice(first, last);
			const out = new Float32Array((voice.rows - 1) * HOP + SIZE);
			out.set(carried);
			for (let t = 0; t < voice.rows; t += 2) {
				const second = t + 1 < voice.rows;
				for (let k = 0; k < half; k++) {
					const o = (SIZE - k) % SIZE;
					const [a, b] = [voice.re[t * half + k], voice.im[t * half + k]];
					const [c, d] = second ? [voice.re[(t + 1) * half + k], voice.im[(t + 1) * half + k]] : [0, 0];
					re[k] = a - d;
					im[k] = b + c;
					re[o] = a + d;
					im[o] = c - b;
				}
				this.spectrum.turn(re, im, true);
				for (let i = 0; i < SIZE; i++) {
					// Four windows lie over each sample, and add up to 2.
					const by = this.window[i] / (2 * SIZE);
					out[t * HOP + i] += re[i] * by;
					if (second) out[(t + 1) * HOP + i] += im[i] * by;
				}
			}
			const done = voice.rows * HOP;
			carried = out.slice(done);
			yield { from: (first - 3) * HOP, samples: out.subarray(0, done), share: last / this.frames };
		}
	}
}

/**
 * Takes a sound apart. `read(from, count)` answers its samples, a Float32Array for each channel, 0 outside of it; `put`
 * gets the voice the same way, in order: `put(from, [left, right])`. `words` are `[text, from, to]` in seconds of the
 * sound. `told(share)` hears how far it is. Answers how: "middle" when the voice was in the middle of a stereo sound.
 */
export async function voiceApart({ rate, channels, count, read, put, words, told = () => {} }) {
	const spoken = spokenIn(words, count / rate);
	const isSpoken = (from, to) => {
		let [low, high] = [0, spoken.length];
		while (low < high) {
			const at = (low + high) >> 1;
			if (spoken[at][1] <= from) low = at + 1;
			else high = at;
		}
		return low < spoken.length && spoken[low][0] < to;
	};
	const line = (take) => new Line({ rate, count, isSpoken, read: (from, many) => take(read(from, many)) });
	const mixed = ([left, right], sign) => Float32Array.from(left, (x, i) => (x + sign * right[i]) / 2);
	const cut = (from, list) => {
		// What lies before the sound and after it is no part of it.
		const [first, last] = [Math.max(0, -from), Math.min(list[0].length, count - from)];
		return last > first ? put(from + first, list.map((one) => one.subarray(first, last))) : undefined;
	};
	const middle = line(channels > 1 ? (both) => mixed(both, 1) : ([only]) => only);
	middle.learn();
	if (channels > 1 && aside(middle, line((both) => mixed(both, -1)), spoken) > 0.25) {
		// The voice is on one side, or on both and not the same: each side is taken apart by itself.
		const [left, right] = [0, 1].map((which) => line((both) => both[which]));
		left.learn();
		right.learn();
		const others = right.pieces();
		for (const { from, samples, share } of left.pieces()) {
			await cut(from, [samples, others.next().value.samples]);
			await told(share);
		}
		return "sides";
	}
	for (const { from, samples, share } of middle.pieces()) {
		await cut(from, channels > 1 ? [samples, samples] : [samples]);
		await told(share);
	}
	return channels > 1 ? "middle" : "one";
}

/** How much of the voice in the middle is heard in the difference of the sides too: 0 for none, 1 for a voice on one side. */
function aside(middle, side, spoken) {
	const step = Math.max(1, Math.floor(spoken.length / 3));
	let [same, all] = [0, 0];
	for (let i = Math.floor(step / 2); i < spoken.length; i += step) {
		const first = Math.max(0, Math.floor((spoken[i][0] * middle.rate) / HOP));
		const last = Math.min(middle.frames, Math.max(first + 8, Math.min(first + 400, Math.ceil((spoken[i][1] * middle.rate) / HOP) + 3)));
		if (last <= first) continue;
		const voice = middle.voice(first, last);
		const other = side.look(first, last);
		for (let k = 0; k < voice.re.length; k++) {
			same += voice.re[k] * other.re[k] + voice.im[k] * other.im[k];
			all += voice.re[k] ** 2 + voice.im[k] ** 2;
		}
	}
	return all > 0 ? Math.abs(same) / all : 0;
}
