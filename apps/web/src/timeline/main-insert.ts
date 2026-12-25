// Clips dragged within Main while it closes its gaps go in at a cut, as on a magnetic main track: the
// clips from there on make room, and the place they left closes (#1722). A drag elsewhere on Main put a
// clip over another one, which sent it to a new track instead (pure).
import type { SceneTracks, TimelineElement } from "@/timeline";
import { followClipLinks } from "@/timeline/caption-link";
import { isLockedElement } from "@/timeline/lock";
import { followSeparatedAudio } from "@/timeline/separated-audio-follow";
import { placedByOtherTracks } from "@/timeline/track-gaps";
import { mediaTime } from "@/wasm";

const endOf = (element: TimelineElement) => element.startTime + element.duration;

export type MainClips = SceneTracks["main"]["elements"];

/**
 * Where `moving` (clips of Main, in that order) go in when let go with the pointer at `pointer` (ticks):
 * before the clip under it when the pointer is on that clip's first half, else after it. `cut` is that
 * place on the timeline as it is now; `main` the clips of Main after the move. Null when nothing would
 * change, or when a clip that has to make room cannot move (locked, or placed by another track).
 */
export function insertOnMain({ tracks, moving, pointer }: {
	tracks: SceneTracks;
	moving: readonly string[];
	pointer: number;
}): { cut: number; main: MainClips } | null {
	const main = tracks.main;
	const ids = new Set(moving);
	const all = [...main.elements].sort((a, b) => a.startTime - b.startTime);
	const block = all.filter(({ id }) => ids.has(id));
	if (block.length === 0 || block.length !== ids.size || main.locked) return null;
	const staying = all.filter(({ id }) => !ids.has(id));
	const index = staying.filter((clip) => clip.startTime + clip.duration / 2 < pointer).length;
	const cut = index < staying.length ? staying[index].startTime : staying.length ? endOf(staying[staying.length - 1]) : 0;
	// The place each clip leaves closes; the gaps there were stay.
	const leftBefore = (time: number) => block.reduce((sum, clip) => (endOf(clip) <= time ? sum + clip.duration : sum), 0);
	const closed = staying.map((clip) => clip.startTime - leftBefore(clip.startTime));
	const at = index < staying.length ? closed[index] : staying.length ? closed[staying.length - 1] + staying[staying.length - 1].duration : 0;
	const length = block.reduce((sum, clip) => sum + clip.duration, 0);
	const starts = new Map<string, number>();
	staying.forEach((clip, i) => starts.set(clip.id, i < index ? closed[i] : closed[i] + length));
	let next = at;
	for (const clip of block) {
		starts.set(clip.id, next);
		next += clip.duration;
	}
	const changed = all.filter((clip) => starts.get(clip.id) !== clip.startTime);
	if (changed.length === 0) return null;
	const placed = placedByOtherTracks(tracks, main);
	if (changed.some((clip) => isLockedElement(main, clip) || placed.has(clip.id))) return null;
	return { cut, main: main.elements.map((clip) => (starts.get(clip.id) === clip.startTime ? clip : { ...clip, startTime: mediaTime({ ticks: starts.get(clip.id)! }) })) };
}

/** The tracks with Main's clips as `main` puts them, and what follows them (captions, transitions, separated audio) moved along. */
export function withMainClips({ tracks, main, space }: { tracks: SceneTracks; main: MainClips; space?: boolean }): SceneTracks {
	const placed = { ...tracks, main: { ...tracks.main, elements: main } };
	const before = new Map(tracks.main.elements.map((clip) => [clip.id, clip]));
	const moved = main.filter((clip) => before.get(clip.id)?.startTime !== clip.startTime);
	const withAudio = followSeparatedAudio({ tracks: placed, before, moved });
	return followClipLinks({ before: tracks, after: withAudio.tracks, space });
}
