// What a sound is like: how loud it is, where its beats are, where somebody speaks, and whether it is heard beside
// others. Every call takes it piece by piece, as a mix gives it, and answers what the messages of `sound` take.

import { findBeats, RATE as BEAT_RATE } from "./beats.js";
import { Loudness } from "./loudness.js";
import { Mono, Spectrum } from "./spectrum.js";

export { Loudness };

/** Lets the page do something else once it has waited for 12 ms. */
function breath() {
	let since = performance.now();
	return async () => {
		if (performance.now() - since < 12) return;
		await new Promise((done) => setTimeout(done));
		since = performance.now();
	};
}

/**
 * The pieces as `{ left, right, rate }`: AudioBuffers, or `[left, right]` with the rate beside them. Between two
 * pieces that took long the page gets a moment for itself.
 */
export async function* each(pieces, rate) {
	const breathe = breath();
	for await (const piece of pieces) {
		if (Array.isArray(piece)) yield { left: piece[0], right: piece[1] ?? piece[0], rate };
		else {
			const left = piece.getChannelData(0);
			yield { left, right: piece.numberOfChannels > 1 ? piece.getChannelData(1) : left, rate: piece.sampleRate };
		}
		await breathe();
	}
}

/** `{ lufs, peak }` of a sound, or null when it is silent. */
export async function loudness(pieces, { rate = 48000 } = {}) {
	let meter = null;
	for await (const { left, right, rate: its } of each(pieces, rate)) {
		meter ??= new Loudness(its);
		meter.add(left, right);
	}
	return meter?.result() ?? null;
}

/** The whole sound as one channel at a low rate. No more than `most` seconds of it. */
async function mono(pieces, rate, low, most = Infinity) {
	let whole = null;
	for await (const { left, right, rate: its } of each(pieces, rate)) {
		whole ??= new Mono(its, low);
		whole.add(left, right);
		if (whole.length >= most * whole.rate) break;
	}
	return whole ? { data: whole.all(), rate: whole.rate } : { data: new Float32Array(0), rate: low };
}

/**
 * The beats of a song: `{ at, bar, bpm, strength }`, or null when nothing in it is steady. `at` are its seconds,
 * `bar` the first beat that begins a bar of four. `strength` over 0.5 is a clear beat, under 0.3 a rough guess. The
 * first 20 minutes count.
 */
export async function beats(pieces, { rate = 48000 } = {}) {
	const song = await mono(pieces, rate, BEAT_RATE, 1200);
	return findBeats(song.data, song.rate, breath());
}

/** Speech is looked at 50 times a second. Pauses in seconds up to `JOINS` are part of it, sounds under `BLIP` are none. */
const LOOK = 0.02;
const JOINS = 0.35;
const BLIP = 0.12;

/**
 * Where somebody speaks, by the loudness alone: `[[from, to], …]` in seconds, `from` later. The line between
 * speech and room lies between the quiet and the loud parts of this very sound. Without a clear difference between
 * them there is no speech: a hum, a steady song, silence. `threshold` in decibels takes the place of that line.
 */
export async function speech(pieces, { from = 0, threshold = null, rate = 48000 } = {}) {
	const { data, rate: low } = await mono(pieces, rate, 8000);
	const size = Math.round(LOOK * low);
	const levels = [];
	for (let at = 0; at < data.length; at += size) {
		const end = Math.min(data.length, at + size);
		let sum = 0;
		for (let i = at; i < end; i++) sum += data[i] * data[i];
		levels.push(Math.max(-90, 10 * Math.log10(sum / (end - at) + 1e-12)));
	}
	const sorted = Float64Array.from(levels).sort();
	const part = (share) => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];
	const loud = part(0.95);
	const quiet = Math.max(part(0.1), loud - 50);
	let line = threshold;
	if (line === null) {
		if (!levels.length || loud < -55) return [];
		// All of it as loud as the loudest: a voice that never stops, or a steady sound. Only silence around it tells.
		if (loud - quiet < 8) return [];
		line = quiet + 0.4 * (loud - quiet);
	}
	const out = [];
	for (let i = 0; i < levels.length; i++) {
		if (levels[i] < line) continue;
		const begins = i;
		while (i < levels.length && levels[i] >= line) i++;
		const last = out[out.length - 1];
		if (last && (begins - last[1]) * LOOK < JOINS) last[1] = i;
		else out.push([begins, i]);
	}
	const second = (look) => Math.round((from + Math.min(look * LOOK, data.length / low)) * 1000) / 1000;
	return out.filter(([a, b]) => (b - a) * LOOK >= BLIP).map(([a, b]) => [second(a), second(b)]);
}

/** The bands a sound is compared in, in hertz, and how often. */
const BANDS = [60, 200, 500, 1200, 2800, 7000];
const EVERY = 0.05;
/** So much of its power has to stand out, or it is not heard; after a raise so much does. */
const HEARD = 0.2;
const CLEAR = 0.5;

/** The power in each band, 20 times a second. */
async function bandsOf(pieces, rate) {
	const { data, rate: low } = await mono(pieces, rate, 16000);
	const length = Math.round(2 * EVERY * low);
	const spectrum = new Spectrum(2 ** Math.ceil(Math.log2(length)));
	const rows = [];
	for (let n = 0; n * EVERY * low < data.length; n++) {
		// Windows of two steps, each around its own.
		const at = Math.round((n - 0.5) * EVERY * low);
		const tones = spectrum.strengths(data, at, length);
		const row = new Float64Array(BANDS.length - 1);
		for (let k = 0; k < tones.length; k++) {
			const hz = (k * low) / spectrum.size;
			const band = BANDS.findIndex((edge) => hz < edge) - 1;
			if (band >= 0) row[band] += tones[k];
		}
		rows.push(row);
	}
	return rows;
}

/**
 * Whether a sound is lost under what plays with it. `alone` is the sound and `rest` all the others over the same
 * time, each as loud as it plays there. Null when it is heard or silent; else `{ raise }`, the whole decibels that
 * bring half of its power out.
 */
export async function covered(alone, rest, { rate = 48000 } = {}) {
	const mine = await bandsOf(alone, rate);
	const others = await bandsOf(rest, rate);
	/** For each cell its power, and how many times as much would stand out. */
	const cells = [];
	let whole = 0;
	mine.forEach((row, n) =>
		row.forEach((power, band) => {
			if (power <= 0) return;
			whole += power;
			cells.push([(others[n]?.[band] ?? 0) / power, power]);
		}),
	);
	if (!(whole > 1e-9)) return null;
	const share = (times) => cells.reduce((sum, [needs, power]) => (needs < times ? sum + power : sum), 0) / whole;
	if (share(1) >= HEARD) return null;
	for (let raise = 1; raise <= 120; raise++) if (share(10 ** (raise / 10)) >= CLEAR) return { raise };
	return { raise: 120 };
}
