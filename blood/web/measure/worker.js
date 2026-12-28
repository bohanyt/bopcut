// The worker of `measure.js`: reads the frames of a file and hands them, small and grey, to what measures.

import { partsOf } from "../sources/parts.js";
import { isWanted, measure, SOON } from "./jobs.js";
import { Small } from "./small.js";

const CACHE = 24 * 1024 * 1024;
let told = 0;
/** Says how far it is, at most ten times a second. */
function tell(share) {
	const now = performance.now();
	if (now - told < 100 && share < 1) return;
	told = now;
	postMessage({ share: Math.max(0, Math.min(1, share)) });
}

/** The frames of a file as small pictures, from a second on, in their order: `{ time, picture }`. */
class Film {
	static async open(address, reader) {
		const { ALL_FORMATS, Input, UrlSource, VideoSampleSink } = await import(reader);
		const { fetchFn, isGone } = partsOf(() => {});
		const input = new Input({ formats: ALL_FORMATS, source: new UrlSource(address, { maxCacheSize: CACHE, fetchFn, getRetryDelay: (tries) => (tries < 2 && !isGone() ? 0.3 : null) }) });
		const track = await input.getPrimaryVideoTrack();
		if (!track) throw Error("This file has no picture.");
		if (typeof VideoDecoder !== "function" || !(await track.canDecode())) throw Error(`This browser cannot read the frames of this video${track.codec ? ` (${track.codec})` : ""}.`);
		const film = new Film();
		film.width = track.displayWidth;
		film.height = track.displayHeight;
		film.first = await track.getFirstTimestamp();
		film.end = await track.computeDuration();
		film.sink = new VideoSampleSink(track);
		return film;
	}

	async *frames(from, to, { longest, isColour }, looks) {
		const small = new Small(longest, { isColour });
		const wanted = isWanted(looks);
		for await (const sample of this.sink.samples(from, to + 2 * SOON)) {
			try {
				const time = sample.timestamp;
				if (time > to + SOON) return;
				// The first may have begun before.
				if (!wanted(time)) continue;
				const frame = sample.toVideoFrame();
				let picture;
				try {
					picture = await small.of(frame, { rotation: sample.rotation, width: this.width, height: this.height });
				} finally {
					frame.close();
				}
				yield { time, picture };
			} finally {
				sample.close();
			}
		}
	}
}

self.onmessage = async ({ data: { kind, address, reader, wishes } }) => {
	try {
		postMessage({ answer: await measure(kind, await Film.open(address, reader), wishes, tell) });
	} catch (e) {
		const why = String(e?.message ?? e);
		postMessage({ error: /https?:/.test(why) ? `This file could not be read${/ (\d{3})\b/.test(why) ? `: the server answers ${/ (\d{3})\b/.exec(why)[1]}` : ""}.` : why });
	}
};
