import type { ElementAnimations } from "@/animation/types";
import type { EffectPass } from "@/effects/types";
import type { LutFile } from "@/effects/lut/lut-file";
import type { ParamValues } from "@/params";
import { BaseNode } from "./base-node";

export type EffectLayerNodeParams = {
	effectType: string;
	effectParams: ParamValues;
	/** The LUT the effect uses. */
	lut?: LutFile;
	/** Keyframes of the effect's settings, on `params.<key>` like a graphic's. */
	animations?: ElementAnimations;
	timeOffset: number;
	duration: number;
};

export type ResolvedEffectLayerNodeState = {
	passes: EffectPass[];
};

export class EffectLayerNode extends BaseNode<
	EffectLayerNodeParams,
	ResolvedEffectLayerNodeState
> {}
