import type { ElementType, VisualElement } from "./types";
import type { ParamValues } from "@/params";
import type { TextStylePreset } from "@/text/presets";
import type { TransitionType } from "@/agent/clip-transition";

interface BaseDragData {
	id: string;
	name: string;
}

export interface MediaDragData extends BaseDragData {
	type: "media";
	mediaType: "image" | "video" | "audio";
	targetElementTypes?: ElementType[];
}

export interface TextDragData extends BaseDragData {
	type: "text";
	content: string;
	/** A saved text style the dropped text takes (else the default preset's, when one is set). */
	preset?: TextStylePreset;
	/** The dropped text is in 3D (text3d/looks). */
	solid?: boolean;
}

export interface StickerDragData extends BaseDragData {
	type: "sticker";
	stickerId: string;
}

export interface GraphicDragData extends BaseDragData {
	type: "graphic";
	definitionId: string;
	params: Partial<ParamValues>;
}

export interface EffectDragData extends BaseDragData {
	type: "effect";
	effectType: string;
	targetElementTypes: VisualElement["type"][];
	/** It goes on a clip only, never on a track of its own as an adjustment layer. */
	clipsOnly?: boolean;
}

/** A design from the Templates panel. */
export interface TemplateDragData extends BaseDragData {
	type: "template";
	/** Seconds. */
	duration: number;
}

/** A transition from the Transitions tab, dropped at a cut. */
export interface TransitionDragData extends BaseDragData {
	type: "transition";
	transition: TransitionType;
}

export type TimelineDragData =
	| MediaDragData
	| TextDragData
	| StickerDragData
	| GraphicDragData
	| EffectDragData
	| TemplateDragData
	| TransitionDragData;
