// What a property of a clip does by itself (a loop, a sway, a wiggle, a spring), in a draft: `rules` on an element
// or a `set`, by the path its keyframes have. The snapshot lists them the same way.
import { bakeRule, getRule, ruleRefusal, setRule } from "@/animation/rule-edits";
import { standsAlone } from "@/animation/rules";
import type { ElementAnimations, PropertyRule } from "@/animation/types";
import { getGraphicDefinition } from "@/graphics";
import { type SceneTracks, type TimelineElement, type TScene, updateElementInSceneTracks } from "@/timeline";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import { agentEffectPath } from "./effects";
import { agentMaskPath } from "./masks";
import { orderedTracks } from "./scene-graph";

type Given<T> = T extends PropertyRule ? Pick<T, "kind"> & Partial<Omit<T, "kind" | "shift">> : never;
/** `null` takes the rule off; `"keyframes"` writes what it does as keyframes, which play the same. */
export type AgentRules = Record<string, Given<PropertyRule> | "keyframes" | null>;
export type PendingRules = { sceneId: string; elementId: string; rules: AgentRules; label: string };

type Setting = { start: number; min: number; max: number; whole?: boolean };
/** Each rule's numbers: what they start from, and how far they go. `amount` has no start, as its unit is the property's. */
const SETTINGS: { [Kind in PropertyRule["kind"]]: Record<string, Setting | undefined> } = {
	loop: {},
	sway: { amount: undefined, seconds: { start: 3, min: 0.1, max: 600 } },
	wiggle: { amount: undefined, perSecond: { start: 2, min: 0.1, max: 30 }, seed: { start: 1, min: 0, max: 1e9, whole: true } },
	spring: { past: { start: 0.4, min: 0, max: 2 }, settle: { start: 0.45, min: 0.05, max: 10 } },
};
const LOOPS = ["repeat", "mirror"];

/** A number from a clip's name for agents (or its id) and a path, so that each wiggles its own way, and always the same one. */
const seedOf = (name: string): number => [...name].reduce((seed, letter) => (Math.imul(seed, 31) + letter.charCodeAt(0)) >>> 0, 7) % 100_000;

/** The rule as it is stored. `seed`: the wiggle it gets without one of its own. Throws for one that is not valid. */
function checkedRule(given: unknown, seed: number): PropertyRule {
	if (!given || typeof given !== "object" || Array.isArray(given)) throw new Error("a rule is {kind, ...}, null or \"keyframes\"");
	const { kind, ...fields } = given as Record<string, unknown>;
	if (typeof kind !== "string" || !Object.hasOwn(SETTINGS, kind)) throw new Error(`unknown rule ${JSON.stringify(kind)}: use ${Object.keys(SETTINGS).join(", ")}`);
	const settings = SETTINGS[kind as PropertyRule["kind"]];
	const known = kind === "loop" ? ["mode"] : Object.keys(settings);
	const unknown = Object.keys(fields).filter((field) => !known.includes(field));
	if (unknown.length > 0) throw new Error(`a ${kind} has no ${unknown.join(", ")}; it takes ${known.join(", ")}`);
	if (kind === "loop") {
		const mode = fields.mode ?? "repeat";
		if (!LOOPS.includes(mode as string)) throw new Error(`a loop's mode is ${LOOPS.join(" or ")}`);
		return { kind, mode } as PropertyRule;
	}
	const numbers = Object.entries(settings).map(([key, setting]) => {
		const value = fields[key] ?? (key === "seed" ? seed : setting?.start);
		const { min, max, whole } = setting ?? { min: 0, max: 1e6 };
		if (typeof value !== "number" || !(value >= min && value <= max)) throw new Error(`a ${kind} needs ${key}${setting ? ` from ${min} to ${max}` : ", in the property's own unit"}`);
		return [key, whole ? Math.round(value) : value];
	});
	return { kind, ...Object.fromEntries(numbers) } as PropertyRule;
}

/** A clip's rules as a draft takes them, for the snapshot; nothing for a clip without. */
export function rulesOf({ animations }: TimelineElement): { rules?: AgentRules } {
	const rules = Object.keys(animations ?? {}).flatMap((propertyPath): [string, Given<PropertyRule>][] => {
		const rule = getRule({ animations, propertyPath });
		if (!rule) return [];
		// Where a cut left it is the editor's own business.
		const { shift: _, ...shown } = { shift: undefined, ...rule };
		return [[propertyPath, shown]];
	});
	return rules.length > 0 ? { rules: Object.fromEntries(rules) } : {};
}

/** The properties a path of an agent means: `scale` is both, and a graphic's or layer's own setting has a path of its own. */
export function agentPaths(element: TimelineElement, path: string): string[] {
	if (path === "scale") return ["transform.scaleX", "transform.scaleY"];
	if (element.type === "graphic" && getGraphicDefinition({ definitionId: element.definitionId }).params.some(({ key }) => key === path)) return [`params.${path}`];
	if (element.type === "effect" && resolveAnimationTarget({ element, path: `params.${path}` })) return [`params.${path}`];
	return [agentMaskPath(element, agentEffectPath(element, path))];
}

const REFUSALS = {
	keys: "needs at least two keyframes",
	color: "works on numbers; a color can only loop",
	choice: "works on numbers and colors",
};

/** The element with these rules. Throws for one its properties cannot have. */
export function applyAgentRules<T extends TimelineElement>(element: T, rules: unknown, label: string): T {
	if (!rules || typeof rules !== "object" || Array.isArray(rules)) throw new Error(`rules must be {path: rule} (${label})`);
	let animations: ElementAnimations | undefined = element.animations;
	for (const [path, given] of Object.entries(rules)) {
		const failed = (why: string) => new Error(`rules.${path}: ${why} (${label})`);
		for (const propertyPath of agentPaths(element, path)) {
			const target = resolveAnimationTarget({ element, path: propertyPath });
			const value = target?.getBaseValue();
			if (!target || value === null || value === undefined) throw failed(`cannot animate it on a ${element.type} clip`);
			if (given === "keyframes") {
				if (!getRule({ animations, propertyPath })) throw failed("it has no rule to turn into keyframes");
				animations = bakeRule({ animations, propertyPath, value, limits: target.limits, duration: element.duration });
				continue;
			}
			if (given === null) {
				animations = setRule({ animations, propertyPath, rule: undefined });
				continue;
			}
			const before = getRule({ animations, propertyPath });
			let rule: PropertyRule;
			try {
				rule = checkedRule(given, before?.kind === "wiggle" ? before.seed : seedOf(`${element.agentId ?? element.id}:${path}`));
			} catch (error) {
				throw failed(error instanceof Error ? error.message : String(error));
			}
			const refusal = ruleRefusal({ animations, propertyPath, rule, value });
			if (refusal) throw failed(`a ${rule.kind} ${REFUSALS[refusal]}`);
			// The same movement, stronger or faster: it goes on from where a cut left it.
			const same = rule.kind === "wiggle" ? before?.kind === "wiggle" && before.seed === rule.seed : before?.kind === rule.kind;
			if (standsAlone(rule) && standsAlone(before) && same && before.shift !== undefined) rule = { ...rule, shift: before.shift };
			animations = setRule({ animations, propertyPath, rule });
		}
	}
	return animations === element.animations ? element : { ...element, animations };
}

/** Keeps the `rules` of an element just built, for `applyPendingRules` once its keyframes are in. */
export function pushRules(pending: PendingRules[], e: { agent_id?: string; name: string; rules?: AgentRules }, { id }: { id: string }, sceneId = ""): void {
	if (e.rules !== undefined) pending.push({ sceneId, elementId: id, rules: e.rules, label: e.agent_id ?? e.name });
}

export function applyPendingRules({ scenes, rules, defaultSceneId }: { scenes: TScene[]; rules: readonly PendingRules[]; defaultSceneId: string }): TScene[] {
	if (rules.length === 0) return scenes;
	return scenes.map((scene) => {
		const own = rules.filter(({ sceneId }) => (sceneId || defaultSceneId) === scene.id);
		if (own.length === 0) return scene;
		let tracks: SceneTracks = scene.tracks;
		for (const { elementId, rules: given, label } of own) {
			const track = orderedTracks(tracks).find(({ elements }) => (elements as TimelineElement[]).some(({ id }) => id === elementId));
			if (track) tracks = updateElementInSceneTracks({ tracks, trackId: track.id, elementId, update: (element) => applyAgentRules(element, given, label) });
		}
		return { ...scene, tracks };
	});
}
