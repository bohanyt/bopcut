// Where recordings of one moment belong beside each other, from what they heard: `web/sound/align.js`
// does the work, in a thread of its own, so that the server goes on answering. FFmpeg reads the files.

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { Refusal } from "./refusal.js";

/** Longer than this no answer is waited for, in milliseconds. */
const LONGEST = 600000;

/**
 * `files` is `{ name: path }`, or `{ name: [path, track] }` for another audio track than the first, 0. Answers `{ name: { at, sure } }`, or `{ why }` for one that can't be placed:
 * `at` is when its file begins, in seconds on the clock of the longest one.
 */
export function placesOfFiles(files, { signal, ffmpeg = process.env.BLOOD_FFMPEG || "ffmpeg" } = {}) {
	const work = fileURLToPath(new URL("./places-worker.js", import.meta.url));
	if (!existsSync(fileURLToPath(new URL("../web/sound/align.js", import.meta.url)))) return Promise.reject(new Refusal("call", "Nothing here can compare recordings."));
	return new Promise((done, fail) => {
		const worker = new Worker(work, { workerData: { files, ffmpeg } });
		const over = (run) => {
			clearTimeout(timer);
			signal?.removeEventListener("abort", stopped);
			worker.terminate();
			run();
		};
		const cant = (why) => over(() => fail(new Refusal("call", why)));
		const stopped = () => cant("It was stopped.");
		const timer = setTimeout(() => cant("Comparing these recordings takes too long."), LONGEST);
		signal?.addEventListener("abort", stopped, { once: true });
		worker.on("message", ({ places, why }) => (why ? cant(why) : over(() => done(places))));
		worker.on("error", (error) => cant(`The recordings can't be compared: ${error.message}`));
	});
}
