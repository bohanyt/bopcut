// Loaded by microphone.js into the thread that hears the microphone: what comes in goes out as pieces of 16-bit samples,
// and at once into the memory that the page can read (tail.js).
import { Ring } from "./tail.js";

/** So many pieces a second. */
const PIECES = 10;
/**
 * So many times a second a piece goes out by the line that passes the page, as far as it has come: what a browser that dies
 * loses is at most that much.
 */
const PARTS = 50;

class Capture extends AudioWorkletProcessor {
	/** `after`: a piece `{ frame, ms }` of the microphone before this one in the same take. The frames go on from it by the clock. */
	constructor({ processorOptions: { ring, after } = {} } = {}) {
		super();
		this.ahead = after ? Math.max(0, Math.round(after.frame + ((Date.now() - after.ms) / 1000) * sampleRate)) - currentFrame : 0;
		/** So many samples in a row were exactly zero. A microphone that hears a quiet room gives none such for long. */
		this.zeros = 0;
		this.ring = ring ? new Ring(ring) : null;
		this.ring?.skip(currentFrame + this.ahead);
		this.size = Math.round(sampleRate / PIECES);
		this.part = Math.round(sampleRate / PARTS);
		this.going = true;
		this.begin();
		this.port.onmessage = ({ data }) => {
			// All that is here goes out now, and an empty piece when there is nothing.
			if (data.flush) this.send(true);
			if (data.stop) this.going = false;
			if (data.line) this.line = data.line;
		};
	}

	begin() {
		this.samples = new Int16Array(this.size);
		this.count = 0;
		this.frame = null;
		this.ms = null;
	}

	/** `isWhole`: nothing more comes to this piece. */
	store(isWhole) {
		if (this.count) this.line?.postMessage({ frame: this.frame, ms: this.ms, samples: this.samples.slice(0, this.count), isWhole });
	}

	send(last) {
		this.store(true);
		const samples = this.samples.slice(0, this.count);
		this.port.postMessage({ frame: this.frame ?? currentFrame + this.ahead, ms: this.ms ?? Date.now(), samples, zeros: this.zeros, last }, [samples.buffer]);
		this.begin();
	}

	process([input]) {
		if (!this.going) return false;
		// No channel at all is a microphone that sends nothing: silence, so that time goes on.
		const heard = input[0];
		const frame = currentFrame + this.ahead;
		for (let i = 0; i < 128; i++) {
			if (this.count === 0) {
				this.frame = frame + i;
				this.ms = Date.now();
			}
			const x = heard ? Math.max(-1, Math.min(1, heard[i])) : 0;
			const sample = Math.round(x * 32767);
			this.zeros = x === 0 ? this.zeros + 1 : 0;
			this.samples[this.count++] = sample;
			this.ring?.write(frame, i, sample);
			if (this.count === this.size) this.send(false);
			else if (this.count % this.part === 0) this.store(false);
		}
		this.ring?.done(frame, 128, Date.now());
		return true;
	}
}

registerProcessor("bopcut-voice", Capture);
