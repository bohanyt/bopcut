// The sound of a file as the model hears it: one channel, 16 000 samples a second, from any second to any
// other. The server reads it out of the file (`GET /voice/PROJECT/FILE?from=&until=`), so that a recording
// of hours is never read whole. A file the server can't read is read by the browser when it is short.
import { RATE } from "./model.js";

/** What the browser reads whole at most: 100 MB, about ten minutes. */
const MOST_BYTES = 100e6;

/** Answers `sound(file, from, until)`. `voice(file, from, until)` and `whole(file)` are the addresses. */
export function soundOf({ voice, whole, fetch = globalThis.fetch.bind(globalThis) }) {
	let read = null;
	return async (file, from, until, signal) => {
		const answer = await fetch(voice(file, from, until), { signal });
		if (answer.ok) return fromBytes(await answer.arrayBuffer());
		if (answer.status !== 501 && answer.status !== 404) throw Error((await answer.json().catch(() => null))?.why ?? "its sound can't be read");
		if (read?.file !== file) read = { file, sound: decoded(fetch, whole(file), signal) };
		const sound = await read.sound.catch((error) => {
			read = null;
			throw error;
		});
		return sound.slice(Math.round(from * RATE), Math.round(until * RATE));
	};
}

/** Samples of 16 bits, the low byte first, as numbers from -1 to 1. */
export function fromBytes(bytes) {
	const view = new DataView(bytes);
	const out = new Float32Array(bytes.byteLength >> 1);
	for (let i = 0; i < out.length; i++) out[i] = view.getInt16(2 * i, true) / 32768;
	return out;
}

async function decoded(fetch, url, signal) {
	const answer = await fetch(url, { signal });
	if (!answer.ok) throw Error("its file is not open");
	if (Number(answer.headers.get("content-length")) > MOST_BYTES) {
		await answer.body?.cancel();
		throw Error("it is too large to be read without FFmpeg");
	}
	const bytes = await answer.arrayBuffer();
	const sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(bytes).catch(() => {
		throw Error("the browser can't read its sound");
	});
	const mixed = new Float32Array(sound.length);
	for (let c = 0; c < sound.numberOfChannels; c++) {
		const channel = sound.getChannelData(c);
		for (let i = 0; i < mixed.length; i++) mixed[i] += channel[i] / sound.numberOfChannels;
	}
	return mixed;
}
