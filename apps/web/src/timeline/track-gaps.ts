// Gaps on a track: empty time between two of its clips. Closing one moves the clips after it back by its
// length, as ripple editing does after a delete (#1722). Time before a track's first clip is where that
// clip was placed, not a gap (pure).
import { applyRippleAdjustments } from "@/ripple";
import type { SceneTracks, TimelineElement, TimelineTrack, VideoElement } from "@/timeline";
import { isSeparatedAudioOf } from "@/timeline/audio-separation";
import { followClipLinks, isLinkedCaption } from "@/timeline/caption-link";
import { isLockedElement } from "@/timeline/lock";
import { updateTrackInSceneTracks } from "@/timeline/track-element-update";
import { isTransitionPart, transitionSourceId } from "@/timeline/transition-link";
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
	/** Clips on other tracks under a clip that moved, that stayed where they were (now out of step with it). */
	stayed: number;
	/** With nothing moved: why the clip after the first gap stayed. */
	held?: "locked" | "linked";
};

/**
 * The elements of `track` whose place a clip on another track sets: a caption of a voice clip there, a
 * transition part of a clip there, and audio Extract audio took from a video there. Closing a gap on this
 * track does not move them away from that clip: they stay, as locked clips do.
 */
function placedByOtherTracks(tracks: SceneTracks, track: TimelineTrack): Set<string> {
	const others = tracksOf(tracks).filter(({ id }) => id !== track.id);
	const elsewhere = new Set(others.flatMap((other) => other.elements.map(({ id }) => id)));
	const videos = others.flatMap((other) => other.elements.filter((element): element is VideoElement => element.type === "video"));
	const placed = new Set<string>();
	for (const element of track.elements) {
		const anchor = isLinkedCaption(element) ? element.captionOf
			: isTransitionPart(element) ? transitionSourceId({ tracks, part: element })
			: undefined;
		if ((anchor !== undefined && elsewhere.has(anchor)) ||
			(element.type === "audio" && videos.some((video) => isSeparatedAudioOf({ audio: element, video })))) placed.add(element.id);
	}
	return placed;
}

/**
 * Closes `gaps` (all on one track): each clip after a gap moves back by its length, up to a locked clip or
 * one a clip on another track places (see placedByOtherTracks), which stays with the clips after it.
 * Captions and transitions follow their clips (followClipLinks), and the audio Extract audio took from a
 * moved video moves with it when nothing is in its way.
 */
export function closeTrackGaps({ tracks, gaps }: { tracks: SceneTracks; gaps: TrackGap[] }): ClosedGaps {
	const trackId = gaps[0]?.trackId;
	const track = tracksOf(tracks).find(({ id }) => id === trackId);
	if (!track || track.locked) return { tracks, moved: 0, stayed: 0, held: "locked" };
	const placed = placedByOtherTracks(tracks, track);
	const before = new Map(track.elements.map((element) => [element.id, element]));
	// The clips other tracks place are held as locked ones are, then put back as they were.
	const hold = (lock: boolean) => <TTrack extends TimelineTrack>(current: TTrack): TTrack => ({
		...current,
		elements: current.elements.map((element) => (!placed.has(element.id) ? element : lock ? { ...element, locked: true } : before.get(element.id)!)),
	} as TTrack);
	const held = placed.size ? updateTrackInSceneTracks({ tracks, trackId: track.id, update: hold(true) }) : tracks;
	const rippled = applyRippleAdjustments({
		tracks: held,
		adjustments: gaps.map(({ from, to }) => ({ trackId: track.id, afterTime: to, shiftAmount: to - from })),
	});
	const shifted = placed.size ? updateTrackInSceneTracks({ tracks: rippled, trackId: track.id, update: hold(false) }) : rippled;
	const shiftedTrack = tracksOf(shifted).find(({ id }) => id === track.id)!;
	const movedClips = shiftedTrack.elements.filter((element) => before.get(element.id)?.startTime !== element.startTime);
	if (movedClips.length === 0) {
		const firstGap = Math.min(...gaps.map(({ to }) => to));
		const next = track.elements.find((element) => element.startTime === firstGap && placed.has(element.id));
		return { tracks, moved: 0, stayed: 0, held: next ? "linked" : "locked" };
	}
	const withAudio = followSeparatedAudio({ tracks: shifted, before, moved: movedClips });
	const after = followClipLinks({ before: tracks, after: withAudio.tracks });
	// What was under a clip that moved, on another track, and did not move with it.
	const spans = movedClips.map(({ id }) => before.get(id)!);
	const was = new Map(tracksOf(tracks).flatMap((other) => other.elements.map((element) => [element.id, element.startTime] as const)));
	const stayed = tracksOf(after)
		.filter(({ id }) => id !== track.id)
		.flatMap((other): TimelineElement[] => other.elements)
		.filter((element) => was.get(element.id) === element.startTime &&
			spans.some((span) => element.startTime < endOf(span) && endOf(element) > span.startTime)).length;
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
