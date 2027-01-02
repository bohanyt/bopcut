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
	constructor({ processorOptions: { ring } = {} } = {}) {
		super();
		this.ring = ring ? new Ring(ring) : null;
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
		this.port.postMessage({ frame: this.frame ?? currentFrame, ms: this.ms ?? Date.now(), samples, last }, [samples.buffer]);
		this.begin();
	}

	process([input]) {
		if (!this.going) return false;
		// No channel at all is a microphone that sends nothing: silence, so that time goes on.
		const heard = input[0];
		for (let i = 0; i < 128; i++) {
			if (this.count === 0) {
				this.frame = currentFrame + i;
				this.ms = Date.now();
			}
			const x = heard ? Math.max(-1, Math.min(1, heard[i])) : 0;
			const sample = Math.round(x * 32767);
			this.samples[this.count++] = sample;
			this.ring?.write(currentFrame, i, sample);
			if (this.count === this.size) this.send(false);
			else if (this.count % this.part === 0) this.store(false);
		}
		this.ring?.done(currentFrame, 128, Date.now());
		return true;
	}
}

registerProcessor("bopcut-voice", Capture);
