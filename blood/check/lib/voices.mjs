// A made-up voice that says words, a made-up band under it, and how well the two were taken apart.

function chance(seed) {
	return () => (seed = (seed * 48271) % 2147483647) / 2147483647;
}

/** What rings at some pitches, as a mouth does: `[hertz, width, loud]`. The pitches may change with each sample. */
function ringing(rate) {
	const kept = [];
	return (x, pitches) =>
		pitches.reduce((sum, [hertz, width, loud], i) => {
			const was = (kept[i] ??= [0, 0]);
			const r = Math.exp((-Math.PI * width) / rate);
			const y = x * (1 - r) + 2 * r * Math.cos((2 * Math.PI * hertz) / rate) * was[0] - r * r * was[1];
			kept[i] = [y, was[0]];
			return sum + y * loud;
		}, 0);
}

const MOUTHS = [
	[[730, 90, 1], [1090, 110, 0.6], [2440, 170, 0.35]],
	[[270, 60, 1], [2290, 130, 0.5], [3010, 200, 0.35]],
	[[300, 60, 1], [870, 100, 0.5], [2240, 170, 0.2]],
	[[530, 80, 1], [1840, 120, 0.6], [2480, 170, 0.35]],
	[[570, 80, 1], [840, 100, 0.7], [2410, 170, 0.25]],
];

/**
 * Something that speaks: `{ samples, words }`, in lines of a few words with pauses between them. Its throat glides, its
 * mouth changes with each syllable, and some of them begin with a hiss. `laughs` are seconds at which it laughs without a word.
 */
export function spoken(seconds, rate, { seed = 11, laughs = [] } = {}) {
	const random = chance(seed);
	const samples = new Float32Array(Math.round(seconds * rate));
	const words = [];
	function say(from, long, throat, mouth, hiss) {
		const [ring, air] = [ringing(rate), ringing(rate)];
		let turn = 0;
		const count = Math.round(long * rate);
		const at = Math.round(from * rate);
		for (let i = 0; i < count && at + i < samples.length; i++) {
			const t = i / count;
			const pitch = throat * (1 + 0.12 * Math.sin(Math.PI * t) - 0.1 * t) * (1 + 0.008 * Math.sin((2 * Math.PI * 5.5 * i) / rate));
			turn += pitch / rate;
			let push = 0;
			if (turn >= 1) {
				turn -= 1;
				push = 60;
			}
			const [noise, begins] = [random() * 2 - 1, hiss ? Math.min(1, Math.max(0, (t - 0.2) * 8)) : 1];
			const shape = Math.min(1, t * 12, (1 - t) * 8);
			samples[at + i] += shape * 0.12 * (begins * ring(push + noise * 0.4, mouth) + (1 - begins) * air(noise * 14, [[5200, 1800, 1]]));
		}
	}
	for (let t = 0.8; t < seconds - 1.5; t += 0.7 + random() * 1.1) {
		const throat = 105 + random() * 60;
		for (let left = 3 + Math.floor(random() * 5); left > 0 && t < seconds - 1.2; left--) {
			const from = t;
			for (let parts = 1 + Math.floor(random() * 3); parts > 0; parts--) {
				const long = 0.11 + random() * 0.12;
				say(t, long, throat * (0.9 + random() * 0.25), MOUTHS[Math.floor(random() * MOUTHS.length)], random() < 0.35);
				t += long;
			}
			words.push(["word", Math.round(from * 1000) / 1000, Math.round(t * 1000) / 1000]);
			t += 0.03 + random() * 0.06;
		}
	}
	for (const at of laughs) for (let i = 0; i < 4; i++) say(at + i * 0.16, 0.11, 260 - i * 15, MOUTHS[0], false);
	return { samples, words };
}

/** A band: chords, a bass, a tune and drums. `middle` is all of it, `sides` the same in stereo, `noise` only a hiss. */
export function band(seconds, rate, { seed = 5 } = {}) {
	const random = chance(seed);
	const count = Math.round(seconds * rate);
	const [left, right, noise] = [new Float32Array(count), new Float32Array(count), new Float32Array(count)];
	const beat = 60 / 112;
	const CHORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
	const hertz = (key) => 440 * 2 ** ((key - 69) / 12);
	function play(from, long, pitch, loud, place, fades, parts = 6) {
		const at = Math.round(from * rate);
		const many = Math.round(long * rate);
		for (let i = 0; i < many && at + i < count; i++) {
			const t = i / rate;
			let x = 0;
			for (let n = 1; n <= parts; n++) x += Math.sin(2 * Math.PI * pitch * n * t + n) / n ** 1.3;
			x *= loud * Math.min(1, t * 80, (long - t) * 60) * Math.exp(-t * fades);
			left[at + i] += x * (1 - place);
			right[at + i] += x * (1 + place);
		}
	}
	for (let i = 0; i * beat < seconds; i++) {
		const chord = CHORDS[Math.floor(i / 4) % 4];
		if (i % 2 === 0) chord.forEach((key, k) => play(i * beat, beat * 2, hertz(key), 0.035, [-0.6, 0.1, 0.7][k], 0.6));
		play(i * beat, beat * 0.9, hertz(chord[0] - 24), 0.09, 0, 1.5, 3);
		for (const half of [0, 0.5]) if (random() < 0.7) play((i + half) * beat, beat * 0.5, hertz(chord[Math.floor(random() * 3)] + 12), 0.03, -0.4, 5);
		// A drum on each beat, and something that hisses between them.
		const at = Math.round(i * beat * rate);
		for (let k = 0; k < rate * 0.2 && at + k < count; k++) {
			const t = k / rate;
			const drum = 0.2 * Math.exp(-t * 22) * Math.sin(2 * Math.PI * (50 * t - 2.5 * Math.exp(-t * 30)));
			left[at + k] += drum;
			right[at + k] += drum;
			const hat = at + k + Math.round((beat / 2) * rate);
			if (hat < count) {
				const x = 0.05 * Math.exp(-t * 60) * (random() * 2 - 1);
				left[hat] += x * 0.7;
				right[hat] += x * 1.3;
			}
		}
	}
	for (let i = 0; i < count; i++) noise[i] = 0.04 * (random() * 2 - 1);
	return { middle: left.map((x, i) => (x + right[i]) / 2), sides: [left, right], noise };
}

const decibels = (power) => 10 * Math.log10(Math.max(power, 1e-12));

/** The parts of `out` that are `a` and `b`: how much of each it holds. */
function parts(out, a, b, takes) {
	let [aa, bb, ab, oa, ob] = [0, 0, 0, 0, 0];
	out.forEach((one, side) => {
		for (let i = 0; i < one.length; i++) {
			if (!takes(i)) continue;
			const [x, y, z] = [a[side][i], b[side][i], one[i]];
			aa += x * x;
			bb += y * y;
			ab += x * y;
			oa += z * x;
			ob += z * y;
		}
	});
	const all = aa * bb - ab * ab;
	return all > 1e-12 ? [(oa * bb - ob * ab) / all, (ob * aa - oa * ab) / all] : [aa ? oa / aa : 0, 0];
}

/**
 * How well `out`, the voice that was taken out, is `voices` without `sounds`, in decibels: `gone`, how much quieter the
 * music is in it while somebody speaks; `pauses`, the same between the words; `lost`, how much quieter the voice is;
 * `before` and `after`, how far the voice is above everything else in the mix and in `out`.
 */
export function measured({ voices, sounds, out, words, rate }) {
	const said = new Uint8Array(voices[0].length);
	for (const [, from, to] of words) said.fill(1, Math.round(from * rate), Math.round(to * rate));
	const during = (i) => said[i] === 1;
	const power = (list, takes) => list.reduce((sum, one) => sum + one.reduce((all, x, i) => (takes(i) ? all + x * x : all), 0), 0) + 1e-9;
	const [kept, left] = parts(out, voices, sounds, during);
	const off = out.map((one, side) => one.map((x, i) => x - voices[side][i]));
	// Between the words nothing should be left: a little after each one the mouth is still open.
	const near = new Uint8Array(said.length);
	for (const [, from, to] of words) near.fill(1, Math.max(0, Math.round((from - 0.3) * rate)), Math.round((to + 0.35) * rate));
	const between = (i) => near[i] === 0;
	return {
		gone: -2 * decibels(Math.abs(left)),
		lost: -2 * decibels(Math.abs(kept)),
		pauses: decibels(power(sounds, between) / power(out, between)),
		before: decibels(power(voices, during) / power(sounds, during)),
		after: decibels(power(voices, during) / power(off, during)),
	};
}
