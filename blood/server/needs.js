// What a message of `model` needs before it can be done: where a hand is, how the camera of a video shook, how people
// act. `web/space/answer.js` works it out, in a thread of its own, so that the server goes on answering. No page and no
// graphics card.
//
//   const { got } = seat.message("model.act", sent);
//   if (got.needs) {
//     const { fields, notes } = await needsOf(got, { text, message: sent, files, core });
//     seat.message("model.act", { ...sent, ...fields });
//   }

import { inThread } from "./thread.js";

/**
 * `{ fields, notes }`: what to send along with the message once more, and what the sender should hear beside it. `got` is
 * what the message answered, `message` what was sent, `text` the project it was sent to (bytes or a string), `files`
 * `{ id: path }` of the project's files that are there, and `core` the path of a module that tells what a scene shows at
 * a moment (`open_core`, `frame_core`).
 */
export function needsOf(got, { text, message, files, core }, { signal, longest, ffmpeg = process.env.BLOOD_FFMPEG || "ffmpeg" } = {}) {
	return inThread(
		new URL("./needs-worker.js", import.meta.url),
		{ got, text, message, files, core, ffmpeg },
		{ signal, longest, tooLong: "Working this out takes too long. Ask for less at once.", fell: "This can't be worked out" },
	);
}
