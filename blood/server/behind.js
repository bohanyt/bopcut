// What is behind somebody who goes by in a video, for an agent without an open page. The arithmetic is that of the page
// (`web/measure/behind.js`); the pictures come from FFmpeg, in a thread of its own.

import { inThread } from "./thread.js";

/** Writes the picture of what the part `from` to `to` of the video at `path` shows most of the time to `out`, a PNG. The answer: `{ isSteady }`, whether the camera stood still. */
export const behindOf = (path, { from, to }, out, { signal, told, ffmpeg = process.env.BLOOD_FFMPEG || "ffmpeg", ffprobe = process.env.BLOOD_FFPROBE || "ffprobe" } = {}) =>
	inThread(new URL("./behind-worker.js", import.meta.url), { path, from, to, out, ffmpeg, ffprobe }, {
		signal,
		told: ({ share }) => told?.({ part: share }),
		longest: 900000,
		tooLong: "Looking for what is behind it takes too long. Ask for a shorter clip.",
		fell: "What is behind it can't be found",
	});
