// A film as a GIF: pictures without sound, of up to 256 colours each. The pictures are packed in a worker.

import { openTarget } from "./target.js";

export const COLORS = ["smaller", "better"];
/** Browsers show a picture that stands for less than two hundredths of a second for ten. */
const FASTEST = 50;
/** So many pictures of the film are looked at for the one table of "smaller". */
const LOOKS = 24;
/** So many pictures are on their way to the worker at once. */
const AHEAD = 2;
/** The sizes in a GIF have 16 bits. */
const SIDE = 65535;

/**
 * `picture(seconds, index)` as for `exportFilm`. `colors`: "smaller", one table for the whole film, or "better", one for
 * each picture. `loop`: it begins again at its end. Answers what `exportFilm` answers, without a sound.
 */
export async function exportGif({ width, height, fps = 30, seconds, picture, colors = "smaller", loop = true, file = null, writable = null, signal = null, progress = null }) {
	if (!(seconds > 0) || !(fps > 0) || !(width > 0) || !(height > 0)) throw Error("An export needs a size, a number of frames a second and a length.");
	if (!COLORS.includes(colors)) throw Error(`The colors of a GIF are "smaller" or "better", not "${colors}".`);
	if (Math.max(width, height) > SIDE) throw Error(`A GIF is up to ${SIDE} pixels a side.`);
	if (signal?.aborted) throw signal.reason;
	const notes = [];
	let rate = fps;
	while (rate > FASTEST) rate /= 2;
	if (rate !== fps) notes.push(`The GIF has ${Number(rate.toFixed(2))} pictures a second, not ${Number(fps.toFixed(2))}: a GIF cannot be faster than ${FASTEST}.`);
	const total = Math.max(1, Math.round(seconds * rate));
	const looks = colors === "smaller" ? Math.min(LOOKS, total) : 0;
	const times = { pictures: 0, encoding: 0 };

	const worker = new Worker(new URL("./gif-worker.js", import.meta.url), { type: "module" });
	const waiting = [];
	let failure = null;
	const fail = (e) => {
		failure ??= e;
		for (const one of waiting.splice(0)) one.fail(failure);
	};
	worker.onmessage = ({ data }) => (data.error === undefined ? waiting.shift()?.done(data.bytes) : fail(Error(`The GIF could not be packed: ${data.error}`)));
	worker.onerror = (e) => fail(Error(`The GIF could not be packed: ${e.message || "its worker did not start"}`));
	const ask = (message, ...given) =>
		new Promise((done, failed) => {
			if (failure) return failed(failure);
			waiting.push({ done, fail: failed });
			worker.postMessage(message, given);
		});
	const drawn = async (time, index) => {
		if (signal?.aborted) throw signal.reason;
		const from = performance.now();
		const image = await picture(time, index);
		if (!image) throw Error(`The picture at ${time.toFixed(2)} s could not be drawn.`);
		// What is a frame already goes to the worker as it is; a canvas is copied, so it may be drawn on again.
		const out = image instanceof VideoFrame || image instanceof ImageBitmap ? image : await createImageBitmap(image);
		times.pictures += performance.now() - from;
		return out;
	};

	let target = null;
	try {
		target = await openTarget({ file, writable });
		worker.postMessage({ begin: { width, height, colors, loop } });
		let at = 0;
		const write = async (bytes) => {
			if (bytes.length) await target.write(at, bytes);
			at += bytes.length;
		};
		const steps = looks + total;
		for (let i = 0; i < looks; i++) {
			const index = Math.floor(((i + 0.5) / looks) * total);
			const image = await drawn(index / rate, index);
			await ask({ look: image }, image);
			progress?.((i + 1) / steps);
		}
		const onTheWay = [];
		const next = async () => {
			const from = performance.now();
			await write(await onTheWay.shift());
			times.encoding += performance.now() - from;
		};
		for (let index = 0; index < total; index++) {
			const image = await drawn(index / rate, index);
			// The hundredths are counted from the start: what rounding takes from one picture the next one gets.
			const time = Math.round(((index + 1) * 100) / rate) - Math.round((index * 100) / rate);
			const answer = ask({ add: image, time }, image);
			answer.catch(() => {});
			onTheWay.push(answer);
			if (onTheWay.length > AHEAD) await next();
			progress?.((looks + index + 1) / steps);
		}
		while (onTheWay.length) await next();
		await write(await ask({ end: true }));
		if (signal?.aborted) throw signal.reason;
	} catch (e) {
		await target?.giveUp(e);
		throw signal?.aborted ? signal.reason : e;
	} finally {
		worker.terminate();
	}
	const bytes = await target.close();
	progress?.(1);
	return { bytes, type: "image/gif", size: target.size, frames: total, seconds: total / rate, picture: "gif", sound: null, times, notes };
}
