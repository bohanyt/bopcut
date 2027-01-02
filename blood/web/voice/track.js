// The pieces of a take, each in its place in time, and the sound file they make. A piece is `{ frame, ms, samples }`: the
// frame of the microphone's clock at which it begins, and when that was by the clock of the computer.

import { numbers } from "./files.js";

/** So many pieces are looked at on each side: a second. One of them at least was not held up on its way. */
const SIDE = 10;
/** Milliseconds. A stop shorter than this can be a late message. */
const STOP = 150;

const delay = (piece, rate) => piece.ms - (piece.frame / rate) * 1000;
const least = (list) => list.reduce((a, b) => Math.min(a, b), Infinity);

/**
 * Where each piece belongs, in frames from the first: `{ parts: [{ at, samples }], length, lost }`. When the computer was
 * too busy to listen, the frames go on as if nothing had been, and all that follows would be early: that hole becomes
 * silence. `lost` is how many frames of holes there are.
 */
export function layOut(pieces, rate) {
	const delays = pieces.map((piece) => delay(piece, rate));
	const parts = [];
	let [held, missing, since] = [0, 0, 0];
	for (let i = 0; i < pieces.length; i++) {
		const { frame, samples } = pieces[i];
		if (i) missing += Math.max(0, frame - pieces[i - 1].frame - pieces[i - 1].samples.length);
		// The last few can all be late: they are too few to tell.
		if (i > since && pieces.length - i >= SIDE) {
			const stop = least(delays.slice(i, i + SIDE)) - least(delays.slice(Math.max(since, i - SIDE), i));
			if (stop > STOP) {
				held += Math.round((stop / 1000) * rate);
				since = i;
			}
		}
		parts.push({ at: frame - pieces[0].frame + held, samples });
	}
	// What was kept when a page was closed can reach further than a piece that begins after it.
	return { parts, length: parts.reduce((most, { at, samples }) => Math.max(most, at + samples.length), 0), lost: held + missing };
}

/** The frame, counted from the first piece, that was heard at this time of the computer's clock. */
export function frameAt(pieces, rate, ms) {
	if (!pieces.length) return 0;
	const start = least(pieces.slice(0, SIDE).map((piece) => delay(piece, rate)));
	return Math.round(((ms - start) / 1000) * rate) - pieces[0].frame;
}

/** The samples from one frame to another, in their order, with silence in the holes. */
export function* samplesOf(parts, from, to) {
	let at = from;
	for (const part of parts) {
		const end = Math.min(to, part.at + part.samples.length);
		if (end <= at) continue;
		if (part.at > at) {
			const hole = Math.min(to, part.at) - at;
			yield new Int16Array(hole);
			at += hole;
		}
		if (end > at) yield part.samples.subarray(at - part.at, end - part.at);
		at = Math.max(at, end);
	}
	if (at < to) yield new Int16Array(to - at);
}

/** A WAV file of one channel with 16 bits, as the parts of a `Blob`: a long take is not copied for it. */
export function wav(parts, rate, from, to) {
	const size = (to - from) * 2;
	// "RIFF", "WAVE", "fmt " and "data" are words of four letters. In between: plain numbers, one channel, the rate,
	// bytes a second, bytes and bits of a sample.
	const about = [[4, 16], [2, 1], [2, 1], [4, rate], [4, rate * 2], [2, 2], [2, 16]];
	const head = numbers([[4, 0x46464952], [4, 36 + size], [4, 0x45564157], [4, 0x20746d66], ...about, [4, 0x61746164], [4, size]]);
	return [head, ...samplesOf(parts, from, to)];
}
