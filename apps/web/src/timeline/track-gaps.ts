// Gaps on a track: empty time between two of its clips. Closing one moves the clips after it back by its
// length, as ripple editing does after a delete (#1722). Time before a track's first clip is where that
// clip was placed, not a gap (pure).
import { applyRippleAdjustments } from "@/ripple";
import type { SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";
import { isSeparatedAudioOf } from "@/timeline/audio-separation";
import { followClipLinks } from "@/timeline/caption-link";
import { isLockedElement } from "@/timeline/lock";
import { mediaTime } from "@/wasm";

export type TrackGap = { trackId: string; from: number; to: number };

const tracksOf = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];
const endOf = (element: TimelineElement) => element.startTime + element.duration;

/** The gaps between the clips of `track`, earliest first. */
export function trackGaps(track: TimelineTrack): TrackGap[] {
	const clips = [...track.elements].sort((a, b) => a.startTime - b.startTime);
	const gaps: TrackGap[] = [];
	let reach: number | null = null;
	for (const clip of clips) {
		if (reach !== null && clip.startTime > reach) gaps.push({ trackId: track.id, from: reach, to: clip.startTime });
		reach = Math.max(reach ?? 0, endOf(clip));
	}
	return gaps;
}

/** The gap on `track` that `time` (ticks) falls in, if any. */
export function gapAt(track: TimelineTrack, time: number): TrackGap | null {
	return trackGaps(track).find((gap) => gap.from <= time && time < gap.to) ?? null;
}

export type ClosedGaps = {
	tracks: SceneTracks;
	/** Clips that moved back: on the gaps' track, and the separated audio of its videos. */
	moved: number;
	/** Clips on other tracks from the first gap on that stayed where they were (they may now be out of step). */
	stayed: number;
};

/**
 * Closes `gaps` (all on one track): each clip after a gap moves back by its length, up to a locked clip,
 * which stays with the clips after it. Captions and transitions follow their clips (followClipLinks), and
 * the audio Extract audio took from a moved video moves with it when nothing is in its way.
 */
export function closeTrackGaps({ tracks, gaps }: { tracks: SceneTracks; gaps: TrackGap[] }): ClosedGaps {
	const none = { tracks, moved: 0, stayed: 0 };
	const trackId = gaps[0]?.trackId;
	const track = tracksOf(tracks).find(({ id }) => id === trackId);
	if (!track || track.locked) return none;
	const shifted = applyRippleAdjustments({
		tracks,
		adjustments: gaps.map(({ from, to }) => ({ trackId: track.id, afterTime: to, shiftAmount: to - from })),
	});
	const shiftedTrack = tracksOf(shifted).find(({ id }) => id === track.id)!;
	const before = new Map(track.elements.map((element) => [element.id, element]));
	const movedClips = shiftedTrack.elements.filter((element) => before.get(element.id)?.startTime !== element.startTime);
	if (movedClips.length === 0) return none;
	const withAudio = followSeparatedAudio({ tracks: shifted, before, moved: movedClips });
	const after = followClipLinks({ before: tracks, after: withAudio.tracks });
	// What sat from the first gap on, on other tracks, and did not follow.
	const firstGap = Math.min(...gaps.map(({ from }) => from));
	const was = new Map(tracksOf(tracks).flatMap((other) => other.elements.map((element) => [element.id, element.startTime] as const)));
	const stayed = tracksOf(after)
		.filter(({ id }) => id !== track.id)
		.flatMap((other): TimelineElement[] => other.elements)
		.filter((element) => element.startTime >= firstGap && was.get(element.id) === element.startTime).length;
	return { tracks: after, moved: movedClips.length + withAudio.moved, stayed };
}

/**
 * Moves the separated audio of each moved video by as much as the video moved, on its own track: a piece
 * that is locked, or that would land on another clip there, stays.
 */
function followSeparatedAudio({ tracks, before, moved }: {
	tracks: SceneTracks;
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
		const shifts = new Map<string, number>();
		for (const piece of track.elements) {
			if (isLockedElement(track, piece)) continue;
			const video = videos.find(({ was }) => was.type === "video" && isSeparatedAudioOf({ audio: piece, video: was }));
			if (video) shifts.set(piece.id, video.by);
		}
		if (shifts.size === 0) return track;
		let elements = track.elements.map((piece) => {
			const by = shifts.get(piece.id);
			return by === undefined ? piece : { ...piece, startTime: mediaTime({ ticks: piece.startTime - by }) };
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
