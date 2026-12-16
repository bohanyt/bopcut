// Ready-made looks for text in 3D, and how a flat text becomes one. Plain settings: nothing here loads 3D code.
import { formatLinearRgba, parseColorToLinearRgba, type ParamValues } from "@/params";
import { text3dParams } from "@/params/registry";
import { applyTextPreset, type TextStylePreset } from "@/text/presets";
import type { CreateTextElement } from "@/timeline";
import { TEXT_3D } from "./params";

export type Text3dLookId = "clean" | "gold" | "chrome" | "toon";

/** What every look sets, so one look leaves nothing behind of another. */
const PLAIN: ParamValues = {
	"text3d.edge": 2, "text3d.edgeShape": "round", "text3d.shine": 30, "text3d.metal": 0, modelShading: "file",
	toonSteps: 3, toonSoftness: 0.1, toonHighlight: 0, toonShade: "#7d82c4", toonOutline: 3, toonOutlineColor: "#1f1a2e",
};
/** `color`: the front the look is known by. Without one, the text keeps its own color, and its sides a shade of it. */
export const TEXT_3D_LOOKS: readonly { id: Text3dLookId; color?: string; style: ParamValues }[] = [
	{ id: "clean", style: { "text3d.depth": 30 } },
	{ id: "gold", color: "#ffc53d", style: { "text3d.depth": 35, "text3d.edge": 4, "text3d.sideColor": "#b8741a", "text3d.shine": 80, "text3d.metal": 100 } },
	{ id: "chrome", color: "#e8edf5", style: { "text3d.depth": 35, "text3d.edge": 4, "text3d.sideColor": "#8d96a6", "text3d.shine": 90, "text3d.metal": 100 } },
	{ id: "toon", style: { "text3d.depth": 40, "text3d.edge": 1, modelShading: "toon", toonSteps: 2, toonSoftness: 0.02, toonShade: "#a3a0b5", toonOutline: 6 } },
];
/** Turned a little, so the thickness is seen at once, and toward the light, so the front keeps its color. */
export const START_TURN: ParamValues = { rotationX: 6, rotationY: 26 };

const SIDE_OF_WHITE = "#8f96a8";
/** A color for the sides that goes with the front: the same one in the shade, or a little lighter than a dark front. */
export function sideColorFor(front: unknown): string {
	const color = typeof front === "string" ? parseColorToLinearRgba({ color: front }) : null;
	if (!color) return SIDE_OF_WHITE;
	const { r, g, b } = color;
	const [low, high] = [Math.min(r, g, b), Math.max(r, g, b)];
	if (low > 0.6) return SIDE_OF_WHITE;
	const mixed = high < 0.05 ? { r: r * 0.8 + 0.1, g: g * 0.8 + 0.1, b: b * 0.8 + 0.1 } : { r: r * 0.3, g: g * 0.3, b: b * 0.3 };
	return formatLinearRgba({ color: { ...mixed, a: 1 } });
}

const lookOf = (id: Text3dLookId) => TEXT_3D_LOOKS.find((look) => look.id === id)!;

/** Whether a look painted the front, so it is not the person's own color. */
export const isLookColor = (color: unknown): boolean => TEXT_3D_LOOKS.some((look) => look.color !== undefined && look.color === color);

/** The settings of a look for a text that has `color`. A look without a color of its own takes `before`, the text's color before another look painted it. */
export function lookStyle(id: Text3dLookId, color: unknown, before: unknown = "#ffffff"): ParamValues {
	const look = lookOf(id);
	const own = isLookColor(color) ? before : color;
	const front = look.color ?? (typeof own === "string" ? own : "#ffffff");
	return { ...PLAIN, color: front, "text3d.sideColor": sideColorFor(front), ...look.style };
}

/** The text in a look: what it changes takes the place of keyframes, and the turn, light and camera stay. */
export const withLook = <T extends CreateTextElement>(element: T, id: Text3dLookId, before?: unknown): T =>
	applyTextPreset(element, { name: id, style: lookStyle(id, element.params.color, before) });

/** The look a text has, as long as nothing of it was changed since. */
export function currentLook(params: ParamValues): Text3dLookId | null {
	const defaults = new Map(text3dParams.map(({ key, default: value }) => [key, value]));
	return TEXT_3D_LOOKS.find(({ id, color }) =>
		(color === undefined) !== isLookColor(params.color) &&
		Object.entries(lookStyle(id, params.color)).every(([key, value]) => (params[key] ?? defaults.get(key)) === value))?.id ?? null;
}

const SETTINGS: ReadonlySet<string> = new Set(text3dParams.map(({ key }) => key).filter((key) => key !== TEXT_3D));

/** The text in 3D: as it was the last time, or the first time in the Clean look and turned a little. */
export function turnedOn<T extends CreateTextElement>(element: T): T {
	const on = { ...element, params: { ...element.params, [TEXT_3D]: true } };
	const set = [...Object.keys(element.params), ...Object.keys(element.animations ?? {})].some((key) => SETTINGS.has(key));
	if (set) return on;
	const { color = "#ffffff" } = element.params;
	return { ...on, params: { ...on.params, ...lookStyle("clean", color), color, "text3d.sideColor": sideColorFor(color), ...START_TURN } };
}

/** New text in 3D: in `style` (the default text style) when there is one, else bold, which gives its letters a body. */
export const new3dText = <T extends CreateTextElement>(element: T, style: TextStylePreset | null): T =>
	turnedOn(style ? applyTextPreset(element, style) : { ...element, params: { ...element.params, fontWeight: "bold" } });
