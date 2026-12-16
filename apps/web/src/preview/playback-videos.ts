// Cuts that do not stand still (#1816): while the timeline plays, the videos of the next cuts are opened before
// the playhead is there, and one that is not open yet (the angle was just switched, playback was moved) shows
// its small preview until it is.
import type { AnyBaseNode } from "@/services/renderer/nodes/base-node";
import { type ShownVideo, shownVideos, startingVideos } from "@/services/renderer/resolve";
import type { VideoCache } from "@/services/video-cache/service";
import { TICKS_PER_SECOND } from "@/wasm";

type Seek = Parameters<VideoCache["readAhead"]>[0][number];

/** How long before a cut its videos are opened: a seek decodes from the key frame before it, seconds away in a recording. */
const AHEAD_TICKS = 2 * TICKS_PER_SECOND;
/** How often the next cuts are looked up. */
const LOOK_TICKS = TICKS_PER_SECOND / 2;
/** Open at once besides those that play: cuts in quick succession need more than one. */
const MOST_AHEAD = 3;
/** A video that has to be opened now is opened this much further on, where it will be by then: twice as long as the last one took. */
const OPENS_IN = { least: TICKS_PER_SECOND / 4, most: 4 * TICKS_PER_SECOND };
/** So far behind (seconds), one that was opened came too late to play on from there. */
const TOO_LATE = 0.5;
/** A clip that moves further (seconds) than this from one frame to the next is a seek for each. */
const SEEK_STEP = 1;
const FRAME_TICKS = TICKS_PER_SECOND / 30;

/** For one renderer. Call `missing` for each frame that plays, `drawn` once it is on screen, and `stop` when it no longer plays. */
export function createPlaybackVideos(cache: () => VideoCache) {
	let next: Seek[] = [];
	let looked: { tree: AnyBaseNode; from: number; until: number } | null = null;
	/** `asked`: when (ticks), until it is known how long it took. */
	let opening: (Seek & { asked?: number })[] = [];
	let opensIn = OPENS_IN.least;
	let dropped = false;
	const read = () => {
		dropped = false;
		cache().readAhead([...opening, ...next]);
	};

	return {
		/**
		 * The small previews to draw this frame from, for the videos that are not open yet. Those are being
		 * opened meanwhile. Undefined: the recordings themselves are there (or have no preview).
		 */
		missing<TProxy extends { file: Seek["file"] }>({ tree, time, rate, ready }: { tree: AnyBaseNode; time: number; rate: number; ready: ReadonlyMap<string, TProxy> }): ReadonlyMap<string, TProxy> | undefined {
			const videos = ready.size === 0 ? [] : shownVideos(tree, time).filter(({ mediaId, file }) => ready.get(mediaId)?.file === file);
			const filesOf = (which: (video: ShownVideo) => boolean) => new Set(videos.filter(which).map(({ file }) => file));
			// Backwards, or very fast, every frame is a seek, which only a small preview keeps up with.
			const seeking = filesOf(({ seconds, secondsAt }) => {
				const step = secondsAt(FRAME_TICKS * rate) - seconds;
				return step < 0 || step > SEEK_STEP;
			});
			// All clips of a file are drawn from the one or the other, so one that is closed makes the rest wait for it.
			const closed = filesOf(({ file, seconds }) => !seeking.has(file) && cache().opensAhead(file) && !cache().isOpenAt(file, seconds));
			const proxies = new Map(videos.flatMap(({ mediaId, file }) => seeking.has(file) || closed.has(file) ? [[mediaId, ready.get(mediaId)!]] : []));
			const wanted: typeof opening = [];
			for (const { file, seconds, secondsAt } of videos) {
				if (!closed.has(file)) continue;
				const until = secondsAt(opensIn * rate) + TOO_LATE;
				const asked = opening.filter((seek) => seek.file === file && seek.time <= until && !wanted.includes(seek));
				const still = asked.find((seek) => seek.time > seconds - TOO_LATE);
				// One just gone by took longer to open than it was given. Further back, playback was moved.
				if (!still && asked.some((seek) => seek.time > seconds - 2 * TOO_LATE)) opensIn = Math.min(OPENS_IN.most, opensIn * 2);
				if (still?.asked !== undefined && cache().isOpenAt(file, still.time)) {
					opensIn = Math.min(OPENS_IN.most, Math.max(OPENS_IN.least, 2 * (time - still.asked) / rate));
					still.asked = undefined;
				}
				wanted.push(still ?? { file, time: secondsAt(opensIn * rate), asked: time });
			}
			const more = wanted.some((seek) => !opening.includes(seek));
			// What is no longer asked for may be what this frame is drawn from: it goes after the frame.
			dropped ||= opening.some((seek) => !wanted.includes(seek));
			opening = wanted;
			if (more) read();
			return proxies.size > 0 ? proxies : undefined;
		},

		/** The frame at `time` is on screen: opens what the next cuts need. */
		drawn({ tree, time, rate }: { tree: AnyBaseNode; time: number; rate: number }): void {
			if (looked?.tree === tree && time >= looked.from && time < looked.until) {
				if (dropped) read();
				return;
			}
			const found = rate > 0 ? startingVideos(tree, time, time + AHEAD_TICKS * rate).slice(0, MOST_AHEAD) : [];
			looked = { tree, from: time, until: Math.min(time + LOOK_TICKS * Math.abs(rate), found[0]?.at ?? Infinity) };
			next = found.map(({ file, seconds }) => ({ file, time: seconds }));
			read();
		},

		stop(): void {
			looked = null;
			if (next.length + opening.length === 0) return;
			next = [];
			opening = [];
			read();
		},
	};
}
