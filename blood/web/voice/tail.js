// The last seconds of the microphone in memory that two threads share: its own thread (capture.js) writes what it hears at
// once, and the page reads it at once, also when it is so busy drawing that the pieces have not come yet. So a page that
// is closed in the middle of a word still gets the end of it (`goes` of recorder.js).
//
// Three numbers: the first frame that was written, the last block of frames and when that came. Then how many frames there
// are, the rate, and the samples, each in its place by its frame. tail-worker.js writes the same into a file.

const SECONDS = 20;
/** The oldest of them may be written over while they are read, in seconds. */
const MARGIN = 0.5;
export const COUNT = 24;
export const SAMPLES = 32;
/** The folder of those files, in what the browser keeps for this site. */
export const FOLDER = "bopcut-voice";

/** The memory for it, or null where a page can't share any. */
export function sharedRing(rate) {
	if (!globalThis.crossOriginIsolated || typeof SharedArrayBuffer !== "function") return null;
	const memory = new SharedArrayBuffer(SAMPLES + Math.round(SECONDS * rate) * 2);
	new Int32Array(memory, COUNT, 2)[1] = rate;
	return memory;
}

export class Ring {
	constructor(memory) {
		this.facts = new Float64Array(memory, 0, 3);
		this.count = new Int32Array(memory, COUNT, 2);
		this.samples = new Int16Array(memory, SAMPLES);
		// Another microphone wrote into it before, and this one goes on.
		this.isOn = this.count[0] > 0;
	}

	/** Nothing was heard from where it ends up to `frame`. */
	skip(frame) {
		if (!this.isOn) return;
		const size = this.samples.length;
		const end = frame - this.facts[0];
		for (let at = Math.max(Atomics.load(this.count, 0), end - size); at < end; at++) this.samples[at % size] = 0;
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
	after(from) {
		const end = Atomics.load(this.count, 0);
		const rate = this.count[1];
		const [start, last, ms] = this.facts;
		const size = this.samples.length;
		const first = Math.max(0, from - start, end - size + Math.round(MARGIN * rate));
		if (first >= end) return null;
		const samples = Int16Array.from({ length: end - first }, (_, i) => this.samples[(first + i) % size]);
		const frame = start + first;
		return { frame, ms: ms - ((last - frame) / rate) * 1000, samples };
	}
}
