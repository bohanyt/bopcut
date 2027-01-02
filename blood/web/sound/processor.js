// Loaded by `ready` of sound.js into the thread that makes the sound: a `Chain` as a node of Web Audio.

import { Chain } from "./chain.js";
import { Loudness } from "./loudness.js";

/** After the sound has ended and faded, and so many seconds more, an effect is as good as new. */
const FORGETS = 12;

class Effects extends AudioWorkletProcessor {
	constructor({ processorOptions: { settings, end, zero } }) {
		super();
		/** The frame of the context at which the timeline begins. The chain counts from there. */
		this.zero = Math.round(zero * sampleRate);
		this.settings = settings;
		this.end = end ?? Infinity;
		this.chain = new Chain(sampleRate, settings, 0, this.ends);
		this.silent = Infinity;
		this.meters = false;
		this.since = 0;
		this.going = true;
		this.port.onmessage = ({ data }) => {
			if (data.settings) {
				this.settings = data.settings;
				this.chain.set(data.settings);
			}
			if ("end" in data) {
				this.end = data.end ?? Infinity;
				this.chain.end = this.ends;
			}
			if ("meter" in data) this.meters = data.meter;
			if (data.stop) this.going = false;
		};
	}

	/** The frame of the timeline at which the clip ends. */
	get ends() {
		return Math.round(this.end * sampleRate) - this.zero;
	}

	process([input], [output]) {
		if (!this.going) return false;
		const [left, right] = [output[0], output[1] ?? output[0]];
		const count = left.length;
		let hears = false;
		if (input.length) {
			left.set(input[0]);
			if (right !== left) right.set(input[1] ?? input[0]);
			for (let i = 0; i < count && !hears; i++) hears = left[i] !== 0 || right[i] !== 0;
		}
		if (hears) {
			if (this.silent === Infinity) this.chain = new Chain(sampleRate, this.settings, currentFrame - this.zero, this.ends);
			this.silent = 0;
		} else {
			if (this.silent > (this.chain.tail + FORGETS) * sampleRate) this.silent = Infinity;
			// Nothing in, nothing left to ring: no work until a sound comes.
			if (this.silent === Infinity) return true;
			this.silent += count;
		}
		this.chain.run(left, right);

		const over = currentFrame + count - Math.round((this.end + this.chain.tail) * sampleRate);
		if (over > 0) {
			// The clip has ended, and its reverb: down to silence in a few milliseconds.
			const fade = 0.004 * sampleRate;
			for (let i = 0; i < count; i++) {
				const gain = Math.min(1, Math.max(0, 1 - (over - count + i) / fade));
				left[i] *= gain;
				if (right !== left) right[i] *= gain;
			}
		}
		if (this.meters && (this.since += count) >= sampleRate / 20) {
			this.since = 0;
			this.port.postMessage(this.chain.read());
		}
		return true;
	}
}

registerProcessor("bopcut-effects", Effects);

const top = (side) => {
	let most = 0;
	for (let i = 0; i < side.length; i++) most = Math.max(most, Math.abs(side[i]));
	return most;
};

/** Hears what goes into it and says ten times a second how loud that is. */
class Meter extends AudioWorkletProcessor {
	constructor() {
		super();
		this.loudness = new Loudness(sampleRate);
		this.since = 0;
		this.going = true;
		this.none = new Float32Array(128);
		this.sides = [0, 0];
		this.port.onmessage = ({ data }) => {
			if (data.stop) this.going = false;
			if (data.afresh) this.loudness = new Loudness(sampleRate);
		};
	}

	process([input]) {
		if (!this.going) return false;
		const [left, right] = [input[0] ?? this.none, input[1] ?? input[0] ?? this.none];
		this.loudness.add(left, right);
		this.sides = [Math.max(this.sides[0], top(left)), Math.max(this.sides[1], top(right))];
		if ((this.since += 128) >= sampleRate / 10) {
			this.since = 0;
			const { now, short, whole, top: peak } = this.loudness;
			this.port.postMessage({ lufs: now, short, whole, peak, sides: this.sides });
			this.sides = [0, 0];
		}
		return true;
	}
}

registerProcessor("bopcut-loudness", Meter);
