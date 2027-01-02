// The beats of a song: how much more of anything is heard from moment to moment, the time after which that repeats,
// and the row of moments that fits both best (Ellis: "Beat tracking by dynamic programming", 2007).

import { Spectrum } from "./spectrum.js";

/** Samples a second the song is looked at with, the window and the step from one look to the next. */
export const RATE = 11025;
const WINDOW = 256;
const STEP = 64;
/** A hit is seen before the middle of the window gets to it: by this many samples. Measured with clicks. */
const EARLY = 44;
const SLOWEST = 50;
const FASTEST = 210;
/** How much a beat may be off the steady time: larger is stricter. */
const STEADY = 100;
/** Under this there is no steady beat. */
const PULSE = 0.1;
/** The largest hits stand out from the others by this ratio: songs by 4 and more, a hum or a chord that stays by 2.4 at most. */
const HIT = 3;
/** Four beats are taken as one bar. */
const BAR = 4;

/** For each look how much louder the bands got, each by its ratio; and how much the lows and all of it got in plain level. */
async function hits(data, breathe) {
	const spectrum = new Spectrum(WINDOW);
	const looks = Math.max(0, Math.floor((data.length - WINDOW) / STEP) + 1);
	// Bands as wide as the ear's: narrow below, wide above.
	const edges = [];
	for (let mel = 0; mel <= 24; mel++) edges.push(Math.max(mel ? edges[mel - 1] + 1 : 1, Math.round((700 * (10 ** ((mel * 2900) / 24 / 2595) - 1) * WINDOW) / RATE)));
	const all = new Float64Array(looks);
	const low = new Float64Array(looks);
	const whole = new Float64Array(looks);
	let [lowBefore, wholeBefore] = [0, 0];
	let before = new Float64Array(24);
	let now = new Float64Array(24);
	for (let t = 0; t < looks; t++) {
		if (t % 500 === 0) await breathe();
		const tones = spectrum.strengths(data, t * STEP);
		for (let band = 0; band < 24; band++) {
			let sum = 0;
			for (let k = edges[band]; k < edges[band + 1] && k < tones.length; k++) sum += tones[k];
			// As the ear hears it: from a level on that is close to silence, by ratio.
			now[band] = Math.log1p(100 * sum);
			const more = t ? Math.max(0, now[band] - before[band]) : 0;
			all[t] += more;
		}
		let [lows, sum] = [0, 0];
		for (let k = 1; k < tones.length; k++) {
			sum += tones[k];
			// Up to 130 Hz: a kick and a bass, not a snare.
			if (k <= 3) lows += tones[k];
		}
		low[t] = Math.max(0, Math.sqrt(lows) - lowBefore);
		whole[t] = Math.max(0, Math.sqrt(sum) - wholeBefore);
		lowBefore = Math.sqrt(lows);
		wholeBefore = Math.sqrt(sum);
		[before, now] = [now, before];
	}
	return { all, low, whole };
}

/** Less what is usual around it, so that a loud part counts no more than a quiet one, and never under 0. */
function lifted(row, around) {
	const out = new Float64Array(row.length);
	let sum = 0;
	let count = 0;
	for (let t = -around; t < row.length; t++) {
		if (t + around < row.length) {
			sum += row[t + around];
			count++;
		}
		if (t - around - 1 >= 0) {
			sum -= row[t - around - 1];
			count--;
		}
		if (t >= 0) out[t] = Math.max(0, row[t] - sum / count);
	}
	return out;
}

/** Whether anything is hit at all. Also a steady tone moves a little from look to look, and that repeats as exactly as a drum. */
function isHit(row) {
	const all = Float64Array.from(row).sort();
	const part = (share) => all[Math.floor(share * (all.length - 1))];
	return part(0.99) > HIT * part(0.9);
}

/** The time after which it repeats, in looks, and how clearly: 0 not at all, 1 exactly. */
function pulse(row, perSecond) {
	const mean = row.reduce((a, b) => a + b, 0) / Math.max(1, row.length);
	const flat = row.map((x) => x - mean);
	const most = Math.min(row.length >> 1, Math.ceil((4 * 60 * perSecond) / SLOWEST) + 2);
	const same = new Float64Array(most + 1);
	for (let lag = 0; lag <= most; lag++) {
		let sum = 0;
		for (let t = lag; t < flat.length; t++) sum += flat[t] * flat[t - lag];
		same[lag] = sum / (flat.length - lag);
	}
	if (!(same[0] > 0)) return { period: 0, strength: 0 };
	const near = (lag) => {
		const i = Math.round(lag);
		return i + 1 > most ? 0 : Math.max(same[i - 1], same[i], same[i + 1]) / same[0];
	};
	const [short, long] = [(60 * perSecond) / FASTEST, (60 * perSecond) / SLOWEST];
	let best = 0;
	let score = 0;
	for (let lag = Math.floor(short); lag <= long; lag++) {
		// People tap at about 120 a minute, and what repeats after a beat repeats after two and four.
		const taste = Math.exp(-0.5 * (Math.log2((lag / perSecond) * 2) / 0.9) ** 2);
		const now = taste * (near(lag) + 0.5 * near(2 * lag) + 0.25 * near(4 * lag));
		if (now > score) {
			score = now;
			best = lag;
		}
	}
	if (!best) return { period: 0, strength: 0 };
	// Four beats later the same time is four times as exact.
	let period = best;
	for (const times of [1, 2, 4]) {
		const middle = Math.round(period * times);
		let top = middle;
		for (let lag = middle - times; lag <= middle + times; lag++) if (lag > 0 && lag < most && same[lag] > same[top]) top = lag;
		if (top + 1 > most || top < 1) break;
		const bend = same[top - 1] - 2 * same[top] + same[top + 1];
		const part = bend < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (same[top - 1] - same[top + 1])) / bend)) : 0;
		period = (top + part) / times;
	}
	return { period, strength: Math.max(0, Math.min(1, near(best))) };
}

/** Each row by its own strength, added up. */
function together(...rows) {
	const out = new Float64Array(rows[0].length);
	for (const row of rows) {
		const strength = Math.sqrt(row.reduce((a, b) => a + b * b, 0) / row.length) || 1;
		for (let t = 0; t < row.length; t++) out[t] += row[t] / strength;
	}
	return out;
}

/** The row of looks that lie on hits and about a period apart. */
function follow(row, period) {
	const spread = Math.sqrt(row.reduce((a, b) => a + b * b, 0) / row.length) || 1;
	const total = new Float64Array(row.length);
	const from = new Int32Array(row.length).fill(-1);
	const [near, far] = [Math.max(1, Math.round(period / 2)), Math.round(period * 2)];
	const cost = Float64Array.from({ length: far + 1 }, (_, back) => (back ? STEADY * Math.log(back / period) ** 2 : 0));
	for (let t = 0; t < row.length; t++) {
		let best = 0;
		for (let back = near; back <= far && back <= t; back++) {
			const score = total[t - back] - cost[back];
			if (score > best) {
				best = score;
				from[t] = t - back;
			}
		}
		total[t] = best + row[t] / spread;
	}
	let last = Math.max(0, row.length - Math.round(period));
	for (let t = last; t < row.length; t++) if (total[t] > total[last]) last = t;
	const out = [];
	for (let t = last; t >= 0; t = from[t]) out.push(t);
	return out.reverse();
}

/** So much louder a song has to get, in decibels, over so many beats before and after. */
const DROP = 5;
const AROUND = 8;

/** The beat from which on a song is much louder than it was, the "drop": the largest such step, or null. */
function dropOf(data, rate, at) {
	const powers = at.slice(1).map((to, i) => {
		// A hit that comes a moment before its beat belongs to it.
		const [first, last] = [at[i], to].map((second) => Math.max(0, Math.min(data.length, Math.round((second - 0.03) * rate))));
		let sum = 0;
		for (let k = first; k < last; k++) sum += data[k] * data[k];
		return sum / Math.max(1, last - first);
	});
	const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
	const loudest = Math.max(...powers.slice(AROUND / 2 - 1).map((_, i) => mean(powers.slice(i, i + AROUND))));
	let [best, step] = [null, 10 ** (DROP / 10)];
	for (let i = AROUND / 2; i + AROUND / 2 <= powers.length; i++) {
		const [before, after] = [mean(powers.slice(Math.max(0, i - AROUND), i)), mean(powers.slice(i, i + AROUND))];
		// Where it only comes back to half of what it was, nobody hears a drop.
		if (after < loudest / 2 || after <= step * before) continue;
		[best, step] = [at[i], after / Math.max(before, 1e-12)];
	}
	return best;
}

/**
 * `{ at, bar, bpm, strength, drop }` of a song at `RATE` samples a second (or close to it), or null without a steady beat.
 * `breathe` is awaited now and then.
 */
export async function findBeats(data, rate, breathe = () => {}) {
	const perSecond = rate / STEP;
	if (data.length < 4 * rate) return null;
	const { all, low, whole } = await hits(data, breathe);
	const row = lifted(all, Math.round(perSecond / 2));
	if (!isHit(row)) return null;
	const { period, strength } = pulse(row, perSecond);
	if (!period || strength < PULSE) return null;
	// By ratio a soft cymbal between two beats is as large a hit as the drum on them. Plain level tells them apart.
	const around = Math.round(perSecond / 2);
	const found = follow(together(row, lifted(whole, around), lifted(low, around)), period);
	const at = [];
	for (const t of found) {
		const [a, b, c] = [row[t - 1] ?? 0, row[t], row[t + 1] ?? 0];
		const bend = a - 2 * b + c;
		const part = bend < 0 && b >= a && b >= c ? (0.5 * (a - c)) / bend : 0;
		const second = ((t + part) * STEP + WINDOW / 2 + EARLY) / rate;
		if (!at.length || second > at[at.length - 1] + 0.05) at.push(Math.round(second * 10000) / 10000);
	}
	// The bar begins where the beats are the strongest, the low ones above all.
	const mean = (list) => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);
	const strong = (list, t) => Math.max(list[t - 1] ?? 0, list[t], list[t + 1] ?? 0);
	const phases = Array.from({ length: BAR }, (_, phase) => {
		const mine = found.filter((_, i) => i % BAR === phase);
		return (0.5 * mean(mine.map((t) => strong(whole, t)))) / (mean(Array.from(whole)) || 1) + mean(mine.map((t) => strong(low, t))) / (mean(Array.from(low)) || 1);
	});
	return { at, bar: phases.indexOf(Math.max(...phases)), bpm: Math.round((60 * perSecond * 100) / period) / 100, strength: Math.round(strength * 100) / 100, drop: dropOf(data, rate, at) };
}
