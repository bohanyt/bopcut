// Decodes the sound of a file in blocks, by time: for the mix (sound.js) in the page, and beside it in a worker
// (sound-worker.js). It gets the file reader handed in, since a worker has no import map.
import { sidesOf } from "../sound/sides.js";
import { mp3Front } from "./mp3-front.js";
import { Onward } from "./onward.js";
import { inputOf } from "./parts.js";

/** A file is decoded in blocks of this many seconds. */
export const BLOCK = 4;
/** What was not decoded right after what is before it may lie a hair beside that: each goes on for so many seconds, in which it gives way to the next. */
export const OVER = 0.01;
/** Bytes of a file kept in memory. */
const CACHE = 16 * 1024 * 1024;
/** So many seconds are decoded and handed over together. A block is a whole number of them, and they have no rounding. */
const STEP = 0.25;
/** A block is decoded so many seconds further than somebody asked for. */
const FURTHER = 1;

/**
 * Opens the audio track `number` of a file, from 0. Answers what `Decoding` needs, with `{ rate, channels, seconds, frames, over }`: a block
 * has `frames` samples, and `over` more that belong to the next one too. Null for a file without sound, which is no
 * fault. `changed()` is told when it has other bytes now.
 */
export async function openSound(reader, address, number, changed) {
	const input = inputOf(reader, address, { cache: CACHE, changed });
	try {
		const track = (number && (await input.getAudioTracks())[number]) || (await input.getPrimaryAudioTrack());
		if (!track) {
			input.dispose();
			return null;
		}
		if (!(await track.canDecode())) throw Error(`this browser cannot decode it${track.codec ? ` (${track.codec})` : ""}`);
		const rate = track.sampleRate;
		const row = new Onward(new reader.AudioSampleSink(track), await track.getFirstTimestamp());
		return {
			rate,
			channels: track.numberOfChannels,
			seconds: await track.computeDuration(),
			frames: Math.round(BLOCK * rate),
			over: Math.round(OVER * rate),
			front: track.codec === "mp3" ? (await mp3Front(address)) / rate : 0,
			row,
			/** By the number of a block: the end of what is at work on it. */
			working: new Map(),
			/** Lets go of the decoders that wait for what comes next. */
			rest: () => row.close(),
			close() {
				row.close();
				input.dispose();
			},
		};
	} catch (e) {
		input.dispose();
		throw e;
	}
}

/** One block of a file that is open: decoded as far as somebody wants it, and some more. */
export class Decoding {
	/** So many samples were put, in so many steps, and so many are wanted. */
	#there = 0;
	#steps = 0;
	#wanted = 0;
	/** What the last step has of the next one: a side each. */
	#tail = null;
	#isWhole = false;
	#isAtWork = false;
	#isLeft = false;
	#file;
	#index;
	#put;
	#ends;

	/**
	 * `put(at, left, right)` gets the samples one stretch after the other, `at` counted in the block. They are whoever's gets them; of one
	 * channel both are the same array. `ends(error)` is called when there is no more, with what was wrong if something was.
	 */
	constructor(file, index, { put, ends }) {
		[this.#file, this.#index, this.#put, this.#ends] = [file, index, put, ends];
	}

	/** Somebody wants the first `count` samples. */
	want(count) {
		this.#wanted = Math.max(this.#wanted, count);
		if (this.#isAtWork || this.#isLeft || this.#isWhole || this.#there >= this.#wanted) return;
		this.#isAtWork = true;
		const { working } = this.#file;
		// The block before this one may be on its way to its end: then it goes on from there with the same decoder.
		const mine = this.#work(this.#steps ? null : working.get(this.#index - 1)).then(() => {
			if (working.get(this.#index) === mine) working.delete(this.#index);
		});
		working.set(this.#index, mine);
	}

	/** Nobody wants any more of it. */
	leave() {
		this.#isLeft = true;
	}

	async #work(before) {
		let error = null;
		try {
			await before;
			while (!this.#isLeft && !this.#isWhole && this.#there < this.#wanted + FURTHER * this.#file.rate) await this.#next();
		} catch (e) {
			this.#isWhole = true;
			error = e;
		}
		this.#isAtWork = false;
		if (this.#isWhole && !this.#isLeft) this.#ends(error);
	}

	async #next() {
		const { row, rate, frames, over, front, seconds } = this.#file;
		const all = BLOCK / STEP;
		const nth = this.#index * all + this.#steps;
		const [from, to] = [nth * STEP + front, (nth + 1) * STEP + front];
		if (from >= seconds) return void (this.#isWhole = true);
		const isLast = this.#steps === all - 1;
		const begin = this.#there;
		const end = isLast ? frames : Math.round((this.#steps + 1) * STEP * rate);
		const long = end - begin + over;
		const sides = [new Float32Array(long), new Float32Array(long)];
		let isMono = true;
		let one = new Float32Array(0);
		await row.read(from, to, OVER, (sample) => {
			const count = sample.numberOfFrames;
			const at = Math.round((sample.timestamp - front) * rate) - this.#index * frames - begin;
			const [first, last] = [Math.max(0, -at), Math.min(count, long - at)];
			if (last <= first) return;
			if (one.length < count) one = new Float32Array(count);
			isMono &&= sample.numberOfChannels === 1;
			for (const side of sides) side.fill(0, at + first, at + last);
			sidesOf(sample.numberOfChannels).forEach((shares, planeIndex) => {
				if (!shares.some(Boolean)) return;
				sample.copyTo(one, { planeIndex, format: "f32-planar" });
				sides.forEach((side, s) => {
					if (shares[s]) for (let i = first; i < last; i++) side[at + i] += shares[s] * one[i];
				});
			});
		});
		if (this.#isLeft) return;
		// From the same decoder both are the same, and this changes nothing.
		if (this.#tail)
			sides.forEach((side, s) => {
				const gone = this.#tail.sides[s];
				for (let i = 0; i < over; i++) side[i] = gone[i] + ((side[i] - gone[i]) * (i + 1)) / (over + 1);
			});
		const isOne = isMono && (this.#tail?.isMono ?? true);
		const many = isLast ? long : end - begin;
		const [left, right] = sides.map((side, s) => (s && isOne ? null : side.slice(0, many)));
		this.#tail = isLast ? null : { sides: sides.map((side) => side.slice(end - begin)), isMono };
		this.#steps++;
		this.#there = begin + many;
		this.#isWhole = isLast;
		this.#put(begin, left, right ?? left);
	}
}
