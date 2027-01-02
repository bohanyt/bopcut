// The last seconds of the microphone in memory that two threads share: its own thread (capture.js) writes what it hears at
// once, and the page reads it at once, also when it is so busy drawing that the pieces have not come yet. So a page that
// is closed in the middle of a word still gets the end of it (`goes` of recorder.js).
//
// Three numbers: the first frame that was written, the last block of frames and when that came. Then how many frames there
// are, and the samples, each in its place by its frame.

const SECONDS = 20;
/** The oldest of them may be written over while they are read, in seconds. */
const MARGIN = 0.5;
const COUNT = 24;
const SAMPLES = 32;

/** The memory for it, or null where a page can't share any. */
export const sharedRing = (rate) => (globalThis.crossOriginIsolated && typeof SharedArrayBuffer === "function" ? new SharedArrayBuffer(SAMPLES + Math.round(SECONDS * rate) * 2) : null);

export class Ring {
	constructor(memory) {
		this.facts = new Float64Array(memory, 0, 3);
		this.count = new Int32Array(memory, COUNT, 1);
		this.samples = new Int16Array(memory, SAMPLES);
	}

	/** Writes sample `i` of the block that begins at `frame`. */
	write(frame, i, sample) {
		if (!this.isOn) {
			this.isOn = true;
			this.facts[0] = frame;
		}
		this.samples[(frame - this.facts[0] + i) % this.samples.length] = sample;
	}

	/** The block of `length` frames is there. */
	done(frame, length, ms) {
		this.facts[1] = frame;
		this.facts[2] = ms;
		Atomics.store(this.count, 0, frame - this.facts[0] + length);
	}

	/** What came from the frame `from` on, as a piece of a take: `{ frame, ms, samples }`. Null when that is nothing. */
	after(from, rate) {
		const end = Atomics.load(this.count, 0);
		const [start, last, ms] = this.facts;
		const size = this.samples.length;
		const first = Math.max(0, from - start, end - size + Math.round(MARGIN * rate));
		if (first >= end) return null;
		const samples = Int16Array.from({ length: end - first }, (_, i) => this.samples[(first + i) % size]);
		const frame = start + first;
		return { frame, ms: ms - ((last - frame) / rate) * 1000, samples };
	}
}
