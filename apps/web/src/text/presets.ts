import type { FontUse } from "@/fonts/types";
import type { ParamValues } from "@/params";
import type { CreateTextElement, TextElement } from "@/timeline";
import { DEFAULTS } from "@/timeline/defaults";
import { is3dText, TEXT_3D } from "@/text3d/params";
import { TEXT_STYLE_KEYS } from "./style";
import { resolveAnimationPathValueAtTime } from "@/animation";
import { getBuiltInElementParams, text3dParams } from "@/params/registry";
import { clampToNumberRange, type NumberParamDefinition, parseColorToLinearRgba } from "@/params";
import { ANIMATION_IN_TYPES, ANIMATION_OUT_TYPES, type AnimationInType, type AnimationOutType, DEFAULT_IN_SECONDS, DEFAULT_OUT_SECONDS, MAX_PRESET_SECONDS, MIN_PRESET_SECONDS, PRESET_PARAM, readAnimationPresets } from "@/animation/presets";

/** An in or out animation preset by name, and its length in seconds. */
export type PresetAnimationSide = { type: string; duration: number };
export type PresetAnimation = { in?: PresetAnimationSide; out?: PresetAnimationSide };

export interface TextStylePreset {
	name: string;
	style: ParamValues;
	/**
	 * The in and out animation the preset also puts on the text (#1455), saved from a text that had one. A
	 * side it does not have stays as the text has it, so a preset saved before this keeps working as it did.
	 */
	animation?: PresetAnimation;
}

/**
 * A preset's animation checked (throws a message for a bad one), or undefined when it has none. Each side is
 * written as for `animate`: a preset name, or `{ type, duration? }`; a missing length is that preset's own
 * (stored, so the file says what it does). A side that is null or left out is none.
 */
function checkPresetAnimation(value: unknown): PresetAnimation | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid preset animation");
	const sides: PresetAnimation = {};
	for (const side of ["in", "out"] as const) {
		const spec: unknown = side in value ? (value as Record<string, unknown>)[side] : undefined;
		if (spec === undefined || spec === null) continue;
		const types: readonly string[] = side === "in" ? ANIMATION_IN_TYPES : ANIMATION_OUT_TYPES;
		const type = typeof spec === "string" ? spec : typeof spec === "object" && "type" in spec ? spec.type : undefined;
		const given = typeof spec === "object" && "duration" in spec ? spec.duration : undefined;
		if (typeof type !== "string" || !types.includes(type)) throw new Error(`Preset ${side} animation must be one of ${types.join(", ")}`);
		const duration = given ?? (side === "in" ? DEFAULT_IN_SECONDS[type as AnimationInType] : DEFAULT_OUT_SECONDS[type as AnimationOutType]);
		if (typeof duration !== "number" || !Number.isFinite(duration) || duration < MIN_PRESET_SECONDS || duration > MAX_PRESET_SECONDS)
			throw new Error(`Preset ${side} animation duration must be ${MIN_PRESET_SECONDS} to ${MAX_PRESET_SECONDS} seconds`);
		sides[side] = { type, duration };
	}
	return sides.in || sides.out ? sides : undefined;
}

/** The params that put a preset's animation on a clip: each side it has, the other side left alone. */
function presetAnimationParams(animation: PresetAnimation | undefined): ParamValues {
	const params: ParamValues = {};
	if (animation?.in) Object.assign(params, { [PRESET_PARAM.in]: animation.in.type, [PRESET_PARAM.inDuration]: animation.in.duration });
	if (animation?.out) Object.assign(params, { [PRESET_PARAM.out]: animation.out.type, [PRESET_PARAM.outDuration]: animation.out.duration });
	return params;
}

/**
 * The font faces a preset's text is drawn in. Its weight is a text weight ("bold" or "normal"; none keeps
 * the new text's regular weight); a number, which only a style card's CSS takes as it is, asks for both.
 */
export function presetFonts(style: ParamValues): FontUse[] {
	const family = style.fontFamily;
	if (typeof family !== "string" || !family) return [];
	const italic = style.fontStyle === "italic";
	const weights = style.fontWeight === "bold" ? [true] : typeof style.fontWeight === "number" ? [false, true] : [false];
	return weights.map((bold) => ({ family, bold, italic }));
}

/** Every setting a text style can carry: its typography, and of text in 3D its shape, turn, light and camera. */
const styleParams = () => [...getBuiltInElementParams({ type: "text" }), ...text3dParams];
const IN_3D: ReadonlySet<string> = new Set(text3dParams.map(({ key }) => key));
/** Only typography and appearance belong to a style, never text, timing, or placement; the 3D look only of text in 3D (`solid`). */
const isStyleKey = (key: string, solid: boolean): boolean => TEXT_STYLE_KEYS.includes(key) || (solid && IN_3D.has(key));

/** Whether a style is one of text in 3D. */
export const is3dPreset = ({ style }: Pick<TextStylePreset, "style">): boolean => style[TEXT_3D] === true;
/** A style as a caption takes it: captions are never in 3D, so they do not store its settings. */
export const flatStyle = (style: ParamValues): ParamValues => Object.fromEntries(Object.entries(style).filter(([key]) => !IN_3D.has(key)));

/** A number within a setting's range, as it was written: not moved to the steps of its field. */
const inRange = (value: number, { min, max, minMagnitude }: NumberParamDefinition): number => clampToNumberRange({ value, min, max, minMagnitude });

export function validateTextPreset(value: unknown): TextStylePreset {
	if (
		!value ||
		typeof value !== "object" ||
		!("name" in value) ||
		!("style" in value)
	)
		throw new Error("Preset needs name and style");
	const { name, style } = value;
	if (
		typeof name !== "string" ||
		!name.trim() ||
		name.length > 80 ||
		/[\\/\x00-\x1f]/u.test(name)
	)
		throw new Error("Invalid preset name");
	if (!style || typeof style !== "object" || Array.isArray(style))
		throw new Error("Invalid preset style");
	const entries = Object.entries(style);
	const checked: Record<string, unknown> = {};
	for (const [key, entry] of entries) {
		if (
			!isStyleKey(key, true) ||
			!["number", "string", "boolean"].includes(typeof entry) ||
			(typeof entry === "number" && !Number.isFinite(entry))
		)
			throw new Error(`Invalid style parameter: ${key}`);
		const definition = styleParams().find((param) => param.key === key);
		if (
			!definition ||
			typeof entry !== typeof definition.default ||
			(definition.type === "select" &&
				!definition.options.some((option) => option.value === entry)) ||
			(definition.type === "color" &&
				!parseColorToLinearRgba({ color: String(entry) }))
		)
			throw new Error(`Invalid style value: ${key}`);
		// Numbers keep to the same range as the properties panel (a 10em outline becomes 2em).
		checked[key] = definition.type === "number" && typeof entry === "number" ? inRange(entry, definition) : entry;
	}
	const animation = checkPresetAnimation("animation" in value ? value.animation : undefined);
	return { name: name.trim(), style: checked as ParamValues, ...(animation ? { animation } : {}) };
}

/** Whether two values of a property are the same to the eye: colours in any spelling, numbers within its range. */
function sameParamValue(param: ReturnType<typeof getBuiltInElementParams>[number], preset: unknown, own: unknown): boolean {
	if (param.type === "color") {
		const [a, b] = [preset, own].map((color) => parseColorToLinearRgba({ color: String(color) }));
		return !!a && !!b && (["r", "g", "b", "a"] as const).every((channel) => Math.abs(a[channel] - b[channel]) < 1e-4);
	}
	// The preset's numbers were brought into the property's range when it was read: the clip's are compared the same way.
	if (param.type === "number") return typeof preset === "number" && typeof own === "number" && Math.abs(preset - inRange(own, param)) < 1e-6;
	return preset === own;
}

const textParamDefaults = (solid: boolean): ParamValues =>
	Object.fromEntries((solid ? styleParams() : getBuiltInElementParams({ type: "text" })).map((param) => [param.key, param.default]));

export function createTextPreset(
	name: string,
	element: TextElement,
	localTime = 0,
): TextStylePreset {
	const solid = is3dText(element);
	const defaults = textParamDefaults(solid);
	const style = Object.fromEntries(
		Object.entries({ ...defaults, ...element.params }).filter(([key]) => isStyleKey(key, solid)).map(
			([key, value]) => [
				key,
				resolveAnimationPathValueAtTime({
					animations: element.animations,
					propertyPath: key,
					localTime,
					fallbackValue: value,
				}),
			],
		),
	);
	// The renderer uses the em width when the pixel width is 0 and not animated. A preset has no keyframes,
	// so a pixel width captured at an animated 0 would bring the em stroke back: zero the em width too.
	for (const layer of ["outer", "inner"]) {
		const px = `stroke.${layer}.widthPx`;
		if (element.animations?.[px] && style[px] === 0) style[`stroke.${layer}.width`] = 0;
	}
	// The text's in and out animation goes with its look (a length out of range is brought into it).
	const fit = (side: { type: string; duration: number } | null) =>
		side ? { type: side.type, duration: Math.min(MAX_PRESET_SECONDS, Math.max(MIN_PRESET_SECONDS, side.duration)) } : undefined;
	const { in: inSide, out } = readAnimationPresets(element);
	const animation = inSide || out ? { ...(inSide ? { in: fit(inSide) } : {}), ...(out ? { out: fit(out) } : {}) } : undefined;
	return validateTextPreset({ name, style, ...(animation ? { animation } : {}) });
}

export function applyTextPreset<T extends CreateTextElement>(
	element: T,
	preset: TextStylePreset,
): T {
	const { style: whole, animation } = validateTextPreset(preset);
	const style = element.caption ? flatStyle(whole) : whole;
	// A saved base style replaces animation for the properties it changes. A preset carries every style key,
	// so one it leaves at the clip's own base value keeps its keyframes (a keyframed colour survives a font
	// change); the animation then still plays over that base, as it did before the chip.
	const params = element.animations ? styleParams() : [];
	const changes = (key: string) => {
		if (!(key in style)) return false;
		const param = params.find((candidate) => candidate.key === key);
		if (!param) return true;
		return !sameParamValue(param, style[key], key in element.params ? element.params[key] : param.default);
	};
	const animations =
		element.animations &&
		Object.fromEntries(
			Object.entries(element.animations).filter(([key]) => !changes(key)),
		);
	return { ...element, params: { ...element.params, ...style, ...presetAnimationParams(animation) }, animations };
}

/** What fits a text to its frame and place: a style that does not name it leaves it as the text has it. */
const FITTED: ReadonlySet<string> = new Set(["fontSize", "textAlign", "caption.maxWidth", "caption.noOrphan"]);

/**
 * The text in `preset` instead of the style it has: what a preset does not name (the starter ones name only
 * their own settings) becomes as a new text has it, so no box or outline of the style before stays behind.
 * Something the person animated keeps its keyframes and its value, unless the preset names it.
 */
export function replaceTextPreset<T extends CreateTextElement>(element: T, preset: TextStylePreset): T {
	const fresh: ParamValues = { ...textParamDefaults(false), ...DEFAULTS.text.element.params };
	const left = TEXT_STYLE_KEYS.filter((key) => key in element.params && !element.animations?.[key] && !(key in preset.style) && !FITTED.has(key) && fresh[key] !== undefined);
	return applyTextPreset(element, { ...preset, style: { ...Object.fromEntries(left.map((key) => [key, fresh[key]])), ...preset.style } });
}

/** A preset as the list gives it: a pack's preset also names its pack (it cannot be deleted). */
export type ListedTextPreset = TextStylePreset & { pack?: string };

export async function loadTextPresets(): Promise<ListedTextPreset[]> {
	const response = await fetch("/api/agent/presets", { cache: "no-store" });
	if (!response.ok) throw new Error("Could not load text presets");
	const values: unknown = await response.json();
	if (!Array.isArray(values)) throw new Error("Invalid preset list");
	return values.map((value: unknown) => {
		const preset = validateTextPreset(value);
		const pack = value && typeof value === "object" && "pack" in value ? value.pack : undefined;
		return typeof pack === "string" ? { ...preset, pack } : preset;
	});
}

const savedListeners = new Set<() => void>();

/** Calls `listener` after a preset is saved or deleted from this page (the Text tab's cards read them again). */
export function onTextPresetsChanged(listener: () => void): () => void {
	savedListeners.add(listener);
	return () => savedListeners.delete(listener);
}

export async function saveTextPreset(preset: TextStylePreset): Promise<void> {
	const response = await fetch("/api/agent/presets", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(validateTextPreset(preset)),
	});
	if (!response.ok) throw new Error("Could not save text preset");
	for (const listener of savedListeners) listener();
}

/** Deletes the workspace's preset of this name; a save of the same preset brings it back. */
export async function deleteTextPreset(name: string): Promise<void> {
	const response = await fetch(`/api/agent/presets?name=${encodeURIComponent(name)}`, { method: "DELETE" });
	if (!response.ok) throw new Error("Could not delete text preset");
	for (const listener of savedListeners) listener();
}
