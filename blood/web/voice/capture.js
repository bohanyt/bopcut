// Loaded by microphone.js into the thread that hears the microphone: what comes in goes out as pieces of 16-bit samples,
// and at once into the memory that the page can read (tail.js).
import { Ring } from "./tail.js";

/** So many pieces a second. What a page that dies loses is at most the last one. */
const PIECES = 10;

class Capture extends AudioWorkletProcessor {
	constructor({ processorOptions: { ring } = {} } = {}) {
		super();
		this.ring = ring ? new Ring(ring) : null;
		this.size = Math.round(sampleRate / PIECES);
		this.going = true;
		this.begin();
		this.port.onmessage = ({ data }) => {
			// All that is here goes out now, and an empty piece when there is nothing.
			if (data.flush) this.send(true);
			if (data.stop) this.going = false;
		};
	}

	begin() {
		this.samples = new Int16Array(this.size);
		this.count = 0;
		this.frame = null;
		this.ms = null;
	}

	send(last) {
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
		}
		this.ring?.done(currentFrame, 128, Date.now());
		return true;
	}
}

registerProcessor("bopcut-voice", Capture);
