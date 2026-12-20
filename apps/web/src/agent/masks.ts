// A clip's masks in drafts and bundles (`masks` of an element or a `set`), checked against each shape's
// settings, and the names keyframes and change lists use for them (`masks.rectangle.params.centerX`).
import { buildMaskParamPath, parseMaskParamPath } from "@/animation/mask-param-channel";
import { buildDefaultMaskInstance, getMaskDefinition, registerDefaultMasks } from "@/masks";
import { maskKeyParams } from "@/masks/at-time";
import { MASK_MODES, maskMode } from "@/masks/modes";
import type { Mask, MaskMode, MaskType } from "@/masks/types";
import { shownMediaSize } from "@/media/picture-box";
import { getElementBounds } from "@/preview/element-bounds";
import { MASKABLE_ELEMENT_TYPES, type TimelineElement } from "@/timeline";
import { ZERO_MEDIA_TIME } from "@/wasm";
import type { NamedPair } from "./effects";
import type { AgentElement } from "./elements";

/**
 * One mask: by its shape (`type`), or by the `id` of one the clip has (a snapshot lists them), which keeps its
 * settings and keyframes. `mode` says what it does to what the masks before it leave (masks/modes.ts).
 */
export type AgentMask = { type?: MaskType; id?: string; mode?: MaskMode; params?: Record<string, unknown> };

const masksOf = (element: object): Mask[] => ("masks" in element && Array.isArray(element.masks) ? element.masks : []);
const listed = (masks: readonly Mask[]) => masks.length ? masks.map(({ type, id }) => `${type} ${id}`).join(", ") : "none";

export const MASK_TYPES: readonly MaskType[] = ["rectangle", "ellipse", "split", "cinematic-bars", "heart", "diamond", "star", "text", "freeform"];

/**
 * How large a clip is, for the shape a mask starts with: its media's size, or for one without media (a
 * text, a sticker, a compound clip) as it is drawn on the canvas.
 */
export function maskedSize(element: TimelineElement, canvas: { width: number; height: number }, media?: { width?: number; height?: number }): { width: number; height: number } | undefined {
	if (element.type === "video" || element.type === "image") return shownMediaSize(element, media);
	return getElementBounds({ element, canvasSize: canvas, localTime: ZERO_MEDIA_TIME, includeCompound: true }) ?? undefined;
}

/**
 * The editor's masks for `e.masks` on `element`: each shape's defaults (sized for the clip), or the
 * settings of the clip's own mask with that `id`, with the given params over them. A param the shape does
 * not have, a value of another kind, or one outside the param's range fails, so a typo is not silently ignored.
 * Without a `mode` the clip's own mask keeps the one it has, and a new one adds its shape.
 */
export function buildAgentMasks(e: Pick<AgentElement, "agent_id" | "name" | "masks">, element: { type: string }, elementSize?: { width: number; height: number }): Mask[] {
	const label = e.agent_id ?? e.name;
	if (!Array.isArray(e.masks)) throw new Error(`masks must be a list (${label})`);
	if (!(MASKABLE_ELEMENT_TYPES as readonly string[]).includes(element.type)) throw new Error(`masks are for clips with a picture, not ${element.type === "effect" ? "an adjustment layer" : `${element.type} clips`} (${label})`);
	registerDefaultMasks();
	const { length } = e.masks;
	const kept = new Set<string>();
	return e.masks.map((mask, index) => {
		const where = `masks[${index}] of ${label}`;
		const own = mask?.id === undefined ? undefined : masksOf(element).find(({ id }) => id === mask.id);
		if (mask?.id !== undefined && !own) throw new Error(`${where}: the clip has no mask ${mask.id}; its masks: ${listed(masksOf(element))}`);
		const maskType = mask?.type ?? own?.type;
		if (!mask || typeof mask !== "object" || !maskType || !MASK_TYPES.includes(maskType)) {
			throw new Error(`${where}: type must be one of ${MASK_TYPES.join(", ")}`);
		}
		if (own && own.type !== maskType) throw new Error(`${where}: ${own.id} is a ${own.type}, not a ${maskType}`);
		if (own && kept.has(own.id)) throw new Error(`${where}: ${own.type} ${own.id} is listed twice`);
		if (own) kept.add(own.id);
		if (mask.mode !== undefined && !MASK_MODES.includes(mask.mode)) throw new Error(`${where}: mode must be one of ${MASK_MODES.join(", ")}`);
		const mode = mask.mode ?? (own ? maskMode(own, masksOf(element).indexOf(own)) : "add");
		const { mode: _was, ...built } = own ?? buildDefaultMaskInstance({ maskType, elementSize });
		const defaults = built.params as unknown as Record<string, unknown>;
		type Definition = { min?: number; max?: number; displayMultiplier?: number; options?: { value: unknown }[] };
		const definitions = new Map(getMaskDefinition(maskType).params.map((param) => [param.key as string, param as Definition]));
		const params: Record<string, unknown> = { ...defaults };
		for (const [key, value] of Object.entries(mask.params ?? {})) {
			// A box can be locked to the canvas (centre and size in canvas fractions); it is off by default.
			const expected = key === "canvasLocked" && "width" in defaults ? false : defaults[key];
			if (expected === undefined) throw new Error(`${where}: ${maskType} has no param ${key}`);
			const kind = Array.isArray(expected) ? "list" : typeof expected;
			if ((Array.isArray(value) ? "list" : typeof value) !== kind || (kind === "number" && !Number.isFinite(value))) {
				throw new Error(`${where}: ${key} must be a ${kind}`);
			}
			const definition = definitions.get(key);
			if (definition?.options && !definition.options.some((option) => option.value === value)) {
				throw new Error(`${where}: ${key} must be one of ${definition.options.map((option) => option.value).join(", ")}`);
			}
			// Ranges are written for the editor's fields, which show some params multiplied (percent).
			const scale = definition?.displayMultiplier ?? 1;
			const min = definition?.min === undefined ? undefined : definition.min / scale;
			const max = definition?.max === undefined ? undefined : definition.max / scale;
			if (typeof value === "number" && ((min !== undefined && value < min) || (max !== undefined && value > max))) {
				throw new Error(`${where}: ${key} must be within ${min ?? "-inf"}..${max ?? "inf"}`);
			}
			params[key] = value;
		}
		// A lone mask that shows its shape is stored as one always was.
		return { ...built, ...((length > 1 || mode !== "add") && { mode }), params } as unknown as Mask;
	});
}

/**
 * The path of a mask's setting as the timeline stores it. An agent may name the mask by its shape
 * (`masks.rectangle.params.centerX`), since a mask it just added has an id it cannot know, or by its place in
 * the list (`masks.1.params.centerX`) when several have that shape. Throws for a mask or a setting the clip
 * does not have; any other path comes back as it is.
 */
export function agentMaskPath(element: TimelineElement, path: string): string {
	const target = parseMaskParamPath({ propertyPath: path });
	if (!target) return path;
	const own = masksOf(element);
	const same = own.filter((mask) => mask.type === target.maskId);
	const mask = own.find((candidate) => candidate.id === target.maskId) ?? (/^\d+$/.test(target.maskId) ? own[Number(target.maskId)] : same[0]);
	if (!mask) throw new Error(`cannot animate ${path}: the clip has no mask ${target.maskId}; its masks: ${listed(own)}`);
	if (same.length > 1) throw new Error(`cannot animate ${path}: the clip has ${same.length} ${target.maskId} masks; name one by its id (${listed(same)}) or by its place in masks (masks.${own.indexOf(same[1])}.params.${target.paramKey})`);
	registerDefaultMasks();
	const animatable = maskKeyParams(mask.type).map(({ key }) => key);
	if (!animatable.includes(target.paramKey)) {
		throw new Error(`cannot animate ${path}: ${mask.type} ${target.paramKey in mask.params ? `keeps one ${target.paramKey} for the whole clip` : `has no param ${target.paramKey}`}; keyframes work on ${animatable.join(", ")}`);
	}
	return buildMaskParamPath({ maskId: mask.id, paramKey: target.paramKey });
}

/** Keyframe channels with each mask's id in their path replaced by its name in `pairs`. */
export function nameMaskChannels(channels: Record<string, unknown>, pairs: readonly NamedPair<Mask>[], side: "from" | "to"): Record<string, unknown> {
	if (!pairs.length) return channels;
	return Object.fromEntries(Object.entries(channels).map(([propertyPath, channel]) => {
		const target = parseMaskParamPath({ propertyPath });
		const name = target && pairs.find((pair) => pair[side]?.id === target.maskId)?.name;
		return [target && name ? buildMaskParamPath({ maskId: name, paramKey: target.paramKey }) : propertyPath, channel];
	}));
}
