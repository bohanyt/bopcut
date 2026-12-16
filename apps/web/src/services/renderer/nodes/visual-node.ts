import type { PresetSettings } from "@/animation/presets";
import { BaseNode } from "./base-node";
import type { Effect, EffectPass } from "@/effects/types";
import type { LutFile } from "@/effects/lut/lut-file";
import type { Mask } from "@/masks/types";
import type { BlendMode, Transform } from "@/rendering";
import type { RetimeConfig, VisualElement } from "@/timeline";
import type { ShakeSettings } from "@/rendering/shake";

/** An effect as it is drawn: one that uses a LUT comes with the LUT's file. */
export type DrawnEffect = Effect & { lut?: LutFile };

export interface VisualNodeParams {
	duration: number;
	timeOffset: number;
	trimStart: number;
	trimEnd: number;
	retime?: RetimeConfig;
	transform: Transform;
	animations?: VisualElement["animations"];
	opacity: number;
	blendMode?: BlendMode;
	effects?: DrawnEffect[];
	masks?: Mask[];
	/** Camera shake added on top of the transform (see rendering/shake.ts). */
	shake?: ShakeSettings;
	/** In and out animation presets drawn on top (see animation/presets.ts). */
	presets?: PresetSettings;
}

export interface ResolvedVisualNodeState {
	localTime: number;
	transform: Transform;
	opacity: number;
	effectPasses: EffectPass[][];
}

export interface ResolvedVisualSourceNodeState extends ResolvedVisualNodeState {
	source: CanvasImageSource;
	sourceWidth: number;
	sourceHeight: number;
	/** Changes when the pixels change although `source` is the same object: video decoders reuse a small pool of canvases, so a new frame can arrive in the canvas of an earlier one. */
	sourceVersion?: number;
}

export abstract class VisualNode<
	Params extends VisualNodeParams = VisualNodeParams,
	Resolved extends ResolvedVisualNodeState = ResolvedVisualNodeState,
> extends BaseNode<Params, Resolved> {}
