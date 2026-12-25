import { buildGraphicParamPath, hasKeyframesForPath } from "@/animation";
import { effectsRegistry, registerDefaultEffects } from "@/effects";
import type { Effect } from "@/effects/types";
import { getGraphicDefinition } from "@/graphics";
import type { StaticMessageKey } from "@/i18n/translate";
import type { ParamDefinition } from "@/params";
import { type ElementParamDefinition, getElementParam } from "@/params/registry";
import type { ElementRef, TimelineElement } from "@/timeline/types";
import type { ElementUpdate } from "@/timeline/update-pipeline";
import { generateUUID } from "@/utils/id";

/** Never pasted: what a clip says or draws (an icon's or a drawing's own picture), as opposed to how it looks or sounds. */
const NEVER_PASTED = new Set(["content", "iconName", "svg", "d", "viewBox"]);

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** The definition of one of a clip's settings: those every clip of its kind has, a shape's own, or an adjustment layer's. */
function paramOf(element: TimelineElement, key: string): ElementParamDefinition | undefined {
	const known = getElementParam({ element, key });
	if (known) return known;
	let own: readonly ParamDefinition[] = [];
	if (element.type === "graphic") own = getGraphicDefinition({ definitionId: element.definitionId }).params;
	if (element.type === "effect") {
		registerDefaultEffects();
		if (effectsRegistry.has(element.effectType)) own = effectsRegistry.get(element.effectType).params;
	}
	return own.find((param) => param.key === key);
}

/** Where the keyframes of that setting are: a shape's or an adjustment layer's own have a path of their own. */
const pathOf = (element: TimelineElement, key: string) => (getElementParam({ element, key }) ? key : buildGraphicParamPath({ paramKey: key }));

/**
 * The attributes of a copied clip that "paste attributes" carries: its stored parameters that differ
 * from their defaults, without its text, media, timing, keyframes or anything a parameter writes
 * outside the parameters.
 */
export function changedAttributes(source: Omit<TimelineElement, "id"> & { id?: string }): Record<string, unknown> {
	if (!("params" in source) || !source.params) return {};
	const element = source as TimelineElement;
	const attributes: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(source.params)) {
		if (NEVER_PASTED.has(key) || value === undefined) continue;
		const param = paramOf(element, key);
		if (!param || param.read || param.write || same(value, param.default)) continue;
		attributes[key] = value;
	}
	return attributes;
}

const effectsOf = (element: object): readonly Effect[] => ("effects" in element && Array.isArray(element.effects) ? (element.effects as Effect[]) : []);

/**
 * The clip's effects with the copied ones on it: one it has already takes the copied settings (so pasting
 * twice changes nothing), another is added after its own. Null when it has them all as copied.
 */
function withEffects(element: TimelineElement, copied: readonly Effect[]): Effect[] | null {
	const effects = [...effectsOf(element)];
	const taken = new Set<number>();
	let changed = false;
	for (const { type, params, enabled } of copied) {
		const at = effects.findIndex((effect, index) => effect.type === type && !taken.has(index));
		if (at !== -1 && effects[at].enabled === enabled && same(effects[at].params, params)) {
			taken.add(at);
			continue;
		}
		const next = { type, enabled, params: structuredClone(params), id: at === -1 ? generateUUID() : effects[at].id };
		taken.add(at === -1 ? effects.push(next) - 1 : at);
		if (at !== -1) effects[at] = next;
		changed = true;
	}
	return changed ? effects : null;
}

/** What a paste carries, by the names the editor shows, each once. */
export function pastedNames(source: Omit<TimelineElement, "id"> & { id?: string }): StaticMessageKey[] {
	registerDefaultEffects();
	return [...new Set([
		...Object.keys(changedAttributes(source)).flatMap((key) => paramOf(source as TimelineElement, key)?.labelKey ?? []),
		...effectsOf(source).flatMap(({ type }) => (effectsRegistry.has(type) ? effectsRegistry.get(type).nameKey : [])),
	])];
}

type Kind = { type: string; definitionId?: unknown; effectType?: unknown };

/** Whether a clip can take another's attributes: the same kind, for a shape the same shape, for an adjustment layer the same effect. */
export function canTakeAttributes(source: object & Kind, target: TimelineElement) {
	const { type, definitionId, effectType }: Kind = target;
	if (source.type !== type) return false;
	if (type === "graphic") return definitionId === source.definitionId;
	return type !== "effect" || effectType === source.effectType;
}

/**
 * The updates that give each compatible target the source's changed attributes and its effects, and what was
 * skipped. A setting with keyframes on the target keeps them, as an effect's does: `keyed` names those.
 */
export function planPasteAttributes({ source, targets }: {
	source: Omit<TimelineElement, "id"> & { id?: string };
	targets: { track: { id: string }; element: TimelineElement }[];
}): { updates: ElementUpdate[]; keys: string[]; effects: number; updated: ElementRef[]; skipped: ElementRef[]; keyed: StaticMessageKey[] } {
	const attributes = changedAttributes(source);
	const keys = Object.keys(attributes);
	const copied = effectsOf(source);
	const updates: ElementUpdate[] = [];
	const updated: ElementRef[] = [];
	const skipped: ElementRef[] = [];
	const keyed = new Set<StaticMessageKey>();
	for (const { track, element } of targets) {
		const ref = { trackId: track.id, elementId: element.id };
		if (!canTakeAttributes(source as Kind, element) || !("params" in element)) {
			skipped.push(ref);
			continue;
		}
		const animations = "animations" in element ? element.animations : undefined;
		const changed = Object.fromEntries(keys.filter((key) => {
			if (same(element.params[key], attributes[key])) return false;
			if (!hasKeyframesForPath({ animations, propertyPath: pathOf(element, key) })) return true;
			const name = paramOf(element, key)?.labelKey;
			if (name) keyed.add(name);
			return false;
		}).map((key) => [key, attributes[key]]));
		const effects = withEffects(element, copied);
		updated.push(ref);
		if (Object.keys(changed).length || effects) {
			updates.push({ ...ref, patch: { ...(Object.keys(changed).length && { params: changed }), ...(effects && { effects }) } as Partial<TimelineElement> });
		}
	}
	return { updates, keys, effects: copied.length, updated, skipped, keyed: [...keyed] };
}
