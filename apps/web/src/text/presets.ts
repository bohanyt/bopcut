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
	// so one it leaves at the clip's own value keeps its keyframes (a keyframed colour survives a font change).
	const defaults = element.animations ? textParamDefaults() : {};
	const changes = (key: string) => key in style && style[key] !== (key in element.params ? element.params[key] : defaults[key]);
	const animations =
		element.animations &&
		Object.fromEntries(
			Object.entries(element.animations).filter(([key]) => !changes(key)),
		);
	return { ...element, params: { ...element.params, ...style }, animations };
}

export async function loadTextPresets(): Promise<TextStylePreset[]> {
	const response = await fetch("/api/agent/presets", { cache: "no-store" });
	if (!response.ok) throw new Error("Could not load text presets");
	const values: unknown = await response.json();
	if (!Array.isArray(values)) throw new Error("Invalid preset list");
	return values.map(validateTextPreset);
}

const savedListeners = new Set<() => void>();

/** Calls `listener` after a preset is saved from this page (the Text tab's cards read them again). */
export function onTextPresetSaved(listener: () => void): () => void {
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
