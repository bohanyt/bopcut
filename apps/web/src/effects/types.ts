import type { StaticMessageKey } from "@/i18n/translate";
import type { ParamDefinition, ParamValues } from "@/params";
import type { VisualElement } from "@/timeline";
import type { ColorCube } from "@/effects/lut/cube";
import type { EffectTable } from "@/effects/table";

export interface Effect {
	id: string;
	type: string;
	params: ParamValues;
	enabled: boolean;
}

export type EffectUniformValue = number | number[];

export interface EffectPass {
	shader: string;
	uniforms: Record<string, EffectUniformValue>;
	/** The colors the pass looks up, for the shaders that read a table. */
	table?: EffectTable;
}

export interface EffectPassTemplate {
	shader: string;
	uniforms(params: {
		effectParams: ParamValues;
		width: number;
		height: number;
		/** Seconds since the clip or the adjustment layer started (grain changes with it). */
		time: number;
	}): Record<string, EffectUniformValue>;
}

export interface EffectRendererConfig {
	passes: EffectPassTemplate[];
	buildPasses?: (params: {
		effectParams: ParamValues;
		width: number;
		height: number;
		/** Seconds since the clip or the adjustment layer started (grain changes with it). */
		time: number;
		/** The LUT its `mediaId` setting names, once read. */
		lut?: ColorCube;
	}) => EffectPass[];
}

export interface EffectDefinition {
	type: string;
	name: string;
	nameKey: StaticMessageKey;
	keywords: string[];
	params: ParamDefinition[];
	/** The clips it works on, when not every clip with a picture. Such an effect is no adjustment layer: that has no picture of its own. */
	clipTypes?: readonly VisualElement["type"][];
	/** Runs before the clip's other effects, wherever it was added (a key must see the colors as they were shot). */
	runsFirst?: boolean;
	/** One line under its settings, for what they do not say. */
	hintKey?: StaticMessageKey;
	renderer: EffectRendererConfig;
}
