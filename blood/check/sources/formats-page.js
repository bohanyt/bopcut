// The page of the file kinds: one film written as each of them, and the GIF read again beside the film's own pictures.

import { FORMATS, openFilm, Show } from "../../web/sources/show.js";
import { address, kept, limited } from "./readers.js";

const report = { ready: false, formats: FORMATS };
window.check = report;
let [wasm, show, film] = [null, null, null];
/** The files that were written, by name. */
const written = new Map();

report.open = ({ text, files }) =>
	limited(
		(async () => {
			const { instance } = await WebAssembly.instantiateStreaming(fetch("/scratch/core.wasm"), {});
			wasm = instance.exports;
			wasm._initialize?.();
			film = openFilm(wasm, text, { files });
			show = await Show.open({ canvas: document.getElementById("film"), film, address });
		})(),
	);
report.change = (text) => {
	film.open(text);
	show.changed();
};

/** Writes the film. `stopAt`: the share at which it is stopped. `into`: "stream", else the memory. */
report.write = ({ name, stopAt = null, into = "memory", ...how }) =>
	limited(
		(async () => {
			const stop = new AbortController();
			const state = { parts: [], isClosed: false, isGivenUp: false };
			const writable = new WritableStream({ write: ({ position, data }) => void state.parts.push([position, data.slice()]), close: () => void (state.isClosed = true), abort: () => void (state.isGivenUp = true) });
			const shares = [];
			const progress = (share) => {
				shares.push(share);
				if (stopAt !== null && share >= stopAt) stop.abort();
			};
			const began = performance.now();
			const out = { made: null, failure: null };
			try {
				out.made = await show.export({ ...how, progress, signal: stop.signal, ...(into === "stream" ? { writable } : {}) });
				let bytes = out.made.bytes;
				if (into === "stream") {
					bytes = new Uint8Array(Math.max(...state.parts.map(([at, data]) => at + data.length)));
					for (const [at, data] of state.parts) bytes.set(data, at);
				}
				out.made = { ...out.made, bytes: bytes.length, inMemory: !!out.made.bytes };
				written.set(name, bytes);
				await kept(name, bytes);
			} catch (e) {
				out.failure = `${e?.name ?? "Error"}: ${e?.message ?? e}`;
			}
			return { ...out, ms: performance.now() - began, isRising: shares.every((share, i) => !i || share >= shares[i - 1]), last: shares.at(-1) ?? null, isClosed: state.isClosed, isGivenUp: state.isGivenUp };
		})(),
	);

const pixels = (image, width, height) => {
	const pen = new OffscreenCanvas(width, height).getContext("2d", { alpha: false, willReadFrequently: true });
	pen.drawImage(image, 0, 0, width, height);
	image.close();
	return pen.getImageData(0, 0, width, height).data;
};
/** A picture as the eye takes it from afar, where the pattern of a GIF is gone: the mean of 4 by 4 points. */
function afar(data, width, height) {
	const out = [];
	for (let y = 0; y + 4 <= height; y += 4)
		for (let x = 0; x + 4 <= width; x += 4)
			for (let k = 0; k < 3; k++) {
				let sum = 0;
				for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) sum += data[((y + j) * width + x + i) * 4 + k];
				out.push(sum / 16);
			}
	return out;
}
const near = (a, b) => {
	let sum = 0;
	for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
	return sum ? 10 * Math.log10((255 * 255 * a.length) / sum) : 99;
};

/** Reads a GIF as the browser does: each picture beside the film's at the middle of its time. */
report.gif = ({ name, width, height, from = 0 }) =>
	limited(
		(async () => {
			const response = await fetch(address("media", `out/${name}`));
			const decoder = new ImageDecoder({ data: await response.arrayBuffer(), type: "image/gif" });
			await decoder.tracks.ready;
			const { frameCount, repetitionCount } = decoder.tracks.selectedTrack;
			const [times, alike] = [[], []];
			let at = 0;
			for (let i = 0; i < frameCount; i++) {
				const { image } = await decoder.decode({ frameIndex: i });
				const long = image.duration / 1e6;
				times.push(Math.round(long * 100));
				if (i % 5 === 0 || i === frameCount - 1) {
					const there = await show.still({ seconds: from + at + Math.min(long / 2, 0.012), width, height });
					alike.push(near(afar(pixels(image, width, height), width, height), afar(pixels(there, width, height), width, height)));
				} else image.close();
				at += long;
			}
			decoder.close();
			return { pictures: frameCount, again: repetitionCount, times, seconds: at, least: Math.min(...alike), mean: alike.reduce((a, b) => a + b, 0) / alike.length };
		})(),
	);

/**
 * Looks through a file that was written, beside the film as it is now. `file` is its name; `cut` leaves so many of its
 * bytes; `far` reads it over its address; `stopAt` stops at that share.
 */
report.look = ({ file, cut = 1, far = false, stopAt = null, ...how }) =>
	limited(
		(async () => {
			const bytes = written.get(file);
			const stop = new AbortController();
			const shares = [];
			const progress = (share) => {
				shares.push(share);
				if (stopAt !== null && share >= stopAt) stop.abort();
			};
			try {
				const out = await show.look({ ...how, file: far ? address("media", `out/${file}`) : bytes.slice(0, Math.round(bytes.length * cut)), signal: stop.signal, progress });
				return { ...out, isRising: shares.every((share, i) => !i || share >= shares[i - 1] - 1e-9), last: shares.at(-1) };
			} catch (e) {
				return { failure: `${e?.name ?? "Error"}: ${e?.message ?? e}` };
			}
		})(),
	);

report.ready = true;
