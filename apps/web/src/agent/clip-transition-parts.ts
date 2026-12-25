// The transition a clip has: its parts, whether they are locked, and the tracks without it.
import type { SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";
import { isLockedElement } from "@/timeline/lock";
import { withoutSlideIn } from "@/timeline/slide-in";
import { transitionPartType, transitionPartsOf } from "@/timeline/transition-link";
import type { TransitionType } from "@/timeline/transition-types";
import { TICKS_PER_SECOND } from "@/wasm";

export interface ClipTransition {
	/** Null for parts whose kind cannot be told (not made by the transition op). */
	type: TransitionType | null;
	/** Seconds: the longest part. */
	duration: number;
	parts: Array<{ element: TimelineElement; track: TimelineTrack }>;
}

/** The transition into the clip `elementId`, or null when it has none. */
export function readClipTransition({ tracks, elementId }: { tracks: SceneTracks; elementId: string }): ClipTransition | null {
	const parts = transitionPartsOf({ tracks, elementId });
	if (parts.length === 0) return null;
	const type = parts.map(({ element }) => transitionPartType(element)).find(Boolean);
	return {
		type: type ?? null,
		duration: Math.max(...parts.map(({ element }) => element.duration)) / TICKS_PER_SECOND,
		parts,
	};
}

/** The error for a transition with a locked part: it stays as it is. */
export const LOCKED_TRANSITION_ERROR = "transition: a part of the transition is locked";

/**
 * How many parts of the transition into the clip `elementId` are locked, or sit on a locked track (the
 * transition flashes track, say). Such a transition is neither changed nor removed.
 */
export function lockedTransitionParts({ tracks, elementId }: { tracks: SceneTracks; elementId: string }): number {
	return transitionPartsOf({ tracks, elementId }).filter(({ element, track }) => isLockedElement(track, element)).length;
}

/** `tracks` without the transition into the clip `elementId`: its parts, the tracks they leave empty, and a slide-in. */
export function withoutClipTransition({ tracks, elementId }: { tracks: SceneTracks; elementId: string }): SceneTracks {
	const transition = readClipTransition({ tracks, elementId });
	if (!transition) return tracks;
	const partIds = new Set(transition.parts.map(({ element }) => element.id));
	const partTracks = new Set(transition.parts.map(({ track }) => track.id));
	// Every slide among the parts (an agent may have given the clip more than one kind).
	const withoutSlides = (element: TimelineElement) =>
		transition.parts.reduce((clip, { element: part }) => withoutSlideIn({ element: clip, part, type: transitionPartType(part) }), element);
	const strip = <T extends TimelineTrack>(track: T): T => {
		const elements = track.elements
			.filter((element) => !partIds.has(element.id))
			.map((element) => (element.id === elementId ? withoutSlides(element) : element));
		return (elements.length === track.elements.length && elements.every((element, i) => element === track.elements[i])
			? track
			: { ...track, elements }) as T;
	};
	return {
		main: strip(tracks.main),
		overlay: tracks.overlay.map(strip).filter((track) => !(partTracks.has(track.id) && track.elements.length === 0)),
		audio: tracks.audio.map(strip),
	};
}
