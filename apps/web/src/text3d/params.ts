// Text with a thickness: a text clip whose letters stand in space as a 3D model does. It keeps everything
// that makes it a text (its words, font, size, place and animation) and takes these settings on top, stored
// on the clip only once set. The camera, light and shadow ones are those of a 3D model (params/registry).
import type { StaticMessageKey } from "@/i18n/translate";
import type { ParamDefinition } from "@/params";

export const TEXT_3D = "text3d.enabled";
const ON = { param: TEXT_3D, equals: true } as const;
/** Flat and toon shading have no shine and mirror nothing. */
const LIT = { param: "modelShading", equals: "file" } as const;

/** What text in 3D has that a model does not. Sizes are a percent of the text's size, so they grow with it. */
export const TEXT_3D_OWN_PARAMS: ParamDefinition[] = [
	{ key: TEXT_3D, labelKey: "params.text3d", type: "boolean", default: false, keyframable: false },
	{ key: "text3d.depth", labelKey: "params.text3dDepth", type: "number", default: 25, min: 0, max: 1000, step: 0.5, slider: { max: 150, curve: "quadratic" }, dependencies: [ON] },
	{ key: "text3d.edge", labelKey: "params.text3dEdge", type: "number", default: 2, min: 0, max: 20, step: 0.1, keyframable: false, slider: { max: 8 }, dependencies: [ON] },
	{
		key: "text3d.edgeShape", labelKey: "params.text3dEdgeShape", type: "select", default: "round", keyframable: false,
		options: [
			{ value: "round", labelKey: "params.text3dEdgeRound" },
			{ value: "straight", labelKey: "params.text3dEdgeStraight" },
		],
		dependencies: [ON],
	},
	{ key: "text3d.sideColor", labelKey: "params.text3dSideColor", type: "color", default: "#8f96a8", dependencies: [ON] },
	{ key: "text3d.shine", labelKey: "params.text3dShine", type: "number", default: 30, min: 0, max: 100, step: 1, slider: {}, dependencies: [ON, LIT] },
	{ key: "text3d.metal", labelKey: "params.text3dMetal", type: "number", default: 0, min: 0, max: 100, step: 1, slider: {}, dependencies: [ON, LIT] },
];

/** The settings of a 3D model that text in 3D has no use for: it is its own file and stands where the text is. */
export const NOT_FOR_TEXT: ReadonlySet<string> = new Set([
	"modelPlacement", "modelTexture", "modelAnimation", "modelAnimationName", "modelAnimationLoop", "modelAnimationSpeed", "modelAnimationStart",
]);
/** Brighter than a model's light, so the front of the letters has about the color that was picked. */
export const TEXT_3D_LIGHT: Readonly<Record<string, number>> = { lightIntensity: 3.5, ambientIntensity: 1.2 };

/** Settings of a 3D model that text in 3D has under a name that fits it: the setting's own, and those of its options. */
export const TEXT_3D_LABELS: Readonly<Record<string, { label?: StaticMessageKey; options?: Readonly<Record<string, StaticMessageKey>> }>> = {
	modelScale: { label: "params.text3dSize" },
	modelShading: { options: { file: "params.text3dShadingReal" } },
	modelShadow: { options: { all: "params.text3dShadowAll" } },
};

/** Whether a clip is text in 3D. Captions stay flat: their words are timed and colored one by one. */
export const is3dText = (element: { type: string; params: object; caption?: unknown }): boolean =>
	element.type === "text" && !element.caption && (element.params as Record<string, unknown>)[TEXT_3D] === true;
