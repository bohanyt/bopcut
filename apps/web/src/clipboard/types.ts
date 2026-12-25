import type { EditorCore } from "@/core";
import type {
	AnimationInterpolation,
	AnimationPath,
	NormalizedCubicBezier,
	ScalarCurveKeyframePatch,
	SelectedKeyframeRef,
} from "@/animation/types";
import type { ParamValue, ParamValues } from "@/params";
import type { Command } from "@/commands/base-command";
import type {
	CreateTimelineElement,
	ElementRef,
	TimelineElement,
	TScene,
	TrackType,
} from "@/timeline";
import type { ImportedFile } from "@/services/storage/types";
import type { MediaTime } from "@/wasm";

export interface ElementClipboardItem {
	trackId: string;
	trackType: TrackType;
	/** Position of the source track at copy time: 0 is the main track, above it is positive, audio is negative. */
	layer: number;
	/** The sound effects of the source track, when it has any: a new track for the pasted clips has them too. */
	trackFx?: ParamValues;
	element: CreateTimelineElement;
	/** The copied element's id: a transition part copied with its clip leads into the clip's pasted copy. */
	copiedId?: string;
	/** For a clip attached to one that was not copied with it: its settings where that is not there to follow. */
	free?: Pick<TimelineElement, "params" | "animations">;
}

export interface KeyframeClipboardCurvePatch {
	componentKey: string;
	patch: ScalarCurveKeyframePatch;
}

/** How a keyframe moves on to the next one: a curve (as in the graph editor), straight, or held. */
export type KeyframeEasing = NormalizedCubicBezier | "linear" | "step";

export interface KeyframeClipboardItem {
	propertyPath: AnimationPath;
	timeOffset: MediaTime;
	value: ParamValue;
	interpolation: AnimationInterpolation;
	curvePatches: KeyframeClipboardCurvePatch[];
	/** The segment to the next keyframe at copy time, for pasting only the easing; none on a last keyframe. */
	easing?: KeyframeEasing;
}

export interface ElementsClipboardEntry {
	type: "elements";
	items: ElementClipboardItem[];
	/** Nested scenes of copied compound clips as they were at copy time; paste deep-copies them. */
	scenes: TScene[];
	/**
	 * The file on disk of each media the clips use, by media id: another project that imported the same
	 * file takes the clips with its own media.
	 */
	files?: Record<string, ImportedFile>;
}

export interface KeyframesClipboardEntry {
	type: "keyframes";
	sourceElement: ElementRef;
	items: KeyframeClipboardItem[];
}

export interface ClipboardEntryByType {
	elements: ElementsClipboardEntry;
	keyframes: KeyframesClipboardEntry;
}

export type ClipboardEntry = ClipboardEntryByType[keyof ClipboardEntryByType];
export type ClipboardEntryType = keyof ClipboardEntryByType;

export interface CopyContext {
	editor: EditorCore;
	selectedElements: ElementRef[];
	selectedKeyframes: SelectedKeyframeRef[];
}

export interface PasteContext {
	editor: EditorCore;
	selectedElements: ElementRef[];
	selectedKeyframes: SelectedKeyframeRef[];
	time: MediaTime;
}

export interface ClipboardHandler<TType extends ClipboardEntryType> {
	type: TType;
	canCopy(context: CopyContext): boolean;
	copy(context: CopyContext): ClipboardEntryByType[TType] | null;
	paste(args: {
		entry: ClipboardEntryByType[TType];
		context: PasteContext;
	}): Command | null;
}

export type ClipboardHandlerMap = {
	[TType in ClipboardEntryType]: ClipboardHandler<TType>;
};
