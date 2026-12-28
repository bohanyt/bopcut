// What an agent wrote for a clip that the clip does not read (#1940). A field of an added element that is no
// field fails its op, as it does for `set`: the clip would not be the one asked for. A param the clip does not
// have, or a value of another kind, is only told (`warnings` in the op's result), as params copied from an
// older project can hold some.
import { coerceParamValue, parseColorToLinearRgba, type ParamDefinition, type ParamValues } from "@/params";
import { getElementParam, getElementParams } from "@/params/registry";
import { PRESET_PARAM } from "@/animation/presets";
import { getGraphicDefinition } from "@/graphics";
import type { TimelineElement } from "@/timeline";
import type { AgentElement } from "./elements";

/** Every field of an added element (the type keeps this list complete). */
const ELEMENT_FIELDS: Record<keyof AgentElement, true> = {
	agent_id: true, name: true, start: true, duration: true, trimStart: true, when: true, sourceAudio: true, asset: true, mediaId: true, cut: true, startAtWord: true, endAfterWord: true,
	model3d: true, effect: true, effectParams: true, graphic: true, icon: true, text: true, group: true, params: true, size: true, caption: true, keyframes: true, rules: true, motions: true,
	animate: true, speed: true, maintainPitch: true, muteRamp: true, masks: true, effects: true, compound: true, captionOf: true, attachTo: true, place: true,
};
/** Whether an added element reads this field. */
export const isElementField = (key: string): boolean => Object.hasOwn(ELEMENT_FIELDS, key);
const PLACE = 'its place goes in params, in pixels from the middle of the frame: "transform.positionX" and "transform.positionY"; or in place: {on: a clip, point: {x, y}, width}, in fractions, or {fill: true} to cover the frame';
/** What to write instead, for names that are easily expected. */
const INSTEAD: Record<string, string> = {
	position: PLACE, pos: PLACE, x: PLACE, y: PLACE,
	scale: 'a size in pixels goes in size: [width, height], a zoom in params: "transform.scaleX" and "transform.scaleY"',
	rotation: 'params: "transform.rotate", in degrees', rotate: 'params: "transform.rotate", in degrees',
	width: "size: [width, height] in pixels", height: "size: [width, height] in pixels",
	id: "the name you find it by is agent_id", agentId: "the name you find it by is agent_id",
	end: "send duration: end = start + duration", trimEnd: "trimEnd follows from trimStart and duration",
	content: "a text's words go in text", media: "a file of the project goes in mediaId, another one in asset: {path, type, name}",
	path: "a file goes in asset: {path, type, name}", definitionId: "graphic: {definitionId, params}", shape: "graphic: {definitionId, params}",
	animations: "animate for a preset, keyframes for your own", animation: "animate for a preset, keyframes for your own",
	held: 'a camera held by hand goes on the clip of an add, a replace or a set; here write its settings in params: {"held.like": "walk", "held.strength": 0.8}',
	mask: "masks: [...]", retime: "speed", muted: "sourceAudio is off unless it is true", track: "track goes beside element",
};

/**
 * A field the element does not read fails the op. `nested`: an element in a compound's `elements` names its track
 * itself. `type` may stand there, as in a timeline that was read: what the clip holds says what it is.
 */
export function checkAddedFields(e: AgentElement, nested = false): void {
	const label = e.agent_id ?? e.name;
	const unknown = Object.keys(e).filter((key) => !Object.hasOwn(ELEMENT_FIELDS, key) && key !== "type" && !(nested && key === "track"));
	if (unknown.length) {
		const hints = unknown.flatMap((key) => Object.hasOwn(INSTEAD, key) ? [`${key}: ${INSTEAD[key]}`] : isParam(key) ? [`${key} goes in params: {"${key}": …}`] : []);
		throw new Error(`unknown field${unknown.length > 1 ? "s" : ""} ${unknown.join(", ")}${hints.length ? ` (${hints.join("; ")})` : `; an element takes ${Object.keys(ELEMENT_FIELDS).join(", ")}`} (${label})`);
	}
	if (e.effect && Object.keys(e.params ?? {}).length) throw new Error(`an adjustment layer takes its settings in effectParams, not params (${label})`);
}
/** Whether clips of some kind have a param of this name. */
const isParam = (key: string) => (["video", "image", "text"] as const).some((type) => getElementParam({ element: { type, params: {} } as unknown as TimelineElement, key }));

/** How many letters to change, add or leave out to make one name the other. */
function lettersApart(a: string, b: string): number {
	let row = Array.from({ length: b.length + 1 }, (_, index) => index);
	for (let i = 1; i <= a.length; i++) {
		const next = [i];
		for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
		row = next;
	}
	return row[b.length];
}

/** The name meant, most likely: one that ends in it (positionX) or is spelled nearly so. */
export function nearest(key: string, names: readonly string[]): string | undefined {
	const asked = key.toLowerCase();
	const ending = names.find((name) => name.toLowerCase().split(".").at(-1) === asked);
	if (ending) return ending;
	const [best] = names.map((name) => ({ name, apart: lettersApart(asked, name.toLowerCase()) })).sort((a, b) => a.apart - b.apart);
	return best && best.apart <= Math.max(1, Math.floor(key.length / 5)) ? best.name : undefined;
}

/** The params meant by names that are easily expected. */
const PARAMS_MEANT: Record<string, string> = {
	scale: '"transform.scaleX" and "transform.scaleY" (1 is its own size)', zoom: '"transform.scaleX" and "transform.scaleY" (1 is its own size)',
	x: '"transform.positionX", in pixels from the middle of the frame', y: '"transform.positionY", in pixels from the middle of the frame',
	position: '"transform.positionX" and "transform.positionY", in pixels from the middle of the frame',
	rotation: '"transform.rotate", in degrees', rotate: '"transform.rotate", in degrees', text: '"content"', font: '"fontFamily"', size: '"fontSize"',
};

/** What is wrong with the params given for a clip of this kind, a line each. */
export function paramWarnings(element: TimelineElement, given: ParamValues | undefined, label: string): string[] {
	// An adjustment layer's settings are checked where they are set, and so are the presets of an animation.
	if (!given || typeof given !== "object" || element.type === "effect") return [];
	const own: readonly ParamDefinition[] = element.type === "graphic" ? getGraphicDefinition({ definitionId: element.definitionId }).params : [];
	return Object.entries(given).flatMap(([key, value]) => {
		if (key.startsWith("transition.") || (Object.values(PRESET_PARAM) as string[]).includes(key)) return [];
		const param = own.find((each) => each.key === key) ?? getElementParam({ element, key });
		if (!param) {
			if (Object.hasOwn(PARAMS_MEANT, key)) return [`${label}: this ${element.type} clip has no param "${key}", so it does nothing; use ${PARAMS_MEANT[key]}`];
			const meant = nearest(key, [...own, ...getElementParams({ element })].map((each) => each.key));
			return [`${label}: this ${element.type} clip has no param "${key}", so it does nothing${meant ? `; did you mean "${meant}"?` : ""}`];
		}
		if (key === "volume" && typeof value === "number" && value > 0 && value <= 1) {
			return [`${label}: "volume" is in dB, so ${value} is about as loud as the file; 0 leaves it as it is, music under a voice is about -20, -60 is silent`];
		}
		if (param.type === "color" && typeof value === "string" && value && !parseColorToLinearRgba({ color: value })) {
			return [`${label}: "${key}" is a colour such as "#ffcc00" or "red", not ${JSON.stringify(value)}`];
		}
		if (coerceParamValue({ param: param as ParamDefinition, value }) !== null) return [];
		const takes = param.type === "select" ? `one of ${param.options.map((option) => option.value).join(", ")}` : param.type === "number" ? "a number" : param.type === "boolean" ? "true or false" : "text";
		return [`${label}: "${key}" takes ${takes}, not ${JSON.stringify(value)}`];
	});
}
