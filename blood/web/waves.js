// How loud the files are as they go on, for every drawing of a sound: on the clips of the timeline (clip-waves.js) and in
// the window that opens a file (trimmer.js). A file is heard once, in a worker, and what is known so far can be drawn.
import { report, wake } from "./bridge.js";
import { addressOf, media } from "./media.js";
import { isOpen } from "./quiet.js";
import { TOPS } from "./tops.js";

/** So many files are heard at a time, and none begins while the timeline plays or the preview has no picture yet. */
const AT_ONCE = 2;
const LATER = 500;
/** A look over many tops goes over the highest of each so many. */
const FEW = 32;

class Wave {
	/** How many tops are known, whether that is all, and why there are no more. */
	count = 0;
	whole = false;
	error = "";
	#tops;
	#few;

	constructor(key, address, track, seconds) {
		Object.assign(this, { key, address, track });
		this.#make(Math.ceil(seconds * TOPS) + 1);
	}

	#make(size) {
		const [tops, few] = [this.#tops, this.#few];
		this.#tops = new Uint8Array(size);
		this.#few = new Uint8Array(Math.ceil(size / FEW));
		if (!tops) return;
		this.#tops.set(tops);
		this.#few.set(few);
	}

	add(tops) {
		const size = this.count + tops.length;
		if (size > this.#tops.length) this.#make(size * 2);
		this.#tops.set(tops, this.count);
		for (let i = this.count; i < size; i++) {
			const at = Math.floor(i / FEW);
			this.#few[at] = Math.max(this.#few[at], this.#tops[i]);
		}
		this.count = size;
	}

	/** Nothing is known of it any more. */
	empty() {
		this.#tops.fill(0);
		this.#few.fill(0);
		Object.assign(this, { count: 0, whole: false, error: "" });
	}

	/** Whether all there is to know up to a second is known. */
	reaches(second) {
		return this.whole || second * TOPS < this.count;
	}

	/** How loud it gets between two seconds, from 0 to 1. */
	top(from, to) {
		const [first, last] = [from * TOPS, to * TOPS];
		if (last - first < 1) {
			// Between two tops, in a straight line.
			const at = (first + last) / 2 - 0.5;
			const i = Math.floor(at);
			const one = this.#tops[Math.max(i, 0)] ?? 0;
			const next = this.#tops[Math.min(i + 1, this.count - 1)] ?? 0;
			return (one + (next - one) * (at - i)) / 255;
		}
		let i = Math.max(0, Math.floor(first));
		const end = Math.min(this.count, Math.ceil(last));
		let top = 0;
		while (i < end) {
			if (i % FEW === 0 && i + FEW <= end) {
				top = Math.max(top, this.#few[i / FEW]);
				i += FEW;
			} else top = Math.max(top, this.#tops[i++]);
		}
		return top / 255;
	}
}

const waves = new Map();
const listeners = new Set();
let waiting = [];
const heard = new Map();
let worker = null;
let emptied = 0;
let timer = 0;
/** For the checks: how many files were heard, and how many of those this browser knew. */
export const counted = { heard: 0, kept: 0 };

/**
 * The sound of a file: `source` "media" and its id, or "library" and its address, and which audio track of it. Null for one
 * without sound. Whoever draws it is woken when more of it is known.
 */
export function waveOf(source, name, track = 0) {
	if (emptied !== media.emptied) forget();
	const file = source === "media" ? media.get(name) : null;
	if (source === "media" && (!file?.url || file.silent || !["video", "sound"].includes(file.what))) return null;
	const address = new URL(file ? file.url : addressOf("sound", name), document.baseURI).href;
	const key = `${track} ${address}`;
	const known = waves.get(key);
	if (known) return known;
	const wave = new Wave(key, address, track, file?.seconds ?? 10);
	waves.set(key, wave);
	waiting.push(wave);
	next();
	return wave;
}

/** The server is heard again: what could not be listened to meanwhile is listened to now. */
export function wavesAgain() {
	for (const wave of waves.values()) {
		if (!wave.error) continue;
		wave.empty();
		waiting.push(wave);
	}
	next();
}

/** Calls `listener(wave)` when more of one is known. */
export const onWaves = (listener) => listeners.add(listener);

/** Whether every sound that was asked for is known. */
export const wavesReady = () => !waiting.length && !heard.size;

function forget() {
	emptied = media.emptied;
	worker?.terminate();
	worker = null;
	waves.clear();
	heard.clear();
	waiting = [];
}

function next() {
	if (!waiting.length || heard.size >= AT_ONCE) return;
	if (report()?.playing || !isOpen()) {
		timer ||= setTimeout(() => {
			timer = 0;
			next();
		}, LATER);
		return;
	}
	// What was asked for last is what somebody looks at.
	const wave = waiting.pop();
	heard.set(wave.key, wave);
	counted.heard++;
	worker ??= start();
	// A worker has no import map: the page tells it where the reader of media files is.
	worker.postMessage({ key: wave.key, address: wave.address, track: wave.track, reader: import.meta.resolve("mediabunny") });
	next();
}

function start() {
	const made = new Worker(new URL("./waves-worker.js", import.meta.url), { type: "module" });
	made.onmessage = ({ data }) => {
		const wave = heard.get(data.key);
		if (!wave) return;
		if (data.tops) wave.add(data.tops);
		if (data.kept) counted.kept++;
		if (data.whole || data.error) end(wave, data.error);
		else tell(wave);
	};
	made.onerror = (event) => {
		event.preventDefault();
		made.terminate();
		if (worker === made) worker = null;
		for (const wave of [...heard.values()]) end(wave, event.message || "the listening could not start");
	};
	return made;
}

function end(wave, error = "") {
	heard.delete(wave.key);
	wave.whole = true;
	wave.error = error;
	if (error) console.info(`No drawing of the sound of ${wave.address}: ${error}`);
	tell(wave);
	next();
}

function tell(wave) {
	for (const listener of listeners) listener(wave);
	wake();
}

/** How high a sound is drawn, from 0 to 1. Soft ones can be seen too. */
export const heightOf = (loud) => Math.min(1, loud) ** 0.65;

/**
 * Draws what is known between two seconds over the width of the canvas: around the line `middle`, as high as `high` to each
 * side at most, or only upward from it.
 */
export function drawWave(ink, wave, [from, to], { middle, high, upward = false }) {
	const wide = ink.canvas.width;
	const step = (to - from) / wide;
	ink.beginPath();
	for (let x = 0; x < wide; x++) {
		const first = from + x * step;
		if (first * TOPS >= wave.count) break;
		const tall = Math.max(0.5, heightOf(wave.top(first, first + step)) * high);
		ink.rect(x, middle - tall, 1, upward ? tall : 2 * tall);
	}
	ink.fill();
}
