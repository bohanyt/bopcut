// A clip's own effects in drafts and bundles (`effects` of an element or a `set`), checked against each
// effect's settings, and the names keyframes and change lists use for them (`effects.blur.params.intensity`).
import { buildEffectParamPath, parseEffectParamPath } from "@/animation";
import { buildDefaultEffectInstance, effectClipTypes, effectsRegistry, inRunOrder, registerDefaultEffects } from "@/effects";
import type { Effect } from "@/effects/types";
import { MAX_CURVE_POINTS } from "@/effects/curves/curve";
import { coerceParamValue, type ParamDefinition, type ParamValues } from "@/params";
import type { TimelineElement, VisualElement } from "@/timeline";
import { isVisualElement } from "@/timeline/element-utils";
import type { AgentAsset } from "./elements";

/**
 * One effect: by `type`, or by the `id` of one the clip has (a snapshot lists them). `enabled: false` keeps it without showing it.
 * `asset` is the `.cube` file of a `lut` (in a bundle the key of one of its assets), loaded before the timeline changes (./lut-prep).
 */
export type AgentEffect = { type?: string; id?: string; params?: Record<string, unknown>; enabled?: boolean; asset?: AgentAsset | string };
/** `merge` changes the effect named, or adds it; `replace` makes the list the clip's whole list, in its order. */
export type AgentEffectsMode = "merge" | "replace";

const typeNames = () => {
	registerDefaultEffects();
	return effectsRegistry.getAll().map(({ type }) => type);
};

const listed = (effects: readonly Effect[]) => effects.length ? effects.map(({ type, id }) => `${type} ${id}`).join(", ") : "none";

const settingsOf = (type: string): ParamDefinition[] => {
	registerDefaultEffects();
	return effectsRegistry.has(type) ? effectsRegistry.get(type).params : [];
};

/** What a setting takes, for the error about a value it cannot use. */
function takes(param: ParamDefinition): string {
	switch (param.type) {
		case "select": return `one of ${param.options.map((option) => option.value).join(", ")}`;
		case "number":
		case "boolean": return `a ${param.type}`;
		case "curve": return `a list of 2 to ${MAX_CURVE_POINTS} points [from, to], each 0 to 1, from dark to bright: [[0,0],[0.25,0.18],[1,1]]`;
		case "lut": return "the id of a LUT of the project";
		default: return "a text";
	}
}

/** `params` over the effect's own, each one checked: an unknown setting, another kind of value or one out of range throws. */
function withParams(effect: Effect, params: unknown, where: string): Effect {
	if (params === undefined) return effect;
	if (!params || typeof params !== "object" || Array.isArray(params)) throw new Error(`${where}: params must be an object of settings`);
	const settings = settingsOf(effect.type);
	const next: ParamValues = { ...effect.params };
	for (const [key, value] of Object.entries(params)) {
		const param = settings.find((setting) => setting.key === key);
		if (!param) throw new Error(`${where}: ${effect.type} has no param ${key}; it takes ${settings.map((setting) => setting.key).join(", ")}`);
		const coerced = typeof value === "number" && !Number.isFinite(value) ? null : coerceParamValue({ param, value });
		if (coerced === null) {
			throw new Error(`${where}: ${key} must be ${takes(param)}`);
		}
		if (param.type === "number" && typeof value === "number" && (value < param.min || (param.max !== undefined && value > param.max))) {
			throw new Error(`${where}: ${key} must be within ${param.min}..${param.max ?? "inf"}`);
		}
		next[key] = coerced;
	}
	return { ...effect, params: next };
}

/**
 * `element` with the effects an agent gave. An effect that goes takes its keyframes with it, as in the
 * editor. `fresh`: a clip being built, which has no effects to name by id.
 */
export function applyAgentEffects<T extends TimelineElement>(element: T, given: unknown, { mode = "merge", label, fresh = false }: { mode?: AgentEffectsMode; label: string; fresh?: boolean }): T {
	if (!Array.isArray(given)) throw new Error(`effects must be a list (${label})`);
	if (!given.length && mode === "merge") throw new Error(`effects: [] changes nothing; effectsMode replace removes the clip's effects (${label})`);
	if (mode !== "merge" && mode !== "replace") throw new Error(`unknown effectsMode ${mode}: use merge or replace (${label})`);
	if (!isVisualElement(element)) {
		throw new Error(element.type === "effect"
			? `an adjustment layer is one effect: its settings go in params (${label})`
			: `effects are for video, image, text and graphic clips, not ${element.type} (${label})`);
	}
	const own = element.effects ?? [];
	const named = new Set<string>();
	const next: Effect[] = mode === "merge" ? [...own] : [];
	for (const [index, entry] of (given as unknown[]).entries()) {
		const where = `effects[${index}] of ${label}`;
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error(`${where} must be {type, params}`);
		const { type, id, params, enabled, ...rest } = entry as AgentEffect;
		const unknown = Object.keys(rest);
		if (unknown.length) throw new Error(`${where}: unknown field ${unknown.join(", ")}; an effect takes type, id, params, enabled (its settings go in params)`);
		if (enabled !== undefined && typeof enabled !== "boolean") throw new Error(`${where}: enabled must be true or false`);
		if (type !== undefined && !typeNames().includes(type)) throw new Error(`${where}: unknown effect ${JSON.stringify(type)}; use ${typeNames().join(", ")}`);
		if (type !== undefined && !effectClipTypes(type).includes(element.type)) throw new Error(`${where}: ${type} works on ${effectClipTypes(type).join(" and ")} clips, not ${element.type}`);
		let effect: Effect | undefined;
		if (id !== undefined) {
			if (fresh) throw new Error(`${where}: id names an effect the clip already has; a new clip's effects take only a type`);
			effect = own.find((candidate) => candidate.id === id);
			if (!effect) throw new Error(`${where}: the clip has no effect ${id}; its effects: ${listed(own)}`);
			if (type !== undefined && effect.type !== type) throw new Error(`${where}: ${id} is a ${effect.type}, not a ${type}`);
		} else {
			if (type === undefined) throw new Error(`${where} needs a type: ${typeNames().join(", ")}`);
			const same = mode === "merge" ? own.filter((candidate) => candidate.type === type) : [];
			if (same.length > 1) throw new Error(`${where}: the clip has ${same.length} ${type} effects; name one by its id: ${listed(same)}`);
			effect = same[0];
			if (mode === "merge" && named.has(type)) throw new Error(`${where}: ${type} is listed twice; for two of them, use effectsMode replace`);
		}
		if (effect && named.has(effect.id)) throw new Error(`${where}: ${effect.type} ${effect.id} is listed twice`);
		if (effect) named.add(effect.id);
		if (id === undefined && type !== undefined) named.add(type);
		const changed = withParams(effect ?? buildDefaultEffectInstance({ effectType: type as string }), params, where);
		const result = enabled === undefined ? changed : { ...changed, enabled };
		const at = mode === "merge" ? next.findIndex((candidate) => candidate.id === result.id) : -1;
		if (at >= 0) next[at] = result;
		else next.push(result);
	}
	const kept = new Set(next.map((effect) => effect.id));
	const { effects: _effects, animations, ...rest } = element as VisualElement;
	const keys = animations && Object.fromEntries(Object.entries(animations).filter(([propertyPath]) => {
		const target = parseEffectParamPath({ propertyPath });
		return !target || kept.has(target.effectId);
	}));
	return { ...rest, ...(next.length ? { effects: [...inRunOrder(next)] } : {}), ...(keys && Object.keys(keys).length ? { animations: keys } : {}) } as unknown as T;
}

/**
 * The path of an effect's setting as the timeline stores it. An agent may name the effect by its type
 * (`effects.blur.params.intensity`), since an effect it just added has an id it cannot know. Throws for
 * an effect or a setting the clip does not have; any other path comes back as it is.
 */
export function agentEffectPath(element: TimelineElement, path: string): string {
	const target = parseEffectParamPath({ propertyPath: path });
	if (!target) return path;
	const own = isVisualElement(element) ? element.effects ?? [] : [];
	const same = own.filter((effect) => effect.type === target.effectId);
	const effect = own.find((candidate) => candidate.id === target.effectId) ?? same[0];
	if (!effect) throw new Error(`cannot animate ${path}: the clip has no effect ${target.effectId}; its effects: ${listed(own)}`);
	if (same.length > 1) throw new Error(`cannot animate ${path}: the clip has ${same.length} ${target.effectId} effects; name one by its id: ${listed(same)}`);
	const settings = settingsOf(effect.type);
	const param = settings.find((setting) => setting.key === target.paramKey);
	if (!param || param.keyframable === false) {
		const animatable = settings.filter((setting) => setting.keyframable !== false).map((setting) => setting.key);
		throw new Error(`cannot animate ${path}: ${effect.type} ${param ? `keeps one ${target.paramKey} for the whole clip` : `has no param ${target.paramKey}`}; keyframes work on ${animatable.join(", ")}`);
	}
	return buildEffectParamPath({ effectId: effect.id, paramKey: target.paramKey });
}

/**
 * The settings an agent gives an adjustment layer, as they are stored: curves and the LUT are checked and
 * written as the editor writes them, the rest is as given.
 */
export function layerSettings(type: string, given: Record<string, unknown>, label: string): ParamValues {
	const stored = { ...given };
	for (const param of settingsOf(type)) {
		if ((param.type !== "curve" && param.type !== "lut") || !(param.key in given)) continue;
		const value = coerceParamValue({ param, value: given[param.key] });
		if (value === null) throw new Error(`${param.key} must be ${takes(param)} (${label})`);
		stored[param.key] = value;
	}
	return stored as ParamValues;
}

/** Throws for an adjustment layer of an effect that needs a clip's own picture. */
export function checkAdjustmentLayer(type: string, label: string): void {
	registerDefaultEffects();
	const clipTypes = effectsRegistry.has(type) ? effectsRegistry.get(type).clipTypes : undefined;
	if (clipTypes) throw new Error(`${type} is no adjustment layer: give it to the ${clipTypes.join(" or ")} clip itself, in effects: [{"type":"${type}"}] (${label})`);
}

/** Throws for an effect's setting sent in a clip's `params`, where nothing reads it. */
export function checkNoEffectParams(params: Record<string, unknown> | undefined, label: string): void {
	const key = Object.keys(params ?? {}).find((name) => name.startsWith("effects."));
	if (key) throw new Error(`params.${key}: a clip's effects go in effects: [{type, params}] (${label})`);
}

/** The effects (or masks) of one clip before and after a change, paired: the same one, or the only one of its type taken out and put in again. */
export type NamedPair<T> = { name: string; from?: T; to?: T };
export type EffectPair = NamedPair<Effect>;

/**
 * Pairs them for a list of changes, in the order they are now, those that went last. `name` is the type,
 * which `agentEffectPath` (`agentMaskPath`) reads too, or the id when the clip has or had several of that type.
 */
export function pairNamed<T extends { id: string; type: string }>(was: readonly T[], now: readonly T[]): NamedPair<T>[] {
	const pairs: Omit<NamedPair<T>, "name">[] = now.map((to) => ({ to, from: was.find(({ id }) => id === to.id) }));
	const gone = was.filter(({ id }) => !now.some((effect) => effect.id === id));
	for (const from of gone) {
		const open = pairs.filter((pair) => !pair.from && pair.to?.type === from.type);
		if (open.length === 1 && gone.filter(({ type }) => type === from.type).length === 1) open[0].from = from;
		else pairs.push({ from });
	}
	const several = (type: string) => [was, now].some((effects) => effects.filter((effect) => effect.type === type).length > 1);
	return pairs.flatMap((pair) => {
		const effect = pair.to ?? pair.from;
		return effect ? [{ ...pair, name: several(effect.type) ? effect.id : effect.type }] : [];
	});
}

/** Keyframe channels with each effect's id in their path replaced by its name in `pairs`. */
export function nameEffectChannels(channels: Record<string, unknown>, pairs: readonly EffectPair[], side: "from" | "to"): Record<string, unknown> {
	if (!pairs.length) return channels;
	return Object.fromEntries(Object.entries(channels).map(([propertyPath, channel]) => {
		const target = parseEffectParamPath({ propertyPath });
		const name = target && pairs.find((pair) => pair[side]?.id === target.effectId)?.name;
		return [target && name ? buildEffectParamPath({ effectId: name, paramKey: target.paramKey }) : propertyPath, channel];
	}));
}
