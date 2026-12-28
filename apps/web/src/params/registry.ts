import type { StaticMessageKey } from "@/i18n/translate";
import type {
	ParamDefinition,
	ParamValue,
	ParamValues,
} from "@/params";
import { MIN_TRANSFORM_SCALE } from "@/animation/transform";
import type { BlendMode } from "@/rendering";
import type {
	ElementType,
	TimelineElement,
} from "@/timeline";
import { DEFAULTS, DEFAULT_TEXT_CONTENT } from "@/timeline/defaults";
import { textFitParams } from "@/text/fit";
import { textStyleParams } from "@/text/style";
import { VOLUME_DB_MAX, VOLUME_DB_MIN } from "@/timeline/audio-constants";
import { modelPartParam, parsePartKey, partParamDefinition } from "@/model3d/parts";
import { place3dParamDefinition } from "@/space3d/place";
import { boxParamDefinition } from "@/media/picture-box";
import { NOT_FOR_TEXT, TEXT_3D, TEXT_3D_LABELS, TEXT_3D_LIGHT, TEXT_3D_OWN_PARAMS } from "@/text3d/params";
import { eqParamDefinition } from "@/media/audio-eq";
import { compParamDefinition } from "@/media/audio-compressor";
import { dynamicsParamDefinition } from "@/media/audio-dynamics";
import { revParamDefinition } from "@/media/audio-reverb";
import { MAX_PITCH_SHIFT } from "@/retime/pitch";
import { satParamDefinition } from "@/media/audio-saturation";
import { audioChainParamDefinition } from "@/media/audio-chain";
import {
	CORNER_RADIUS_MAX,
	CORNER_RADIUS_MIN,
} from "@/text/background";

export type ElementParamDefinition<TKey extends string = string> =
	ParamDefinition<TKey> & {
		read?: ({ element }: { element: TimelineElement }) => ParamValue | null;
		write?: ({
			element,
			value,
		}: {
			element: TimelineElement;
			value: ParamValue;
		}) => TimelineElement;
	};

export function buildDefaultParamValues(
	params: readonly ParamDefinition[],
): ParamValues {
	const values: ParamValues = {};
	for (const param of params) {
		if (!param.unset) values[param.key] = param.default;
	}
	return values;
}

export class DefinitionRegistry<TKey extends string, TDefinition> {
	private definitions = new Map<TKey, TDefinition>();
	private entityName: string;

	constructor(entityName: string) {
		this.entityName = entityName;
	}

	register({
		key,
		definition,
	}: {
		key: TKey;
		definition: TDefinition;
	}): void {
		this.definitions.set(key, definition);
	}

	has(key: TKey): boolean {
		return this.definitions.has(key);
	}

	get(key: TKey): TDefinition {
		const def = this.definitions.get(key);
		if (!def) {
			throw new Error(`Unknown ${this.entityName}: ${key}`);
		}
		return def;
	}

	getAll(): TDefinition[] {
		return Array.from(this.definitions.values());
	}
}

const BLEND_MODE_OPTIONS: Array<{ value: BlendMode; labelKey: StaticMessageKey }> = [
	{ value: "normal", labelKey: "params.normal" },
	{ value: "darken", labelKey: "params.darken" },
	{ value: "multiply", labelKey: "params.multiply" },
	{ value: "color-burn", labelKey: "params.colorBurn" },
	{ value: "lighten", labelKey: "params.lighten" },
	{ value: "screen", labelKey: "params.screen" },
	{ value: "plus-lighter", labelKey: "params.plusLighter" },
	{ value: "color-dodge", labelKey: "params.colorDodge" },
	{ value: "overlay", labelKey: "params.overlay" },
	{ value: "soft-light", labelKey: "params.softLight" },
	{ value: "hard-light", labelKey: "params.hardLight" },
	{ value: "difference", labelKey: "params.difference" },
	{ value: "exclusion", labelKey: "params.exclusion" },
	{ value: "hue", labelKey: "params.hue" },
	{ value: "saturation", labelKey: "params.saturation" },
	{ value: "color", labelKey: "common.color" },
	{ value: "luminosity", labelKey: "params.luminosity" },
];

const visualElementParams: ElementParamDefinition[] = [
	{
		key: "transform.positionX",
		labelKey: "params.positionX",
		type: "number",
		default: DEFAULTS.element.transform.position.x,
		min: -100_000,
		step: 1,
		// Canvas pixels per pixel dragged on the field's handle: a drag across the panel (about 300 px)
		// moves 600 px, most of a 1080-wide frame. Dragging in the preview places a clip exactly.
		scrubPerPixel: 2,
	},
	{
		key: "transform.positionY",
		labelKey: "params.positionY",
		type: "number",
		default: DEFAULTS.element.transform.position.y,
		min: -100_000,
		step: 1,
		// Canvas pixels per pixel dragged on the field's handle: a drag across the panel (about 300 px)
		// moves 600 px, most of a 1080-wide frame. Dragging in the preview places a clip exactly.
		scrubPerPixel: 2,
	},
	{
		key: "transform.scaleX",
		labelKey: "params.scaleX",
		type: "number",
		default: DEFAULTS.element.transform.scaleX,
		// Negative mirrors the clip, as dragging an edge handle past the centre does.
		min: -100_000,
		minMagnitude: MIN_TRANSFORM_SCALE,
		step: 0.01,
	},
	{
		key: "transform.scaleY",
		labelKey: "params.scaleY",
		type: "number",
		default: DEFAULTS.element.transform.scaleY,
		// Negative mirrors the clip, as dragging an edge handle past the centre does.
		min: -100_000,
		minMagnitude: MIN_TRANSFORM_SCALE,
		step: 0.01,
	},
	{
		key: "transform.rotate",
		labelKey: "params.rotate",
		type: "number",
		default: DEFAULTS.element.transform.rotate,
		min: -360,
		max: 360,
		step: 1,
		slider: { min: -180, max: 180, detent: 0 },
	},
	{
		key: "shake.intensity",
		labelKey: "params.shake",
		type: "number",
		default: 0,
		min: 0,
		max: 400,
		step: 0.5,
		slider: { max: 60, curve: "quadratic" },
	},
	{
		key: "shake.frequency",
		labelKey: "params.shakeSpeed",
		type: "number",
		default: 8,
		min: 0.1,
		max: 60,
		step: 0.1,
		keyframable: false,
		slider: { min: 0.5, max: 30, curve: "quadratic" },
	},
	{
		key: "shake.rotation",
		labelKey: "params.shakeRotation",
		type: "number",
		default: 0,
		min: 0,
		max: 45,
		step: 0.1,
		keyframable: false,
		slider: { max: 15, curve: "quadratic" },
	},
	{
		key: "shake.seed",
		labelKey: "params.shakePattern",
		type: "number",
		default: 1,
		min: 0,
		max: 9999,
		step: 1,
		keyframable: false,
	},
	// A camera held by hand (rendering/held.ts): a movement made by code, or the one measured from a video and kept in held.curve.
	{
		key: "held.like",
		labelKey: "params.held",
		type: "select",
		default: "none",
		keyframable: false,
		unset: true,
		options: [
			{ value: "none", labelKey: "params.heldNone" },
			{ value: "calm", labelKey: "params.heldCalm" },
			{ value: "walk", labelKey: "params.heldWalk" },
			{ value: "run", labelKey: "params.heldRun" },
			{ value: "jolt", labelKey: "params.heldJolt" },
			{ value: "video", labelKey: "params.heldVideo" },
		],
	},
	{ key: "held.strength", labelKey: "params.heldStrength", type: "number", default: 1, min: 0, max: 2, step: 0.05, keyframable: false, unset: true, slider: { max: 2, detent: 1 } },
	{ key: "held.smooth", labelKey: "params.heldSmooth", type: "number", default: 0, min: 0, max: 1, step: 0.05, keyframable: false, unset: true, slider: { max: 1 } },
	{ key: "held.start", labelKey: "params.heldStart", type: "number", default: 0, min: 0, step: 0.1, keyframable: false, unset: true },
	// The measured movement as one short text (h1:…); no row shows it.
	{ key: "held.curve", labelKey: "params.heldVideo", type: "text", default: "", keyframable: false, unset: true },
	{ key: "motionBlur", labelKey: "params.motionBlur", type: "boolean", default: false, keyframable: false },
	{
		key: "opacity",
		labelKey: "params.opacity",
		type: "number",
		default: DEFAULTS.element.opacity,
		min: 0,
		max: 1,
		step: 0.01,
		unit: "percent",
		slider: {},
	},
	{
		key: "blendMode",
		labelKey: "params.blendMode",
		type: "select",
		default: DEFAULTS.element.blendMode,
		keyframable: false,
		options: BLEND_MODE_OPTIONS,
	},
];

export const model3dParams: ElementParamDefinition[] = [
	{
		key: "modelPlacement",
		labelKey: "params.modelPlacement",
		type: "select",
		default: "fit",
		keyframable: false,
		options: [
			{ value: "fit", labelKey: "params.modelPlacementFit" },
			{ value: "file", labelKey: "params.modelPlacementFile" },
		],
	},
	{
		key: "modelAnimation",
		labelKey: "params.modelAnimation",
		type: "select",
		default: "play",
		keyframable: false,
		options: [
			{ value: "play", labelKey: "params.modelAnimationPlay" },
			{ value: "still", labelKey: "params.modelAnimationStill" },
		],
	},
	// Which of the file's animations, and how it plays (see model3d/animation-time). The name is picked
	// from the file's own in the 3D tab's Animation section.
	{ key: "modelAnimationName", labelKey: "params.modelAnimationName", type: "text", default: "", keyframable: false },
	{
		key: "modelAnimationLoop",
		labelKey: "params.modelAnimationLoop",
		type: "select",
		default: "once",
		keyframable: false,
		options: [
			{ value: "once", labelKey: "params.modelAnimationLoopOnce" },
			{ value: "loop", labelKey: "params.modelAnimationLoopLoop" },
			{ value: "pingpong", labelKey: "params.modelAnimationLoopPingpong" },
		],
		dependencies: [{ param: "modelAnimation", equals: "play" }],
	},
	{ key: "modelAnimationSpeed", labelKey: "params.modelAnimationSpeed", type: "number", default: 1, min: 0, max: 10, step: 0.05, keyframable: false, slider: { max: 3, detent: 1 }, dependencies: [{ param: "modelAnimation", equals: "play" }] },
	{ key: "modelAnimationStart", labelKey: "params.modelAnimationStart", type: "number", default: 0, min: 0, max: 3600, step: 0.01, keyframable: false, slider: { max: 10 } },
	{
		key: "modelTexture",
		labelKey: "params.modelTexture",
		type: "select",
		default: "smooth",
		keyframable: false,
		options: [
			{ value: "smooth", labelKey: "params.modelTextureSmooth" },
			{ value: "pixel", labelKey: "params.modelTexturePixel" },
		],
	},
	{
		key: "modelShading",
		labelKey: "params.modelShading",
		type: "select",
		default: "file",
		keyframable: false,
		options: [
			{ value: "file", labelKey: "params.modelShadingFile" },
			{ value: "flat", labelKey: "params.modelShadingFlat" },
			{ value: "toon", labelKey: "params.modelShadingToon" },
		],
	},
	{ key: "flatAmbient", labelKey: "params.flatAmbient", type: "number", default: 0.5, min: 0, max: 2, step: 0.01, slider: {}, dependencies: [{ param: "modelShading", equals: "flat" }] },
	{ key: "flatDiffuse", labelKey: "params.flatDiffuse", type: "number", default: 0.62, min: 0, max: 2, step: 0.01, slider: {}, dependencies: [{ param: "modelShading", equals: "flat" }] },
	{ key: "flatGain", labelKey: "params.flatGain", type: "number", default: 1.06, min: 0, max: 3, step: 0.01, slider: {}, dependencies: [{ param: "modelShading", equals: "flat" }] },
	{ key: "flatTint", labelKey: "params.flatTint", type: "color", default: "#1a0f42", dependencies: [{ param: "modelShading", equals: "flat" }] },
	{ key: "flatTintAmount", labelKey: "params.flatTintAmount", type: "number", default: 0.55, min: 0, max: 2, step: 0.01, slider: {}, dependencies: [{ param: "modelShading", equals: "flat" }] },
	// Toon light (cel shading): bands of light, a shade color in the darkest, a highlight and an outline.
	{ key: "toonSteps", labelKey: "params.toonSteps", type: "number", default: 3, min: 2, max: 5, step: 1, keyframable: false, slider: {}, dependencies: [{ param: "modelShading", equals: "toon" }] },
	{ key: "toonSoftness", labelKey: "params.toonSoftness", type: "number", default: 0.1, min: 0, max: 1, step: 0.01, slider: {}, dependencies: [{ param: "modelShading", equals: "toon" }] },
	{ key: "toonShade", labelKey: "params.toonShade", type: "color", default: "#7d82c4", dependencies: [{ param: "modelShading", equals: "toon" }] },
	{ key: "toonHighlight", labelKey: "params.toonHighlight", type: "number", default: 0, min: 0, max: 1, step: 0.01, slider: {}, dependencies: [{ param: "modelShading", equals: "toon" }] },
	{ key: "toonOutline", labelKey: "params.toonOutline", type: "number", default: 3, min: 0, max: 40, step: 0.1, slider: { max: 12 }, dependencies: [{ param: "modelShading", equals: "toon" }] },
	{ key: "toonOutlineColor", labelKey: "params.toonOutlineColor", type: "color", default: "#1f1a2e", dependencies: [{ param: "modelShading", equals: "toon" }] },
	{ key: "modelSoftEdge", labelKey: "params.modelSoftEdge", type: "number", default: 0, min: 0, max: 60, step: 0.1, slider: { max: 20 } },
	{ key: "rotationX", labelKey: "params.rotationX", type: "number", default: 0, min: -3600, max: 3600, step: 1, slider: { min: -180, max: 180, detent: 0 } },
	{ key: "rotationY", labelKey: "params.rotationY", type: "number", default: 0, min: -3600, max: 3600, step: 1, slider: { min: -180, max: 180, detent: 0 } },
	{ key: "rotationZ", labelKey: "params.rotationZ", type: "number", default: 0, min: -3600, max: 3600, step: 1, slider: { min: -180, max: 180, detent: 0 } },
	{ key: "modelScale", labelKey: "params.modelScale", type: "number", default: 1, min: 0.01, max: 10, step: 0.01, slider: { min: 0.1, max: 5, detent: 1, curve: "quadratic" } },
	{ key: "cameraDistance", labelKey: "params.cameraDistance", type: "number", default: 3.5, min: 0.1, max: 50, step: 0.1, slider: { max: 20, curve: "quadratic" } },
	{ key: "cameraFov", labelKey: "params.cameraFov", type: "number", default: 45, min: 5, max: 150, step: 1, slider: { min: 15, max: 120, detent: 45 } },
	// The camera goes around the point it looks at (orbit), above it (elevation) and turns about its view (roll).
	{ key: "cameraOrbit", labelKey: "params.cameraOrbit", type: "number", default: 0, min: -3600, max: 3600, step: 1, slider: { min: -180, max: 180, detent: 0 } },
	{ key: "cameraElevation", labelKey: "params.cameraElevation", type: "number", default: 0, min: -89, max: 89, step: 1, slider: { detent: 0 } },
	{ key: "cameraRoll", labelKey: "params.cameraRoll", type: "number", default: 0, min: -3600, max: 3600, step: 1, slider: { min: -180, max: 180, detent: 0 } },
	{ key: "cameraTargetX", labelKey: "params.cameraTargetX", type: "number", default: 0, min: -1000, max: 1000, step: 0.01, slider: { min: -10, max: 10, detent: 0 } },
	{ key: "cameraTargetY", labelKey: "params.cameraTargetY", type: "number", default: 0, min: -1000, max: 1000, step: 0.01, slider: { min: -10, max: 10, detent: 0 } },
	{ key: "cameraTargetZ", labelKey: "params.cameraTargetZ", type: "number", default: 0, min: -1000, max: 1000, step: 0.01, slider: { min: -10, max: 10, detent: 0 } },
	{ key: "lightIntensity", labelKey: "params.lightIntensity", type: "number", default: 2, min: 0, max: 10, step: 0.1, slider: { detent: 2 }, dependencies: [{ param: "modelShading", equals: "file" }] },
	{ key: "lightColor", labelKey: "params.lightColor", type: "color", default: "#ffffff" },
	{ key: "lightX", labelKey: "params.lightX", type: "number", default: 3, min: -20, max: 20, step: 0.1, slider: { min: -10, max: 10, detent: 0 } },
	{ key: "lightY", labelKey: "params.lightY", type: "number", default: 4, min: -20, max: 20, step: 0.1, slider: { min: -10, max: 10, detent: 0 } },
	{ key: "lightZ", labelKey: "params.lightZ", type: "number", default: 5, min: -20, max: 20, step: 0.1, slider: { min: -10, max: 10, detent: 0 } },
	// The light that reaches every side. Flat light has its own strength for it (flatAmbient), toon light its shade color.
	{ key: "ambientIntensity", labelKey: "params.ambientIntensity", type: "number", default: 0.5, min: 0, max: 10, step: 0.05, slider: { max: 3, detent: 0.5 }, dependencies: [{ param: "modelShading", equals: "file" }] },
	{ key: "ambientColor", labelKey: "params.ambientColor", type: "color", default: "#ffffff", dependencies: [{ param: "modelShading", notEquals: "toon" }] },
	// The light's shadow on a ground under the model (and on the model itself), and what is drawn behind it.
	{
		key: "modelShadow",
		labelKey: "params.modelShadow",
		type: "select",
		default: "off",
		keyframable: false,
		options: [
			{ value: "off", labelKey: "params.modelShadowOff" },
			{ value: "ground", labelKey: "params.modelShadowGround" },
			{ value: "all", labelKey: "params.modelShadowAll" },
		],
	},
	{ key: "modelShadowOpacity", labelKey: "params.modelShadowOpacity", type: "number", default: 0.45, min: 0, max: 1, step: 0.01, slider: {}, dependencies: [{ param: "modelShadow", notEquals: "off" }] },
	{ key: "modelShadowSoftness", labelKey: "params.modelShadowSoftness", type: "number", default: 2, min: 0, max: 20, step: 0.1, slider: { max: 10 }, dependencies: [{ param: "modelShadow", notEquals: "off" }] },
	{ key: "modelShadowColor", labelKey: "params.modelShadowColor", type: "color", default: "#000000", dependencies: [{ param: "modelShadow", notEquals: "off" }] },
	{ key: "modelGround", labelKey: "params.modelGround", type: "number", default: 0, min: -1000, max: 1000, step: 0.01, slider: { min: -2, max: 2, detent: 0 }, dependencies: [{ param: "modelShadow", notEquals: "off" }] },
	{
		key: "modelBackground",
		labelKey: "params.modelBackground",
		type: "select",
		default: "none",
		keyframable: false,
		options: [
			{ value: "none", labelKey: "params.modelBackgroundNone" },
			{ value: "color", labelKey: "params.modelBackgroundColorMode" },
			{ value: "gradient", labelKey: "params.modelBackgroundGradient" },
			{ value: "sky", labelKey: "params.modelBackgroundSky" },
		],
	},
	{ key: "modelBackgroundColor", labelKey: "params.modelBackgroundColor", type: "color", default: "#8ec5ff", dependencies: [{ param: "modelBackground", notEquals: "none" }, { param: "modelBackground", notEquals: "sky" }] },
	{ key: "modelBackgroundBottom", labelKey: "params.modelBackgroundBottom", type: "color", default: "#f2f6fb", dependencies: [{ param: "modelBackground", equals: "gradient" }] },
	{ key: "skyClouds", labelKey: "params.skyClouds", type: "number", default: 0.3, min: 0, max: 1, step: 0.01, slider: {}, dependencies: [{ param: "modelBackground", equals: "sky" }] },
	{ key: "skyHaze", labelKey: "params.skyHaze", type: "number", default: 0, min: 0, max: 1, step: 0.01, slider: {}, dependencies: [{ param: "modelBackground", equals: "sky" }] },
];

/**
 * The settings of text in 3D: its own, and those of a 3D model that fit it. A text clip stores them only
 * once set, so plain text and captions do not carry them.
 */
export const text3dParams: readonly ElementParamDefinition[] = [
	...TEXT_3D_OWN_PARAMS,
	...model3dParams.filter(({ key }) => !NOT_FOR_TEXT.has(key)).map((param): ElementParamDefinition => ({
		...param,
		labelKey: TEXT_3D_LABELS[param.key]?.label ?? param.labelKey,
		...(param.type === "number" && { default: TEXT_3D_LIGHT[param.key] ?? param.default }),
		...(param.type === "select" && { options: param.options.map((option) => ({ ...option, labelKey: TEXT_3D_LABELS[param.key]?.options?.[option.value] ?? option.labelKey })) }),
		dependencies: [{ param: TEXT_3D, equals: true }, ...(param.dependencies ?? [])],
	} as ElementParamDefinition)),
];
const TEXT_3D_BY_KEY: ReadonlyMap<string, ElementParamDefinition> = new Map(text3dParams.map((param) => [param.key, param]));

const audioElementParams: ElementParamDefinition[] = [
	{
		key: "volume",
		labelKey: "params.volume",
		type: "number",
		default: DEFAULTS.element.volume,
		min: VOLUME_DB_MIN,
		max: VOLUME_DB_MAX,
		step: 0.01,
		shortLabel: "dB",
		scrubPerPixel: 0.1,
		slider: { detent: 0 },
	},
	{
		key: "fadeIn",
		labelKey: "params.fadeIn",
		type: "number",
		default: 0,
		min: 0,
		max: 30,
		step: 0.01,
		keyframable: false,
		shortLabel: "↗",
		scrubPerPixel: 0.01,
		slider: { halfOfClip: true },
	},
	{
		key: "fadeOut",
		labelKey: "params.fadeOut",
		type: "number",
		default: 0,
		min: 0,
		max: 30,
		step: 0.01,
		keyframable: false,
		shortLabel: "↘",
		scrubPerPixel: 0.01,
		slider: { halfOfClip: true },
	},
	{
		key: "muted",
		labelKey: "params.muted",
		type: "boolean",
		default: false,
		keyframable: false,
	},
	// In semitones, on top of the clip's speed (see retime/audio-pitch).
	{
		key: "pitch",
		labelKey: "params.pitch",
		type: "number",
		default: 0,
		min: -MAX_PITCH_SHIFT,
		max: MAX_PITCH_SHIFT,
		step: 0.1,
		keyframable: false,
		scrubPerPixel: 0.1,
		slider: { detent: 0 },
	},
	// Muffled, echo, radio or robot on the clip's sound, after its volume (see media/audio-effects).
	{
		key: "audioEffect",
		labelKey: "params.audioEffect",
		type: "select",
		default: "none",
		keyframable: false,
		options: [
			{ value: "none", labelKey: "params.audioEffectNone" },
			{ value: "muffled", labelKey: "params.audioEffectMuffled" },
			{ value: "echo", labelKey: "params.audioEffectEcho" },
			{ value: "radio", labelKey: "params.audioEffectRadio" },
			{ value: "robot", labelKey: "params.audioEffectRobot" },
		],
	},
	{
		key: "audioEffectAmount",
		labelKey: "params.audioEffectAmount",
		type: "number",
		default: 50,
		min: 0,
		max: 100,
		step: 1,
		keyframable: false,
		slider: {},
		dependencies: [{ param: "audioEffect", notEquals: "none" }],
	},
];

const textElementParams: ElementParamDefinition[] = [
	{
		key: "content",
		labelKey: "params.content",
		type: "text",
		default: DEFAULT_TEXT_CONTENT,
		keyframable: false,
	},
	{
		key: "fontFamily",
		labelKey: "params.fontFamily",
		type: "font",
		default: "Arial",
		keyframable: false,
	},
	{
		key: "fontSize",
		labelKey: "params.fontSize",
		type: "number",
		default: 15,
		min: 1,
		// Captions of a vertical video are around 4: a whole step would be a quarter of their size.
		step: 0.1,
		scrubPerPixel: 0.2,
		// Typing still goes past the slider's end.
		slider: { max: 150, curve: "quadratic" },
	},
	{
		key: "color",
		labelKey: "common.color",
		type: "color",
		default: "#ffffff",
	},
	{
		key: "textAlign",
		labelKey: "params.textAlign",
		type: "select",
		default: "center",
		keyframable: false,
		options: [
			{ value: "left", labelKey: "params.left" },
			{ value: "center", labelKey: "params.center" },
			{ value: "right", labelKey: "params.right" },
		],
	},
	{
		key: "fontWeight",
		labelKey: "params.fontWeight",
		type: "select",
		default: "normal",
		keyframable: false,
		options: [
			{ value: "normal", labelKey: "params.normal" },
			{ value: "bold", labelKey: "params.bold" },
		],
	},
	{
		key: "fontStyle",
		labelKey: "params.fontStyle",
		type: "select",
		default: "normal",
		keyframable: false,
		options: [
			{ value: "normal", labelKey: "params.normal" },
			{ value: "italic", labelKey: "params.italic" },
		],
	},
	{
		key: "textDecoration",
		labelKey: "params.textDecoration",
		type: "select",
		default: "none",
		keyframable: false,
		options: [
			{ value: "none", labelKey: "params.none" },
			{ value: "underline", labelKey: "params.underline" },
			{ value: "line-through", labelKey: "params.lineThrough" },
		],
	},
	{
		// How the text is shown; the typed text is kept, so it can be switched back.
		key: "textCase",
		labelKey: "params.textCase",
		type: "select",
		default: "none",
		keyframable: false,
		options: [
			{ value: "none", labelKey: "params.textCaseAsTyped" },
			{ value: "upper", labelKey: "params.textCaseUpper" },
			{ value: "lower", labelKey: "params.textCaseLower" },
		],
	},
	{
		key: "letterSpacing",
		labelKey: "params.letterSpacing",
		type: "number",
		default: DEFAULTS.text.letterSpacing,
		min: -100,
		step: 0.01,
		scrubPerPixel: 0.1,
		slider: { min: -20, max: 100, step: 0.1, detent: 0 },
	},
	{
		key: "fontKerning",
		labelKey: "params.fontKerning",
		type: "select",
		default: "normal",
		keyframable: false,
		options: [
			{ value: "normal", labelKey: "params.fontKerningNormal" },
			{ value: "none", labelKey: "params.fontKerningNone" },
		],
	},
	{
		key: "lineHeight",
		labelKey: "params.lineHeight",
		type: "number",
		default: DEFAULTS.text.lineHeight,
		min: 0.1,
		step: 0.01,
		slider: { min: 0.5, max: 3, step: 0.05, detent: DEFAULTS.text.lineHeight },
	},
	{
		// Share of the characters shown, in reading order (the typewriter animation animates it).
		key: "typewriter",
		labelKey: "params.typed",
		type: "number",
		default: 1,
		min: 0,
		max: 1,
		step: 0.01,
		slider: {},
	},
	{
		// A cursor after the last letter typed, while the text is typed or deleted (the param above or the
		// typewriter animation preset).
		key: "typewriterCaret",
		labelKey: "params.typewriterCaret",
		type: "boolean",
		default: false,
		keyframable: false,
	},
	{
		key: "background.enabled",
		labelKey: "params.backgroundEnabled",
		type: "boolean",
		default: DEFAULTS.text.background.enabled,
		keyframable: false,
	},
	{
		key: "background.shape",
		labelKey: "params.backgroundShape",
		type: "select",
		default: DEFAULTS.text.background.shape,
		keyframable: false,
		options: [
			{ value: "block", labelKey: "params.backgroundShapeBlock" },
			{ value: "line", labelKey: "params.backgroundShapeLine" },
			{ value: "word", labelKey: "params.backgroundShapeWord" },
		],
		dependencies: [{ param: "background.enabled", equals: true }],
	},
	{
		key: "background.color",
		labelKey: "params.backgroundColor",
		type: "color",
		default: DEFAULTS.text.background.color,
		dependencies: [{ param: "background.enabled", equals: true }],
	},
	{
		key: "background.cornerRadius",
		labelKey: "params.backgroundRadius",
		type: "number",
		default: DEFAULTS.text.background.cornerRadius,
		min: CORNER_RADIUS_MIN,
		max: CORNER_RADIUS_MAX,
		step: 1,
		slider: {},
		dependencies: [{ param: "background.enabled", equals: true }],
	},
	{
		key: "background.paddingX",
		labelKey: "params.backgroundPaddingX",
		type: "number",
		default: DEFAULTS.text.background.paddingX,
		min: 0,
		step: 1,
		slider: { max: 200, curve: "quadratic" },
		dependencies: [{ param: "background.enabled", equals: true }],
	},
	{
		key: "background.paddingY",
		labelKey: "params.backgroundPaddingY",
		type: "number",
		default: DEFAULTS.text.background.paddingY,
		min: 0,
		step: 1,
		slider: { max: 200, curve: "quadratic" },
		dependencies: [{ param: "background.enabled", equals: true }],
	},
	{
		key: "background.borderColor",
		labelKey: "params.backgroundBorderColor",
		type: "color",
		default: DEFAULTS.text.background.borderColor,
		dependencies: [{ param: "background.enabled", equals: true }],
	},
	{
		key: "background.borderWidth",
		labelKey: "params.backgroundBorderWidth",
		type: "number",
		default: DEFAULTS.text.background.borderWidth,
		min: 0,
		max: 400,
		step: 1,
		slider: { max: 40, curve: "quadratic" },
		dependencies: [{ param: "background.enabled", equals: true }],
	},
	{
		key: "background.offsetX",
		labelKey: "params.backgroundOffsetX",
		type: "number",
		default: DEFAULTS.text.background.offsetX,
		min: -100_000,
		step: 1,
		slider: { min: -200, max: 200, detent: 0 },
		dependencies: [{ param: "background.enabled", equals: true }],
	},
	{
		key: "background.offsetY",
		labelKey: "params.backgroundOffsetY",
		type: "number",
		default: DEFAULTS.text.background.offsetY,
		min: -100_000,
		step: 1,
		slider: { min: -200, max: 200, detent: 0 },
		dependencies: [{ param: "background.enabled", equals: true }],
	},
];

export const elementParamRegistry = new DefinitionRegistry<
	ElementType,
	readonly ElementParamDefinition[]
>("element params");

elementParamRegistry.register({
	key: "video",
	definition: [...visualElementParams, ...audioElementParams],
});
elementParamRegistry.register({ key: "image", definition: [...visualElementParams, ...model3dParams] });
elementParamRegistry.register({
	key: "text",
	definition: [...textElementParams, ...textFitParams, ...textStyleParams, ...visualElementParams],
});
elementParamRegistry.register({
	key: "sticker",
	definition: visualElementParams,
});
elementParamRegistry.register({
	key: "graphic",
	definition: visualElementParams,
});
elementParamRegistry.register({ key: "audio", definition: audioElementParams });
elementParamRegistry.register({ key: "effect", definition: [] });
// Compound volume and its keyframes reach the nested audio mix (timeline/compound.ts); fades and audio
// effects would not yet.
elementParamRegistry.register({
	key: "compound",
	definition: [
		...visualElementParams,
		...audioElementParams.filter((param) => !["fadeIn", "fadeOut", "pitch", "audioEffect", "audioEffectAmount"].includes(param.key)),
	],
});

export function getElementParams({
	element,
}: {
	element: TimelineElement;
}): readonly ElementParamDefinition[] {
	return elementParamRegistry.has(element.type)
		? elementParamRegistry.get(element.type)
		: [];
}

export function getBuiltInElementParams({
	type,
}: {
	type: ElementType;
}): readonly ElementParamDefinition[] {
	return elementParamRegistry.has(type) ? elementParamRegistry.get(type) : [];
}

const VISUAL_TYPES: ReadonlySet<ElementType> = new Set<ElementType>(["video", "image", "text", "sticker", "graphic", "compound"]);

/** A setting of the sound effects a clip, or a whole track (media/track-sound), stores only once it is set. */
const soundEffectParam = (key: string) =>
	eqParamDefinition(key) ?? compParamDefinition(key) ?? satParamDefinition(key) ?? revParamDefinition(key) ?? dynamicsParamDefinition(key) ?? audioChainParamDefinition(key);

/** Any setting of the sound effects of a whole track; null for another param, such as the volume. */
export function trackSoundParam(key: string): ParamDefinition | null {
	return soundEffectParam(key) ?? (key === "audioEffect" || key === "audioEffectAmount" ? getBuiltInElementParams({ type: "audio" }).find((param) => param.key === key) ?? null : null);
}

export function getElementParam({
	element,
	key,
}: {
	element: TimelineElement;
	key: string;
}): ElementParamDefinition | null {
	const found = getElementParams({ element }).find((param) => param.key === key);
	if (found) return found;
	// The equalizer, compressor and effect chain of a clip with sound (media/audio-eq,
	// media/audio-compressor, media/audio-chain): stored only once set, shown by the Audio effects tab.
	if (element.type === "audio" || element.type === "video") {
		const sound = soundEffectParam(key);
		if (sound) return sound;
	}
	// A clip's place in a 3D scene (space3d/place): stored only once set.
	if (VISUAL_TYPES.has(element.type)) {
		const place = place3dParamDefinition(key);
		if (place) return place;
	}
	if (element.type === "image") {
		const box = boxParamDefinition(key);
		if (box) return box;
	}
	if (element.type === "text" && !element.caption) {
		const solid = TEXT_3D_BY_KEY.get(key);
		if (solid) return solid;
	}
	// A part of a 3D model (shown by an image clip) or a hand that holds one: `part.<node>.<channel>`, `hold.<hand>.<channel>`.
	if (element.type === "image") return modelPartParam(key);
	// A letter or word of text in 3D.
	const part = element.type === "text" && !element.caption ? parsePartKey(key) : null;
	return part ? partParamDefinition(part.name, part.channel) : null;
}

export function readElementParamValue({
	element,
	param,
}: {
	element: TimelineElement;
	param: ElementParamDefinition;
}): ParamValue | null {
	if (param.read) {
		return param.read({ element });
	}
	if ("params" in element) {
		return element.params[param.key] ?? param.default;
	}
	return null;
}

export function writeElementParamValue({
	element,
	param,
	value,
}: {
	element: TimelineElement;
	param: ElementParamDefinition;
	value: ParamValue;
}): TimelineElement {
	if (param.write) {
		return param.write({ element, value });
	}
	if ("params" in element) {
		return {
			...element,
			params: {
				...element.params,
				[param.key]: value,
			},
		};
	}
	return element;
}

export function buildElementParamValues({
	element,
}: {
	element: TimelineElement;
}): ParamValues {
	const values: ParamValues = {};
	for (const param of getElementParams({ element })) {
		const value = readElementParamValue({ element, param });
		if (value !== null) {
			values[param.key] = value;
		}
	}
	return values;
}

