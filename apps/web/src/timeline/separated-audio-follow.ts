// The audio Extract audio took from a video goes where the video goes (pure).
import type { SceneTracks, TimelineElement } from "@/timeline";
import { isSeparatedAudioOf } from "@/timeline/audio-separation";
import { isLockedElement } from "@/timeline/lock";
import { mediaTime } from "@/wasm";

const endOf = (element: TimelineElement) => element.startTime + element.duration;

/**
 * Moves the separated audio of each moved video by as much as the video moved, on its own track: a piece
 * that is locked, or that would land on another clip there, stays. `from`: the tracks to find the pieces in,
 * when what moved the videos may have moved audio too; each piece then goes by as much from where it was there.
 */
export function followSeparatedAudio({ tracks, before, moved, from = tracks }: {
	tracks: SceneTracks;
	from?: SceneTracks;
	before: Map<string, TimelineElement>;
	moved: TimelineElement[];
}): { tracks: SceneTracks; moved: number } {
	const videos = moved.flatMap((element) => {
		const was = before.get(element.id);
		return was?.type === "video" ? [{ was, by: was.startTime - element.startTime }] : [];
	});
	if (videos.length === 0) return { tracks, moved: 0 };
	let count = 0;
	const audio = tracks.audio.map((track) => {
		const starts = new Map<string, number>();
		for (const piece of from.audio.find(({ id }) => id === track.id)?.elements ?? []) {
			if (isLockedElement(track, piece)) continue;
			const video = videos.find(({ was }) => was.type === "video" && isSeparatedAudioOf({ audio: piece, video: was }));
			if (video) starts.set(piece.id, piece.startTime - video.by);
		}
		if (starts.size === 0) return track;
		let elements = track.elements.map((piece) => {
			const start = starts.get(piece.id);
			return start === undefined || start === piece.startTime ? piece : { ...piece, startTime: mediaTime({ ticks: start }) };
		});
		// A piece that would overlap another clip there keeps its place; one by one, as putting one back
		// can put it under another that moved.
		const overlaps = (a: TimelineElement, b: TimelineElement) => a.id !== b.id && a.startTime < endOf(b) && endOf(a) > b.startTime;
		for (;;) {
			const clash = elements.findIndex((piece, index) => piece !== track.elements[index] && elements.some((other) => overlaps(piece, other)));
			if (clash < 0) break;
			elements = elements.map((piece, index) => (index === clash ? track.elements[index] : piece));
		}
		const movedHere = elements.filter((piece, index) => piece !== track.elements[index]).length;
		if (movedHere === 0) return track;
		count += movedHere;
		return { ...track, elements };
	});
	return count === 0 ? { tracks, moved: 0 } : { tracks: { ...tracks, audio }, moved: count };
}
