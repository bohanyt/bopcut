// The sound of a whole file, or of some seconds of it, for who only measures it: as the player hears it, at its own rate,
// one piece after the other. `Mix` plays it through a graph for playing, which takes four times as long: with a talk of two
// hours from four recordings that is minutes.
//
//   const sound = await openSound(address, { number });   // null when there is none
//   for await (const piece of sound.pieces(from, to, { signal, progress })) …
//   sound.faults;                                         // seconds near which it is damaged: it is silent there
//   sound.close();

import { AudioSampleSink } from "mediabunny";
import { sidesOf } from "../sound/sides.js";
import { openInput } from "./files.js";
import { mp3Front } from "./mp3-front.js";

const CACHE = 16 * 1024 * 1024;
/** Seconds of a piece. */
const PIECE = 10;

/** What a piece is asked, as an AudioBuffer is. */
class Piece {
	constructor(channels, sampleRate) {
		Object.assign(this, { channels, sampleRate, numberOfChannels: channels.length });
	}
	getChannelData(i) {
		return this.channels[i];
	}
}

/** `number` is which audio track of the file, from 0. Fails where this browser can't decode it. */
export async function openSound(address, { number = 0 } = {}) {
	const where = await address;
	const input = openInput(where, { cache: CACHE });
	try {
		const track = (number && (await input.getAudioTracks())[number]) || (await input.getPrimaryAudioTrack());
		if (!track) {
			input.dispose();
			return null;
		}
		if (!(await track.canDecode())) throw Error(`this browser cannot decode it${track.codec ? ` (${track.codec})` : ""}`);
		const rate = track.sampleRate;
		const seconds = await track.computeDuration();
		const faults = [];
		const front = track.codec === "mp3" ? (await mp3Front(where)) / rate : 0;
		return { rate, seconds, faults, close: () => input.dispose(), pieces: (from, to, how) => pieces(samplesOf(new AudioSampleSink(track), faults), rate, track.numberOfChannels, front, Math.min(from, seconds), Math.min(to, seconds), how) };
	} catch (error) {
		input.dispose();
		throw error;
	}
}

/** The samples of a stretch. Where the file is damaged it goes on behind that, as `Mix` does. */
function samplesOf(sink, faults) {
	return async function* (from, to, signal) {
		let skip = 1;
		for (let at = from; at < to; ) {
			try {
				for await (const sample of sink.samples(at, to)) {
					at = Math.max(at, sample.timestamp + sample.duration);
					skip = 1;
					yield sample;
				}
				return;
			} catch (error) {
				if (signal?.aborted) throw error;
				faults.push(at);
				at += skip;
				skip *= 2;
			}
		}
	};
}

/** Together they are as long as the stretch. Where the file has no sound between two others they are silent. */
async function* pieces(samples, rate, count, front, from, to, { signal, progress } = {}) {
	const [first, last] = [Math.round(from * rate), Math.round(to * rate)];
	const size = PIECE * rate;
	let begin = first;
	const fresh = () => Array.from({ length: Math.min(2, count) }, () => new Float32Array(Math.min(size, last - begin)));
	let now = fresh();
	const done = () => {
		const piece = new Piece(now, rate);
		begin += now[0].length;
		now = fresh();
		progress?.((begin - first) / (last - first));
		return piece;
	};
	let one = new Float32Array(0);
	for await (const sample of samples(from + front, to + front, signal)) {
		try {
			signal?.throwIfAborted();
			const long = sample.numberOfFrames;
			const at = Math.round((sample.timestamp - front) * rate);
			while (begin < last && at >= begin + now[0].length) yield done();
			if (one.length < long) one = new Float32Array(long);
			// Most lie in one piece, some across the joint of two.
			for (let skip = Math.max(0, begin - at); begin < last && skip < long; ) {
				const [into, many] = [at + skip - begin, Math.min(long - skip, begin + now[0].length - at - skip)];
				for (const side of now) side.fill(0, into, into + many);
				sidesOf(sample.numberOfChannels).forEach((parts, planeIndex) => {
					if (!parts.some(Boolean)) return;
					sample.copyTo(one, { planeIndex, format: "f32-planar" });
					now.forEach((side, c) => {
						if (parts[c]) for (let i = 0; i < many; i++) side[into + i] += parts[c] * one[skip + i];
					});
				});
				skip += many;
				if (into + many === now[0].length) yield done();
			}
		} finally {
			sample.close();
		}
	}
	while (begin < last) yield done();
}
