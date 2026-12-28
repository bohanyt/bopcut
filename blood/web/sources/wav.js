// The mix alone as a WAV: 16 bits a sample, both sides, as long as it was asked for to the sample.

import { openTarget } from "./target.js";

/** The sizes in a WAV have 32 bits. */
const MOST = 2 ** 32 - 1;
const HEAD = 44;

/** What stands before the samples, one after the other: words of four letters, and numbers as `[value, bytes]`, low byte first. */
function headOf(rate, bytes) {
	const [sides, deep] = [2, 2];
	const kind = [[1, 2], [sides, 2], [rate, 4], [rate * sides * deep, 4], [sides * deep, 2], [8 * deep, 2]];
	const long = kind.reduce((sum, [, size]) => sum + size, 0);
	const fields = ["RIFF", [HEAD - 8 + bytes, 4], "WAVE", "fmt ", [long, 4], ...kind, "data", [bytes, 4]];
	return Uint8Array.from(fields.flatMap((field) => (typeof field === "string" ? [...field].map((letter) => letter.charCodeAt(0)) : Array.from({ length: field[1] }, (_, i) => Math.floor(field[0] / 256 ** i) % 256))));
}

/** `mix` is a `Mix`, or what `leveled` made of one. Answers what `exportFilm` answers, without a picture. */
export async function exportSound({ mix, seconds, file = null, writable = null, signal = null, progress = null }) {
	const { rate } = mix;
	const samples = Math.round(seconds * rate);
	if (!(samples > 0)) throw Error("There is nothing to export: the part has no length.");
	if (samples * 4 + HEAD > MOST) throw Error(`A WAV holds up to ${Math.floor(MOST / 4 / rate / 360) / 10} hours of sound. Export it in parts.`);
	if (signal?.aborted) throw signal.reason;
	const began = performance.now();
	const target = await openTarget({ file, writable });
	try {
		await target.write(0, headOf(rate, samples * 4));
		let at = 0;
		for await (const piece of mix.render(0, samples / rate, { signal, progress })) {
			const [left, right] = [piece.getChannelData(0), piece.getChannelData(1)];
			const count = Math.min(left.length, samples - at);
			const data = new DataView(new ArrayBuffer(count * 4));
			for (let i = 0; i < count; i++)
				for (let side = 0; side < 2; side++) data.setInt16(i * 4 + side * 2, Math.max(-32768, Math.min(32767, Math.round((side ? right : left)[i] * 32767))), true);
			await target.write(HEAD + at * 4, new Uint8Array(data.buffer));
			at += count;
		}
		if (signal?.aborted) throw signal.reason;
	} catch (e) {
		await target.giveUp(e);
		throw signal?.aborted ? signal.reason : e;
	}
	const bytes = await target.close();
	progress?.(1);
	return { bytes, type: "audio/wav", size: target.size, frames: 0, seconds: samples / rate, picture: null, sound: "pcm-s16", times: { sound: performance.now() - began }, notes: [] };
}
