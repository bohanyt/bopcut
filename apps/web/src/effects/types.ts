import type { StaticMessageKey } from "@/i18n/translate";
import type { ParamDefinition, ParamValues } from "@/params";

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
	}) => EffectPass[];
}

export interface EffectDefinition {
	type: string;
	name: string;
	nameKey: StaticMessageKey;
	keywords: string[];
	params: ParamDefinition[];
	renderer: EffectRendererConfig;
}
