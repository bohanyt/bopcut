// The cuts of a track: where two clips touch, as a roll finds them (within half a frame, transition parts
// left out). Pure, so the cut zones, the Roll tool and the keys agree on what a cut is.
import type { FrameRate } from "opencut-wasm";
import type { ElementRef, SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";
import { isTransitionPart, transitionSourceId } from "@/timeline/transition-link";
import { TICKS_PER_SECOND } from "@/wasm";

export interface Cut {
	before: TimelineElement;
	after: TimelineElement;
}

export const frameTicksOf = (fps: FrameRate) => (TICKS_PER_SECOND * fps.denominator) / fps.numerator;

const endOf = (element: TimelineElement) => element.startTime + element.duration;
const tracksOf = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];

/** The track's cuts, in time order. */
export function touchingCuts({ elements, frameTicks }: { elements: readonly TimelineElement[]; frameTicks: number }): Cut[] {
	const clips = elements.filter((element) => !isTransitionPart(element)).sort((a, b) => a.startTime - b.startTime);
	return clips.flatMap((after, index) => {
		const before = clips[index - 1];
		return before && Math.abs(endOf(before) - after.startTime) <= frameTicks / 2 ? [{ before, after }] : [];
	});
}

/** The edge of a clip that a roll takes: its touching cut nearest to `time`, or the nearest edge when it has none. */
export function rollEdge({ tracks, ref, time, frameTicks }: { tracks: SceneTracks; ref: ElementRef; time: number; frameTicks: number }): "start" | "end" {
	const track = tracksOf(tracks).find(({ id }) => id === ref.trackId);
	const clip = track?.elements.find(({ id }) => id === ref.elementId);
	if (!track || !clip) return "start";
	const cuts = touchingCuts({ elements: track.elements, frameTicks });
	const start = cuts.some(({ after }) => after.id === clip.id);
	const end = cuts.some(({ before }) => before.id === clip.id);
	if (start !== end) return start ? "start" : "end";
	return Math.abs(time - clip.startTime) <= Math.abs(endOf(clip) - time) ? "start" : "end";
}

/** The clip a press or a selection stands for: a transition part stands for the clip its transition is on. */
export function clipBehind({ tracks, ref }: { tracks: SceneTracks; ref: ElementRef }): ElementRef {
	const all = tracksOf(tracks);
	const element = all.find(({ id }) => id === ref.trackId)?.elements.find(({ id }) => id === ref.elementId);
	if (!element || !isTransitionPart(element)) return ref;
	const elementId = transitionSourceId({ tracks, part: element });
	const track = elementId && all.find(({ elements }) => elements.some(({ id }) => id === elementId));
	return elementId && track ? { trackId: track.id, elementId } : ref;
}
