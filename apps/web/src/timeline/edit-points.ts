// Where Up and Down stop on the timeline (the cuts) and where Shift+M and Ctrl+Shift+M stop (the markers).
// Every point is put on the project's frame grid first, so a press never lands between frames, and the
// next press goes on from there instead of stopping on the same cut again.
import type { FrameRate } from "opencut-wasm";
import type { Bookmark, SceneTracks } from "@/timeline";
import { addMediaTime, type MediaTime, roundFrameTime } from "@/wasm";

const sortedUnique = (times: MediaTime[]): MediaTime[] => [...new Set(times)].sort((a, b) => a - b);

/** Where every clip on every track starts and ends, on whole frames, earliest first. */
export function cutTimes({ tracks, fps }: { tracks: SceneTracks; fps: FrameRate }): MediaTime[] {
	return sortedUnique([...tracks.overlay, tracks.main, ...tracks.audio].flatMap((track) =>
		track.elements.flatMap((element) => [
			roundFrameTime({ time: element.startTime, fps }),
			roundFrameTime({ time: addMediaTime({ a: element.startTime, b: element.duration }), fps }),
		])));
}

/** Where every marker is, on whole frames, earliest first. */
export function markerTimes({ bookmarks, fps }: { bookmarks: readonly Bookmark[]; fps: FrameRate }): MediaTime[] {
	return sortedUnique(bookmarks.map(({ time }) => roundFrameTime({ time, fps })));
}

/** The first point after `time` (direction 1) or the last before it (-1); undefined when there is none. */
export function stepToPoint({ points, time, direction }: { points: readonly MediaTime[]; time: MediaTime; direction: 1 | -1 }): MediaTime | undefined {
	return direction === 1 ? points.find((point) => point > time) : points.findLast((point) => point < time);
}
