// The thread of separate.js. The sound lies in the file of the background: a piece is read, its voice goes to the other
// file, and what is left of it is written back to its place.

import { closeSync, openSync, readSync, writeSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import { LEAST, quietIn, voiceApart } from "./voice-apart.js";

let isOver = false;
parentPort.on("message", () => {
	isOver = true;
	parentPort.close();
});

/** Where the samples of a WAV of 16 bits lie: `{ rate, channels, at, count }`. */
function lookInto(file) {
	const head = Buffer.alloc(4096);
	const many = readSync(file, head, 0, head.length, 0);
	let [rate, channels] = [0, 0];
	for (let at = 12; at + 8 <= many; ) {
		const [name, long] = [head.toString("latin1", at, at + 4), head.readUInt32LE(at + 4)];
		if (name === "fmt ") [channels, rate] = [head.readUInt16LE(at + 10), head.readUInt32LE(at + 12)];
		if (name === "data") return { rate, channels, at: at + 8, count: Math.floor(long / (2 * channels)), head: head.subarray(0, at + 8) };
		at += 8 + long + (long % 2);
	}
	throw Error("this is no sound that can be read");
}

async function work({ background, voice, words }) {
	const under = openSync(background, "r+");
	const over = openSync(voice, "w");
	try {
		const { rate, channels, at, count, head } = lookInto(under);
		if (quietIn(words, count / rate) < LEAST) return { why: "Somebody speaks all the time here. About a second without words is needed, to hear what plays under them. Send a longer part, or a clip that has such a moment." };
		writeSync(over, head, 0, head.length, 0);
		const step = 2 * channels;
		/** Whole samples from `from` on, as they are in the file; silence outside of it. */
		const raw = (from, many) => {
			const out = new Int16Array(many * channels);
			const [first, last] = [Math.max(0, from), Math.min(count, from + many)];
			if (last > first) readSync(under, new Uint8Array(out.buffer, (first - from) * step, (last - first) * step), 0, (last - first) * step, at + first * step);
			return out;
		};
		const read = (from, many) => {
			const all = raw(from, many);
			return Array.from({ length: channels }, (_, side) => Float32Array.from({ length: many }, (_, i) => all[i * channels + side] / 32768));
		};
		const put = (from, sides) => {
			const long = sides[0].length;
			const left = raw(from, long);
			const mine = new Int16Array(left.length);
			sides.forEach((one, side) => {
				for (let i = 0; i < long; i++) {
					const k = i * channels + side;
					const all = left[k];
					// The two add up to the sound, sample by sample, also where one of them would be too loud.
					mine[k] = Math.max(-32768, all - 32767, Math.min(32767, all + 32768, Math.round(one[i] * 32768)));
					left[k] = all - mine[k];
				}
			});
			writeSync(over, new Uint8Array(mine.buffer), 0, mine.length * 2, at + from * step);
			writeSync(under, new Uint8Array(left.buffer), 0, left.length * 2, at + from * step);
		};
		const told = async (share) => {
			parentPort.postMessage({ share, part: share });
			// Lets a word to stop come in.
			await new Promise((next) => setImmediate(next));
			if (isOver) throw Error("it was stopped");
		};
		return { how: await voiceApart({ rate, channels, count, read, put, words, told }) };
	} finally {
		closeSync(under);
		closeSync(over);
	}
}

try {
	parentPort.postMessage(await work(workerData));
} catch (error) {
	if (!isOver) parentPort.postMessage({ why: `The voice can't be taken apart: ${error.message}` });
}
