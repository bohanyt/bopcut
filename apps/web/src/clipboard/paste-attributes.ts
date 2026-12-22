import { effectsRegistry, registerDefaultEffects } from "@/effects";
import type { Effect } from "@/effects/types";
import type { StaticMessageKey } from "@/i18n/translate";
import { getElementParam } from "@/params/registry";
import type { ElementRef, TimelineElement } from "@/timeline/types";
import type { ElementUpdate } from "@/timeline/update-pipeline";
import { generateUUID } from "@/utils/id";

/** Never pasted: what a clip says, as opposed to how it looks or sounds. */
const NEVER_PASTED = new Set(["content"]);

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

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
		const param = getElementParam({ element, key });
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
		...Object.keys(changedAttributes(source)).flatMap((key) => getElementParam({ element: source as TimelineElement, key })?.labelKey ?? []),
		...effectsOf(source).flatMap(({ type }) => (effectsRegistry.has(type) ? effectsRegistry.get(type).nameKey : [])),
	])];
}

/** Whether a clip can take another's attributes: the same kind, and for a shape the same shape. */
export function canTakeAttributes(source: object & { type: string; definitionId?: unknown }, target: TimelineElement) {
	if (source.type !== target.type) return false;
	return source.type !== "graphic" || (target as { definitionId?: unknown }).definitionId === source.definitionId;
}

/** The updates that give each compatible target the source's changed attributes and its effects, and what was skipped. */
export function planPasteAttributes({ source, targets }: {
	source: Omit<TimelineElement, "id"> & { id?: string };
	targets: { track: { id: string }; element: TimelineElement }[];
}): { updates: ElementUpdate[]; keys: string[]; effects: number; updated: ElementRef[]; skipped: ElementRef[] } {
	const attributes = changedAttributes(source);
	const keys = Object.keys(attributes);
	const copied = effectsOf(source);
	const updates: ElementUpdate[] = [];
	const updated: ElementRef[] = [];
	const skipped: ElementRef[] = [];
	for (const { track, element } of targets) {
		const ref = { trackId: track.id, elementId: element.id };
		if (!canTakeAttributes(source as { type: string; definitionId?: unknown }, element) || !("params" in element)) {
			skipped.push(ref);
			continue;
		}
		const changed = Object.fromEntries(keys.filter((key) => !same(element.params[key], attributes[key])).map((key) => [key, attributes[key]]));
		const effects = withEffects(element, copied);
		updated.push(ref);
		if (Object.keys(changed).length || effects) {
			updates.push({ ...ref, patch: { ...(Object.keys(changed).length && { params: changed }), ...(effects && { effects }) } as Partial<TimelineElement> });
		}
	}
	return { updates, keys, effects: copied.length, updated, skipped };
}
