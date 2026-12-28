// What a message of `model` needs before it can be done: where a hand is, how the camera of a video shook, how people
// act. `web/space/answer.js` works it out, in a thread of its own, so that the server goes on answering. No page and no
// graphics card.
//
//   const { got } = seat.message("model.act", sent);
//   if (got.needs) {
//     const { fields, notes } = await needsOf(got, { text, message: sent, files, core });
//     seat.message("model.act", { ...sent, ...fields });
//   }

import { Worker } from "node:worker_threads";
import { Refusal } from "./refusal.js";

/** Longer than this no answer is waited for, in milliseconds. */
const LONGEST = 600000;

/**
 * `{ fields, notes }`: what to send along with the message once more, and what the sender should hear beside it. `got` is
 * what the message answered, `message` what was sent, `text` the project it was sent to (bytes or a string), `files`
 * `{ id: path }` of the project's files that are there, and `core` the path of a module that tells what a scene shows at
 * a moment (`open_core`, `frame_core`).
 */
export function needsOf(got, { text, message, files, core }, { signal, ffmpeg = process.env.BLOOD_FFMPEG || "ffmpeg", longest = LONGEST } = {}) {
	const cannot = (why) => new Refusal("call", why);
	if (signal?.aborted) return Promise.reject(cannot("It was stopped."));
	return new Promise((done, fail) => {
		const worker = new Worker(new URL("./needs-worker.js", import.meta.url), { workerData: { got, text, message, files, core, ffmpeg } });
		let isOver = false;
		const over = (run) => {
			if (isOver) return;
			isOver = true;
			clearTimeout(timer);
			signal?.removeEventListener("abort", stopped);
			// FFmpeg may still run: the worker ends it and then itself.
			worker.postMessage("end");
			const last = setTimeout(() => worker.terminate(), 2000);
			worker.once("exit", () => clearTimeout(last));
			run();
		};
		const stopped = () => over(() => fail(cannot("It was stopped.")));
		const timer = setTimeout(() => over(() => fail(cannot("Working this out takes too long. Ask for less at once."))), longest);
		signal?.addEventListener("abort", stopped, { once: true });
		worker.on("message", ({ fields, notes, why }) => over(() => (why ? fail(cannot(why)) : done({ fields, notes }))));
		worker.on("error", (error) => over(() => fail(cannot(`This can't be worked out: ${error.message}`))));
		worker.on("exit", () => over(() => fail(cannot("This can't be worked out: it ended without an answer."))));
	});
}
