// Decodes the sound of a file in blocks, by time: for the mix (sound.js) in the page, and beside it in a worker
// (sound-worker.js). It gets the file reader handed in, since a worker has no import map.
import { sidesOf } from "../sound/sides.js";
import { mp3Front } from "./mp3-front.js";
import { Onward } from "./onward.js";
import { inputOf } from "./parts.js";

/** A file is decoded in blocks of this many seconds. */
export const BLOCK = 4;
/** Bytes of a file kept in memory. */
const CACHE = 16 * 1024 * 1024;
/** A block that was not decoded right after the one before it may lie a hair beside that one: each goes on for so many seconds, in which it gives way to the next. */
export const OVER = 0.01;
/**
 * A block is decoded so many seconds further than somebody asked for. Then its decoder waits so many milliseconds for who
 * wants more, and goes.
 */
const FURTHER = 1;
const RESTS = 3000;

/**
 * Opens the audio track `number` of a file, from 0. Answers `{ row, front, rate, channels, seconds, frames, over, decodings, close }`, `frames`
 * being the samples of a block and `over` those it has beyond that, or null for a file without sound, which is no fault. `changed()` is told when it has other bytes now.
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
		const close = () => {
			row.close();
			input.dispose();
		};
		const front = track.codec === "mp3" ? (await mp3Front(address)) / rate : 0;
		return { row, front, rate, channels: track.numberOfChannels, seconds: await track.computeDuration(), frames: Math.round(BLOCK * rate), over: Math.round(OVER * rate), decodings: new Map(), close };
	} catch (e) {
		input.dispose();
		throw e;
	}
}

/** One block of a file that is open: decoded as far as somebody wants it, and some more. */
export class Decoding {
	/** So many samples were put, and so many are wanted. */
	#there = 0;
	#wanted = 0;
	#isWhole = false;
	/** Ends when nothing is decoded any more for now. Null while nothing is. */
	#work = null;
	#isLeft = false;
	#wake = () => {};
	#file;
	#index;
	#put;
	#ends;

	/**
	 * `put(at, left, right)` gets the samples one stretch after the other, `at` counted in the block, as views that are
	 * used again. `ends(error)` is called when there is no more, with what was wrong if something was.
	 */
	constructor(file, index, { put, ends }) {
		[this.#file, this.#index, this.#put, this.#ends] = [file, index, put, ends];
		file.decodings.set(index, this);
	}

	/** Somebody wants the first `count` samples. */
	want(count) {
		this.#wanted = Math.max(this.#wanted, count);
		this.#wake();
		if (!this.#work && !this.#isWhole && !this.#isLeft && this.#there < this.#wanted) this.#work = this.#decode().finally(() => (this.#work = null));
	}

	/** Nobody wants any more of it. */
	leave() {
		this.#isLeft = true;
		this.#wake();
		if (this.#file.decodings.get(this.#index) === this) this.#file.decodings.delete(this.#index);
		this.#file.row.forget(this.#at(BLOCK));
	}

	/** A second of this block, in the file. */
	#at(seconds) {
		return this.#index * BLOCK + seconds + this.#file.front;
	}

	/** Whether who wants more came in time. */
	async #isWanted() {
		for (const until = performance.now() + RESTS; !this.#isLeft && this.#there > this.#wanted + FURTHER * this.#file.rate; ) {
			const rest = until - performance.now();
			if (rest <= 0) return false;
			let timer = 0;
			await new Promise((done) => {
				this.#wake = done;
				timer = setTimeout(done, rest);
			});
			clearTimeout(timer);
		}
		return !this.#isLeft;
	}

	/** The block before this one is decoded to its end when it is under way: this one goes on from there with the same decoder. */
	async #afterTheOneBefore() {
		const before = this.#file.decodings.get(this.#index - 1);
		if (!before?.#work) return;
		before.want(this.#file.frames + this.#file.over);
		await before.#work;
	}

	async #decode() {
		const { row, front, rate, frames, over } = this.#file;
		let [one, left, right] = [new Float32Array(0), null, null];
		const take = (sample) => {
			const { numberOfFrames: count, numberOfChannels: channels } = sample;
			const at = Math.round((sample.timestamp - front) * rate) - this.#index * frames;
			const [from, to] = [Math.max(0, this.#there - at), Math.min(count, frames + over - at)];
			if (to <= from) return !this.#isLeft;
			if (one.length < count) [one, left, right] = [1, 2, 3].map(() => new Float32Array(count));
			if (channels > 1) for (const side of [left, right]) side.fill(0, from, to);
			sidesOf(channels).forEach(([l, r], planeIndex) => {
				if (!l && !r) return;
				sample.copyTo(one, { planeIndex, format: "f32-planar" });
				if (channels > 1)
					for (let i = from; i < to; i++) {
						left[i] += l * one[i];
						right[i] += r * one[i];
					}
			});
			this.#there = at + to;
			// One channel is the same view twice.
			const [l, r] = channels > 1 ? [left, right] : [one, one];
			this.#put(at + from, l.subarray(from, to), r.subarray(from, to));
			return this.#isWanted();
		};
		let error = null;
		try {
			await this.#afterTheOneBefore();
			while (!this.#isLeft && !this.#isWhole && this.#there < this.#wanted) this.#isWhole = await row.read(this.#at(this.#there / rate), this.#at(BLOCK), OVER, take);
		} catch (e) {
			this.#isWhole = true;
			error = e;
		}
		if (this.#isWhole) this.#ends(error);
	}
}
