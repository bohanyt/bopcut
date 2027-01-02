// Decodes the sound of a file in blocks, by time: for the mix (sound.js) in the page, and beside it in a worker
// (sound-worker.js). It gets the file reader handed in, since a worker has no import map.
import { inputOf } from "./parts.js";

/** A file is decoded in blocks of this many seconds. */
export const BLOCK = 4;
/** Bytes of a file kept in memory. */
const CACHE = 16 * 1024 * 1024;
/**
 * A block is decoded so many seconds further than somebody asked for. Then its decoder waits so many milliseconds for who
 * wants more, and goes. The next one begins so many seconds earlier, as decoders need some past.
 */
const FURTHER = 1;
const RESTS = 3000;
const AGAIN = 0.1;

/**
 * Opens the audio track `number` of a file, from 0. Answers `{ input, sink, rate, channels, seconds, frames }`, `frames` being the samples of a
 * block, or null for a file without sound, which is no fault. `changed()` is told when it has other bytes now.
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
		return { input, rate, channels: track.numberOfChannels, seconds: await track.computeDuration(), frames: Math.round(BLOCK * rate), sink: new reader.AudioSampleSink(track) };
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
	#isAtWork = false;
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
	}

	/** Somebody wants the first `count` samples. */
	want(count) {
		this.#wanted = Math.max(this.#wanted, count);
		this.#wake();
		if (!this.#isAtWork && !this.#isWhole && this.#there < this.#wanted) this.#work();
	}

	/** Nobody wants any more of it. */
	leave() {
		this.#isLeft = true;
		this.#wake();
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

	async #work() {
		this.#isAtWork = true;
		const { sink, rate, frames } = this.#file;
		const start = this.#index * BLOCK;
		let [one, two] = [new Float32Array(0), new Float32Array(0)];
		let error = null;
		try {
			while (!this.#isLeft && !this.#isWhole && this.#there < this.#wanted) {
				const already = this.#there;
				let rests = false;
				for await (const sample of sink.samples(already ? Math.max(0, start + already / rate - AGAIN) : start, start + BLOCK)) {
					const count = sample.numberOfFrames;
					const at = Math.round(sample.timestamp * rate) - this.#index * frames;
					if (one.length < count) [one, two] = [new Float32Array(count), new Float32Array(count)];
					const [from, to] = [Math.max(0, already - at), Math.min(count, frames - at)];
					if (to > from) {
						sample.copyTo(one, { planeIndex: 0, format: "f32-planar" });
						const isMono = sample.numberOfChannels < 2;
						if (!isMono) sample.copyTo(two, { planeIndex: 1, format: "f32-planar" });
						this.#there = at + to;
						this.#put(at + from, one.subarray(from, to), (isMono ? one : two).subarray(from, to));
					}
					sample.close();
					rests = !(await this.#isWanted());
					if (rests) break;
				}
				if (!rests) this.#isWhole = true;
			}
		} catch (e) {
			this.#isWhole = true;
			error = e;
		}
		this.#isAtWork = false;
		if (this.#isWhole) this.#ends(error);
	}
}
