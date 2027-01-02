// The thread of places.js: hears each file once, and compares them.

import { spawn } from "node:child_process";
import { parentPort, workerData } from "node:worker_threads";
import { placesOf, printOf } from "../web/sound/align.js";
import { ONLY_MEDIA } from "./only-media.js";

const RATE = 8000;
/** Four hours are heard at most. */
const MOST = 14400;

/** One audio track of a file as one channel, in pieces. A file without sound has none. */
async function* heard(path, track = 0) {
	const child = spawn(workerData.ffmpeg, ["-v", "error", "-nostdin", ...ONLY_MEDIA, "-i", path, "-map", `0:a:${track}`, "-ac", "1", "-ar", String(RATE), "-t", String(MOST), "-f", "f32le", "-"], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
	const started = new Promise((done, fail) => child.once("spawn", done).once("error", fail));
	await started;
	let rest = Buffer.alloc(0);
	for await (const part of child.stdout) {
		const all = rest.length ? Buffer.concat([rest, part]) : part;
		const whole = all.length - (all.length % 4);
		rest = all.subarray(whole);
		if (!whole) continue;
		const samples = new Float32Array(whole / 4);
		new Uint8Array(samples.buffer).set(all.subarray(0, whole));
		yield [samples];
	}
}

try {
	const prints = {};
	for (const [name, file] of Object.entries(workerData.files)) prints[name] = await printOf(heard(...[file].flat()), { rate: RATE });
	parentPort.postMessage({ places: placesOf(prints) });
} catch (error) {
	parentPort.postMessage({ why: error.code === "ENOENT" ? "Recordings can't be compared here: FFmpeg is not installed." : `The recordings can't be compared: ${error.message}` });
}
