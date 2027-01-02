// Encodes the pictures of a page with the graphics card of the computer, where the browser itself can't: they go to a
// server on the same computer, which has an FFmpeg do it, and come back as H.264. README.md has the contract.
//
//   const encoder = await openEncoder({ address, device, width, height, fps, bitrate, coded, signal });
//   if (!encoder) …                     // no card, no FFmpeg, no server: encode as ever
//   await encoder.add(canvas);          // once for each picture, in order
//   await encoder.end();                // every picture has come back
//   encoder.close();                    // always: also in the middle
//
// Nothing here knows who uses it.

import { Nv12, readsRight } from "./nv12.js";

/** So many pictures are on their way at once: one is drawn, one goes over, one is taken in. */
const MOST = 3;
/** So many coded pictures may wait for `coded`. */
const WAITING = 60;
/** The server has found out what works here after so many milliseconds. */
const OPENS = 45000;
/** A server that says nothing for so long while it has pictures is not waited for. What the computer sleeps through does not count. */
const QUIET = 45000;

/** What goes wrong with the encoder alone: the pictures are all right, and another encoder can have them. */
export class EncoderError extends Error {
	name = "EncoderError";
}

/** Whether the browser gets at the encoder of a card by itself: then nothing is gained here. */
async function hasOwn({ width, height, fps, bitrate }) {
	if (typeof VideoEncoder !== "function") return false;
	const asked = { codec: "avc1.640033", width, height, framerate: fps, bitrate, hardwareAcceleration: "prefer-hardware" };
	return VideoEncoder.isConfigSupported(asked).then(({ supported }) => supported === true, () => false);
}

/** Nobody else encodes: says why, and answers null. */
function alone(why) {
	console.info(`The browser encodes by itself: ${why}`);
	return null;
}

/** The profile and the level as the first picture says them, as a browser names them: "avc1.640033". */
function nameOf(bytes) {
	for (let at = bytes.indexOf(1); at >= 0; at = bytes.indexOf(1, at + 1)) if (at > 1 && !bytes[at - 1] && !bytes[at - 2] && (bytes[at + 1] & 31) === 7) return `avc1.${[...bytes.subarray(at + 2, at + 5)].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
	throw new EncoderError("The first picture does not say what it is.");
}

/**
 * Answers null when nobody encodes such pictures with a card. `address` is where the server listens, a page's own one
 * when it is a path. `coded({ bytes, isKey, index, config })` gets each picture in order; `config` comes with the first
 * one and is what a `VideoDecoder` takes. It may answer a promise, which is waited for.
 */
export async function openEncoder({ address = "/encode", device, width, height, fps, bitrate, coded, signal = null, most = MOST, quiet = QUIET }) {
	if (!device || signal?.aborted || width % 2 || height % 2) return null;
	if (await hasOwn({ width, height, fps, bitrate })) return alone("it has an encoder of the card of its own.");
	if (!(await readsRight(device))) return alone("the pictures can't be read from this card.");
	const url = new URL(address, location.href);
	url.protocol = url.protocol.replace("http", "ws");
	url.search = new URLSearchParams({ width, height, fps, bitrate: Math.round(bitrate) });
	const socket = new WebSocket(url);
	socket.binaryType = "arraybuffer";
	const by = await new Promise((done) => {
		const late = setTimeout(done, OPENS, "");
		const over = () => done("");
		signal?.addEventListener("abort", over, { once: true });
		socket.onclose = over;
		socket.onmessage = ({ data }) => {
			const { by = "", why } = JSON.parse(data);
			if (why) alone(why);
			clearTimeout(late);
			done(by);
		};
	});
	if (!by || signal?.aborted) {
		socket.close();
		return null;
	}
	try {
		return new Encoder({ socket, by, device, width, height, coded, signal, most, quiet });
	} catch (error) {
		socket.close();
		return alone(error.message);
	}
}

class Encoder {
	#socket;
	#reader;
	#most;
	#coded;
	#size;
	#failure = null;
	#added = 0;
	#sent = 0;
	#took = 0;
	#back = 0;
	#handled = 0;
	/** How many pictures the server says it gave back, once it has given all. */
	#ends = -1;
	#sending = Promise.resolve();
	#handling = Promise.resolve();
	#wakes = new Set();
	#watch;
	#isEnding = false;
	#signal;
	#stopped = () => this.#fail(this.#signal.reason);

	constructor({ socket, by, device, width, height, coded, signal, most, quiet }) {
		this.#signal = signal;
		this.by = by;
		this.#socket = socket;
		this.#size = { codedWidth: width, codedHeight: height };
		this.#most = most;
		this.#coded = coded;
		this.#reader = new Nv12(device, { width, height, most });
		socket.onmessage = ({ data }) => this.#heard(data);
		socket.onclose = () => this.#ends < 0 && this.#fail(new EncoderError("The server went away."));
		signal?.addEventListener("abort", this.#stopped);
		let looked = performance.now();
		let still = 0;
		let count = -1;
		this.#watch = setInterval(() => {
			const now = performance.now();
			const heard = this.#took + this.#back;
			const isOwed = this.#sent > this.#took || (this.#isEnding && this.#ends < 0);
			still = isOwed && heard === count ? still + Math.min(now - looked, 2000) : 0;
			[looked, count] = [now, heard];
			if (still > quiet) this.#fail(new EncoderError("The encoder stopped answering."));
		}, 1000);
	}

	#heard(data) {
		if (typeof data === "string") {
			const { took, end, why } = JSON.parse(data);
			if (took) this.#took = took;
			if (why) this.#fail(new EncoderError(why));
			if (end !== undefined) this.#ends = end;
			this.#wake();
			return;
		}
		const index = this.#back++;
		const bytes = new Uint8Array(data, 1);
		const isKey = new Uint8Array(data, 0, 1)[0] === 1;
		this.#handling = this.#handling
			.then(async () => {
				if (this.#failure) return;
				// As the browser's own encoder says it of a canvas.
				const config = index ? undefined : { codec: nameOf(bytes), ...this.#size, colorSpace: { primaries: "bt709", transfer: "iec61966-2-1", matrix: "bt709", fullRange: false } };
				await this.#coded({ bytes, isKey, index, config });
				this.#handled++;
				this.#wake();
			})
			.catch((error) => this.#fail(error));
	}

	/** The first failure counts, and everybody who waits hears it. */
	#fail(error) {
		this.#failure ??= error;
		this.#wake();
	}

	#wake() {
		for (const wake of this.#wakes) wake();
		this.#wakes.clear();
	}

	async #until(isSo) {
		for (;;) {
			if (this.#failure) throw this.#failure;
			if (isSo()) return;
			await new Promise((done) => this.#wakes.add(done));
		}
	}

	/** Takes a canvas or a VideoFrame as it is now. It is over when there is room for the next one. */
	async add(image) {
		if (this.#failure) throw this.#failure;
		this.#added++;
		// It is read before anything is waited for: a canvas need not keep its picture longer than that.
		const read = this.#reader.read(image);
		read.catch(() => {});
		this.#sending = this.#sending
			.then(async () => {
				const { bytes, letGo } = await read;
				if (!this.#failure) {
					this.#socket.send(bytes);
					this.#sent++;
				}
				letGo();
			})
			.catch((error) => this.#fail(new EncoderError(`The picture could not be read from the card: ${error.message}`)));
		await this.#until(() => this.#added - this.#took < this.#most && this.#back - this.#handled < WAITING);
	}

	/** It is over when every picture has come back and was handled. */
	async end() {
		await this.#sending;
		if (this.#failure) throw this.#failure;
		this.#isEnding = true;
		this.#socket.send("end");
		await this.#until(() => this.#ends >= 0);
		await this.#handling;
		if (this.#failure) throw this.#failure;
		if (this.#handled !== this.#added || this.#ends !== this.#added) throw new EncoderError(`${this.#handled} of ${this.#added} pictures came back.`);
	}

	/** Lets go of everything; the server ends what still runs. Answers when nothing is handed to `coded` any more. */
	async close() {
		clearInterval(this.#watch);
		this.#signal?.removeEventListener("abort", this.#stopped);
		this.#fail(new EncoderError("It was closed."));
		this.#socket.onclose = null;
		this.#socket.close();
		await Promise.all([this.#sending, this.#handling]);
		this.#reader.close();
	}
}
