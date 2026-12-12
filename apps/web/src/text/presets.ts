import type { FontUse } from "@/fonts/types";
import type { ParamValues } from "@/params";
import type { CreateTextElement, TextElement } from "@/timeline";
import { pickTextStyle, TEXT_STYLE_KEYS } from "./style";
import { resolveAnimationPathValueAtTime } from "@/animation";
import { getBuiltInElementParams } from "@/params/registry";
import { coerceParamValue, parseColorToLinearRgba } from "@/params";

export interface TextStylePreset {
	name: string;
	style: ParamValues;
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
			!TEXT_STYLE_KEYS.includes(key) ||
			!["number", "string", "boolean"].includes(typeof entry) ||
			(typeof entry === "number" && !Number.isFinite(entry))
		)
			throw new Error(`Invalid style parameter: ${key}`);
		const definition = getBuiltInElementParams({ type: "text" }).find(
			(param) => param.key === key,
		);
		if (
			!definition ||
			typeof entry !== typeof definition.default ||
			(definition.type === "select" &&
				!definition.options.some((option) => option.value === entry)) ||
			(definition.type === "color" &&
				!parseColorToLinearRgba({ color: String(entry) }))
		)
			throw new Error(`Invalid style value: ${key}`);
		// Numbers keep to the same range and step as the properties panel (a 10em outline becomes 2em).
		checked[key] = definition.type === "number" ? coerceParamValue({ param: definition, value: entry }) ?? definition.default : entry;
	}
	return { name: name.trim(), style: checked as ParamValues };
}

/** Whether two values of a property are the same to the eye: colours in any spelling, numbers on its step. */
function sameParamValue(param: ReturnType<typeof getBuiltInElementParams>[number], preset: unknown, own: unknown): boolean {
	if (param.type === "color") {
		const [a, b] = [preset, own].map((color) => parseColorToLinearRgba({ color: String(color) }));
		return !!a && !!b && (["r", "g", "b", "a"] as const).every((channel) => Math.abs(a[channel] - b[channel]) < 1e-4);
	}
	// The preset's numbers were snapped to the property's step when it was saved: the clip's are compared the same way.
	if (param.type === "number") return preset === coerceParamValue({ param, value: own });
	return preset === own;
}

const textParamDefaults = (): ParamValues =>
	Object.fromEntries(getBuiltInElementParams({ type: "text" }).map((param) => [param.key, param.default]));

export function createTextPreset(
	name: string,
	element: TextElement,
	localTime = 0,
): TextStylePreset {
	const defaults = textParamDefaults();
	const style = Object.fromEntries(
		Object.entries(pickTextStyle({ ...defaults, ...element.params })).map(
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
	// The renderer uses the em width when the pixel width is 0 and not animated. A preset has no animation,
	// so a pixel width captured at an animated 0 would bring the em stroke back: zero the em width too.
	for (const layer of ["outer", "inner"]) {
		const px = `stroke.${layer}.widthPx`;
		if (element.animations?.[px] && style[px] === 0) style[`stroke.${layer}.width`] = 0;
	}
	return validateTextPreset({ name, style });
}

export function applyTextPreset<T extends CreateTextElement>(
	element: T,
	preset: TextStylePreset,
): T {
	const { style } = validateTextPreset(preset);
	// A saved base style replaces animation for the properties it changes. A preset carries every style key,
	// so one it leaves at the clip's own base value keeps its keyframes (a keyframed colour survives a font
	// change); the animation then still plays over that base, as it did before the chip.
	const params = element.animations ? getBuiltInElementParams({ type: "text" }) : [];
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
	return { ...element, params: { ...element.params, ...style }, animations };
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
