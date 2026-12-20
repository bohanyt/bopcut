// Transitions from the editor: adds, changes or removes the transition into a clip with the same op
// agents use, so the parts are the same editable clips and keyframes (see AGENT.md, the transition op).
import type { FrameRate } from "opencut-wasm";
import type { SceneTracks, TScene } from "@/timeline";
import type { TransitionExtras } from "@/timeline/transition-link";
import type { TransitionType } from "@/timeline/transition-types";
import { LOCKED_TRANSITION_ERROR, lockedTransitionParts, withoutClipTransition } from "./clip-transition-parts";
import { computeAgentDraft } from "./draft";
import type { AgentEasing } from "./elements";

export * from "./clip-transition-parts";
export type { TransitionType };
/** The easings the editor offers: even, or slow at both ends. */
export type TransitionEasing = Extract<AgentEasing, "linear" | "ease-in-out">;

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
