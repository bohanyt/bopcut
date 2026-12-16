import type { Effect } from "@/effects/types";
import { maskMode } from "@/masks/modes";
import type { Mask } from "@/masks/types";
import { type EffectPair, nameEffectChannels, type NamedPair, pairNamed } from "./effects";
import { nameMaskChannels } from "./masks";

// Diff completed snapshots, not every drag frame.
// Items cover every scene under the root timeline (compound clip contents included): `sceneId` +
// `path` (compound clip ids from the root) say where an element is; `rootStart`/`rootEnd` say where
// it shows on the root timeline, so grouping (which rewrites local times and tracks) is not
// mistaken for retiming.
export type EditItem = {
	id: string; agentId: string | null; name: string; media: string | null; type: string; track: string; trackId?: string; caption?: unknown;
	sceneId: string; path: string[]; contentSceneId?: string;
	startTime: number; duration: number; trimStart: number; trimEnd: number; rootStart?: number; rootEnd?: number;
	params: Record<string, unknown>; animations: Record<string, unknown>;
	/** The clip's own effects, in order (by reference). */
	effects?: readonly Effect[];
	/** The clip's masks (by reference). */
	masks?: readonly Mask[];
	/** The clips it is attached to, by id. */
	attachedTo?: readonly string[];
};
export type EditSnapshot = { projectId: string; items: EditItem[] };
/** `agentMade`: the item was made by an agent (it has an agentId); every element is logged either way. */
export type EditLine = { t: string; projectId: string; actor: "user"; kind: "set" | "delete" | "add"; agentId: string | null; agentMade: boolean; elementId: string; name: string; track: string; sceneId: string; path: string[]; elementType: string; field: string; from: unknown; to: unknown };

const keyOf = (item: EditItem) => `${item.sceneId}\u0000${item.id}`;

/**
 * `structural`: also report the compound clip a group creates (or an ungroup removes), which the edit
 * log leaves out because it only wraps moved elements.
 */
export function diffEdits(before: EditSnapshot | null, after: EditSnapshot, t = new Date().toISOString(), { structural = false }: { structural?: boolean } = {}): EditLine[] {
	if (!before || before.projectId !== after.projectId) return [];
	const old = new Map(before.items.map((item) => [keyOf(item), item]));
	const next = new Map(after.items.map((item) => [keyOf(item), item]));
	// Grouping or ungrouping moves an element to another scene with the same id: one item, a `sceneId` change.
	const gone = new Map(before.items.filter((item) => !next.has(keyOf(item))).map((item) => [item.id, item]));
	const moved = new Map<string, EditItem>();
	for (const item of after.items) {
		const prev = old.has(keyOf(item)) ? undefined : gone.get(item.id);
		if (prev) { moved.set(keyOf(item), prev); gone.delete(item.id); }
	}
	// The compound clip a group creates (or an ungroup removes) only wraps moved elements: structural, not an add/delete.
	const movedIn = new Set([...moved.keys()].map((key) => next.get(key)?.sceneId));
	const movedOut = new Set([...moved.values()].map((item) => item.sceneId));
	const sceneIds = (snapshot: EditSnapshot) => new Set(snapshot.items.map((item) => item.sceneId));
	const beforeScenes = sceneIds(before);
	const afterScenes = sceneIds(after);
	const wrapsMoved = (item: EditItem, scenes: Set<string>, other: Set<string>, sides: Set<string | undefined>) =>
		item.type === "compound" && !!item.contentSceneId && !other.has(item.contentSceneId) && sides.has(item.contentSceneId) && scenes.has(item.contentSceneId);

	const lines: EditLine[] = [];
	const add = (item: EditItem, kind: EditLine["kind"], field: string, from: unknown, to: unknown) => {
		// Unchanged values are usually the same object (elements are replaced, not mutated): no serializing.
		if (from === to || JSON.stringify(from) === JSON.stringify(to)) return;
		lines.push({ t, projectId: after.projectId, actor: "user", kind, agentId: item.agentId, agentMade: item.agentId !== null, elementId: item.id, name: item.media ?? item.name, track: item.track, sceneId: item.sceneId, path: item.path, elementType: item.type, field, from: from ?? null, to: to ?? null });
	};
	// What an added or deleted element was: timing, text and other params, keyframes, caption data.
	const whole = (item: EditItem) => ({
		startTime: item.startTime, duration: item.duration, params: item.params,
		...(Object.keys(item.animations).length ? { keyframes: item.animations } : {}),
		...(item.caption !== undefined ? { caption: item.caption } : {}),
		...(item.effects ? { effects: item.effects } : {}),
		...(item.masks ? { masks: item.masks } : {}),
		...(item.attachedTo ? { attachedTo: item.attachedTo } : {}),
	});
	// An effect that came or went is one line with its settings; one that stayed has a line per setting.
	const addEffects = (prev: EditItem, item: EditItem, pairs: readonly EffectPair[]) => {
		if (prev.effects === item.effects) return;
		for (const { name, from, to } of pairs) {
			if (!from || !to) {
				add(item, "set", `effects.${name}`, from && { params: from.params, enabled: from.enabled }, to && { params: to.params, enabled: to.enabled });
				continue;
			}
			for (const key of new Set([...Object.keys(from.params), ...Object.keys(to.params)])) add(item, "set", `effects.${name}.params.${key}`, from.params[key], to.params[key]);
			add(item, "set", `effects.${name}.enabled`, from.enabled, to.enabled);
		}
		// Their order, when the ones on both sides are in another one.
		const order = (effects: readonly Effect[] = [], side: "from" | "to", both: boolean) =>
			effects.flatMap(({ id }) => pairs.filter((pair) => pair[side]?.id === id && (!both || (pair.from && pair.to))).map(({ name }) => name));
		if (order(prev.effects, "from", true).join() !== order(item.effects, "to", true).join()) {
			add(item, "set", "effects", order(prev.effects, "from", false), order(item.effects, "to", false));
		}
	};
	// A mask that came or went is one line with its settings; one that stayed has a line per setting.
	const addMasks = (prev: EditItem, item: EditItem, pairs: readonly NamedPair<Mask>[]) => {
		if (prev.masks === item.masks) return;
		const modeOf = (masks: readonly Mask[] = [], mask: Mask) => maskMode(mask, masks.indexOf(mask));
		for (const { name, from, to } of pairs) {
			if (!from || !to) {
				add(item, "set", `masks.${name}`, from && { mode: modeOf(prev.masks, from), params: from.params }, to && { mode: modeOf(item.masks, to), params: to.params });
				continue;
			}
			add(item, "set", `masks.${name}.mode`, modeOf(prev.masks, from), modeOf(item.masks, to));
			const [was, now] = [from.params, to.params] as object[] as Record<string, unknown>[];
			for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) add(item, "set", `masks.${name}.params.${key}`, was[key], now[key]);
		}
	};
	for (const item of gone.values()) {
		if (!structural && wrapsMoved(item, beforeScenes, afterScenes, movedOut)) continue;
		add(item, "delete", "element", whole(item), null);
	}
	for (const item of after.items) {
		const prev = old.get(keyOf(item)) ?? moved.get(keyOf(item));
		if (!prev) {
			if (structural || !wrapsMoved(item, afterScenes, beforeScenes, movedIn)) add(item, "add", "element", null, whole(item));
			continue;
		}
		if (prev.sceneId !== item.sceneId) {
			// Moved between scenes: local times, trims, and the track are remapped by the move itself.
			// Only a change of where it shows on the root timeline is a timing edit (in root seconds).
			add(item, "set", "sceneId", prev.sceneId, item.sceneId);
			if (prev.rootStart !== undefined && item.rootStart !== undefined) add(item, "set", "startTime", prev.rootStart, item.rootStart);
			if (prev.rootStart !== undefined && prev.rootEnd !== undefined && item.rootStart !== undefined && item.rootEnd !== undefined) {
				add(item, "set", "duration", round(prev.rootEnd - prev.rootStart), round(item.rootEnd - item.rootStart));
			}
		} else {
			for (const field of ["startTime", "duration", "trimStart", "trimEnd", "track", "trackId"] as const) {
				// A compound clip's trimEnd follows its content's length (see syncCompoundDurations), so it is not a human edit.
				if (field === "trimEnd" && item.type === "compound") continue;
				add(item, "set", field, prev[field], item[field]);
			}
		}
		for (const key of new Set([...Object.keys(prev.params), ...Object.keys(item.params)])) add(item, "set", key, prev.params[key], item.params[key]);
		add(item, "set", "caption", prev.caption, item.caption);
		add(item, "set", "attachedTo", prev.attachedTo, item.attachedTo);
		const effects = prev.effects || item.effects ? pairNamed(prev.effects ?? [], item.effects ?? []) : [];
		addEffects(prev, item, effects);
		const masks = prev.masks || item.masks ? pairNamed(prev.masks ?? [], item.masks ?? []) : [];
		addMasks(prev, item, masks);
		const named = (animations: Record<string, unknown>, side: "from" | "to") => nameMaskChannels(nameEffectChannels(animations, effects, side), masks, side);
		const [was, now] = [named(prev.animations, "from"), named(item.animations, "to")];
		for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) add(item, "set", `keyframes.${key}`, was[key], now[key]);
		// A rename; a split naming the part it keeps "(left)" is the split, not a rename.
		if (item.name !== `${prev.name} (left)`) add(item, "set", "name", prev.name, item.name);
	}
	return lines;
}

const round = (seconds: number) => Math.round(seconds * 1000) / 1000;

export function createEditLogger(capture: () => EditSnapshot | null, preview: () => boolean, send: (lines: EditLine[]) => void) {
	let baseline = capture();
	let timer: ReturnType<typeof setTimeout> | undefined;
	let suppressed = false;
	// A drag is logged once it ends, as one edit. Its preview is not in the timeline the snapshot reads.
	const settle = ({ waitForDrag = true }: { waitForDrag?: boolean } = {}) => {
		timer = undefined;
		if (suppressed) return;
		if (waitForDrag && preview()) { timer = setTimeout(settle, 800); return; }
		const current = capture();
		if (current) { const lines = diffEdits(baseline, current); baseline = current; if (lines.length) send(lines); }
		else baseline = null;
	};
	return {
		changed() { if (!suppressed) { clearTimeout(timer); timer = setTimeout(settle, 800); } },
		/** The project closes or the page is left: what is in the timeline now is logged, also during a drag. */
		flush() { if (timer !== undefined) { clearTimeout(timer); settle({ waitForDrag: false }); } },
		agent(action: () => void) { clearTimeout(timer); settle(); suppressed = true; try { action(); } finally { baseline = capture(); suppressed = false; } },
	};
}
