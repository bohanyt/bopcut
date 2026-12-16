// Transitions from the editor: adds, changes or removes the transition into a clip with the same op
// agents use, so the parts are the same editable clips and keyframes (see AGENT.md, the transition op).
import { getChannel, removeElementKeyframe } from "@/animation/keyframes";
import { isScalarChannel } from "@/animation/interpolation";
import type { FrameRate } from "opencut-wasm";
import type { SceneTracks, TScene, TimelineElement, TimelineTrack } from "@/timeline";
import { isLockedElement } from "@/timeline/lock";
import { type TransitionExtras, transitionPartType, transitionPartsOf } from "@/timeline/transition-link";
import { SLIDE_IN } from "@/timeline/transition-types";
import { computeAgentDraft } from "./draft";
import type { TransitionType } from "./draft-ops/transition";
import type { AgentEasing } from "./elements";
import { TICKS_PER_SECOND } from "@/wasm";

export type { TransitionType };
/** The easings the editor offers: even, or slow at both ends. */
export type TransitionEasing = Extract<AgentEasing, "linear" | "ease-in-out">;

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

/**
 * The clip without the slide-in a slide (or whip) transition gave it: its keys of the position the
 * slide moves at 0 s and where the slide ends (`end`, the part's length; else the next key, for a part
 * that got shorter since), when the first is as far from the second as the slide starts away (a canvas
 * width or height). Keys the person added later stay, also ones inside the slide.
 */
function withoutSlideIn({ element, type, end, canvas }: {
	element: TimelineElement; type: TransitionType; end: number; canvas: { width: number; height: number };
}): TimelineElement {
	const slide = SLIDE_IN[type];
	if (!slide) return element;
	const channel = getChannel({ animations: element.animations, propertyPath: slide.path });
	if (!channel || !isScalarChannel(channel)) return element;
	const keys = [...channel.keys].sort((a, b) => a.time - b.time);
	const first = keys[0];
	const second = keys.find((key) => Math.abs(key.time - end) <= 1) ?? keys[1];
	if (!first || !second || first === second || first.time !== 0 || Math.abs(first.value - second.value - slide.from(canvas)) > 0.5) return element;
	let animations = removeElementKeyframe({ animations: element.animations, propertyPath: slide.path, keyframeId: first.id });
	animations = removeElementKeyframe({ animations, propertyPath: slide.path, keyframeId: second.id });
	return { ...element, animations } as TimelineElement;
}

/** `tracks` without the transition into the clip `elementId`: its parts, the tracks they leave empty, and a slide-in. */
export function withoutClipTransition({ tracks, elementId, canvas }: { tracks: SceneTracks; elementId: string; canvas: { width: number; height: number } }): SceneTracks {
	const transition = readClipTransition({ tracks, elementId });
	if (!transition) return tracks;
	const partIds = new Set(transition.parts.map(({ element }) => element.id));
	const partTracks = new Set(transition.parts.map(({ track }) => track.id));
	// Every slide among the parts (an agent may have given the clip more than one kind) and where it ends.
	const slides = transition.parts.flatMap(({ element }) => {
		const type = transitionPartType(element);
		return type && SLIDE_IN[type] ? [{ type, end: element.duration }] : [];
	});
	const withoutSlides = (element: TimelineElement) =>
		slides.reduce((clip, { type, end }) => withoutSlideIn({ element: clip, type, end, canvas }), element);
	const strip = <T extends TimelineTrack>(track: T): T => {
		const elements = track.elements
			.filter((element) => !partIds.has(element.id))
			.map((element) => (slides.length > 0 && element.id === elementId ? withoutSlides(element) : element));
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

/**
 * The root scene's tracks with the transition into the clip `elementId` set to `type` (replacing one it
 * had), with the length it got and whether that is shorter than asked (the footage left, or the clip's
 * own length), or the op's error. Lengths are in seconds. A mixed kind's `params` and a flash's or dip's
 * `color` go to the op as given (the transition the clip had keeps its own when the caller passes them).
 */
export function setClipTransition({
	scenes,
	sceneId,
	elementId,
	type,
	duration,
	easing,
	params,
	color,
	canvas,
	fps,
}: TransitionExtras & {
	scenes: TScene[];
	sceneId: string;
	elementId: string;
	type: TransitionType;
	duration: number;
	/** Even, Smooth, or another curve as [x1, y1, x2, y2] (one an agent gave it). */
	easing: TransitionEasing | [number, number, number, number];
	canvas: { width: number; height: number };
	fps: FrameRate;
}): { tracks: SceneTracks; duration: number; shortened: boolean } | { error: string } {
	const scene = scenes.find(({ id }) => id === sceneId);
	if (!scene) return { error: "scene not found" };
	if (lockedTransitionParts({ tracks: scene.tracks, elementId }) > 0) return { error: LOCKED_TRANSITION_ERROR };
	const cleared = withoutClipTransition({ tracks: scene.tracks, elementId, canvas });
	const start = cleared === scene.tracks ? scenes : scenes.map((each) => (each.id === sceneId ? { ...each, tracks: cleared } : each));
	const outcome = computeAgentDraft({
		scenes: start,
		rootSceneId: sceneId,
		ops: [{ op: "transition", match: { id: elementId }, type, duration, easing, ...(params && { params }), ...(color && { color }) }],
		mediaFor: () => undefined,
		canvas,
		fps,
		ripple: false,
		atomic: true,
	});
	const result = outcome.results[0];
	if (!outcome.applied || !result?.ok) return { error: typeof result?.error === "string" ? result.error : "the transition could not be added" };
	const tracks = outcome.scenes.find(({ id }) => id === sceneId)?.tracks;
	return tracks ? { tracks, duration: Number(result.duration), shortened: result.shortened === true } : { error: "scene not found" };
}
