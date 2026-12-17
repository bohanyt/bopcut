// What a property of a clip does by itself (a loop, a sway, a wiggle, a spring) or after another clip (./follow), in a
// draft: `rules` on an element or a `set`, by the path its keyframes have. The snapshot lists them the same way.
import { bakeRule, getFollow, getRule, ruleRefusal, setRule } from "@/animation/rule-edits";
import { standsAlone } from "@/animation/rules";
import type { PropertyRule } from "@/animation/types";
import { getGraphicDefinition } from "@/graphics";
import { elementsById } from "@/attach/follow";
import { type SceneTracks, type TimelineElement, type TScene, updateElementInSceneTracks } from "@/timeline";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import { followersUpToDate, withoutFollow } from "@/timeline/property-follow";
import { agentEffectPath } from "./effects";
import { type AgentFollow, type Around, followedAnimations, followFacts, isFollow } from "./follow";
import { agentMaskPath } from "./masks";
import { orderedTracks } from "./scene-graph";

type Given<T> = T extends PropertyRule ? Pick<T, "kind"> & Partial<Omit<T, "kind" | "shift">> : never;
/** `null` takes the rule off; `"keyframes"` writes what it does as keyframes, which play the same. */
export type AgentRules = Record<string, Given<PropertyRule> | AgentFollow | "keyframes" | null>;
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
	if (typeof kind !== "string" || !Object.hasOwn(SETTINGS, kind)) throw new Error(`unknown rule ${JSON.stringify(kind)}: use ${[...Object.keys(SETTINGS), "follow"].join(", ")}`);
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

/** A clip's rules as a draft takes them, for the snapshot; nothing for a clip without. `call`: what another clip is called. */
export function rulesOf({ animations }: TimelineElement, call: (id: string) => string): { rules?: AgentRules } {
	const rules = Object.keys(animations ?? {}).flatMap((propertyPath): [string, Given<PropertyRule> | AgentFollow][] => {
		const follow = getFollow({ animations, propertyPath });
		if (follow) return [[propertyPath, followFacts(follow, propertyPath, call)]];
		const rule = getRule({ animations, propertyPath });
		if (!rule) return [];
		// Where a cut left it is the editor's own business.
		const { shift: _, ...shown } = { shift: undefined, ...rule };
		return [[propertyPath, shown]];
	});
	const listed = Object.fromEntries(rules);
	// Both sides of a size alike: one, as a draft gives it.
	const { "transform.scaleX": wide, "transform.scaleY": high, ...others } = listed;
	if (wide && JSON.stringify(wide) === JSON.stringify(high)) return { rules: { scale: wide, ...others } };
	return rules.length > 0 ? { rules: listed } : {};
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

/** The rules by path. Throws for what is no list of them. */
function listed(rules: unknown, label: string): [path: string, given: unknown][] {
	if (!rules || typeof rules !== "object" || Array.isArray(rules)) throw new Error(`rules must be {path: rule} (${label})`);
	return Object.entries(rules);
}

/** The element with what these rules let go: a property that followed another clip and now has a rule of its own, or none, stays as it is at the clip's start, and takes keyframes of its own again. */
export function letGoByRules<T extends TimelineElement>(element: T, rules: unknown, label: string): T {
	return listed(rules, label).filter(([, given]) => given !== "keyframes" && !isFollow(given)).flatMap(([path]) => agentPaths(element, path))
		.reduce((next, propertyPath) => (getFollow({ animations: next.animations, propertyPath }) ? withoutFollow(next, propertyPath, next.startTime) : next), element);
}

/** Refuses `keyframes` for a property that `rules` of the same op have follow another clip: they would be gone at once. */
export function refuseKeyedFollow(element: TimelineElement, { keyframes, rules }: { keyframes?: readonly { path: string }[]; rules?: unknown }, label: string): void {
	const following = new Set(listed(rules, label).filter(([, given]) => isFollow(given)).flatMap(([path]) => agentPaths(element, path)));
	const keyed = following.size > 0 && keyframes?.find(({ path }) => agentPaths(element, path).some((own) => following.has(own)));
	if (keyed) throw new Error(`keyframes.${keyed.path}: \`rules\` of the same op has it follow another clip, where its keyframes come from; leave out one of the two (${label})`);
}

/** The element with these rules. Throws for one its properties cannot have. `around`: the clips it can follow. */
export function applyAgentRules<T extends TimelineElement>(clip: T, rules: unknown, label: string, around?: Around): T {
	const element = letGoByRules(clip, rules, label);
	let { animations } = element;
	for (const [path, given] of listed(rules, label)) {
		const failed = (why: string) => new Error(`rules.${path}: ${why} (${label})`);
		const paths = agentPaths(element, path);
		for (const propertyPath of paths) {
			const target = resolveAnimationTarget({ element, path: propertyPath });
			const value = target?.getBaseValue();
			if (!target || value === null || value === undefined) throw failed(`cannot animate it on a ${element.type} clip`);
			if (given === "keyframes") {
				if (!getRule({ animations, propertyPath }) && !getFollow({ animations, propertyPath })) throw failed("it has no rule to turn into keyframes");
				animations = bakeRule({ animations, propertyPath, value, limits: target.limits, duration: element.duration });
				continue;
			}
			if (given === null) {
				animations = setRule({ animations, propertyPath, rule: undefined });
				continue;
			}
			if (isFollow(given)) {
				if (typeof value !== "number") throw failed("a follow works on numbers");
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
		if (!isFollow(given)) continue;
		try {
			animations = followedAnimations({ element: { ...element, animations }, path, paths, given, around, pathsOf: agentPaths });
		} catch (error) {
			throw failed(error instanceof Error ? error.message : String(error));
		}
	}
	return animations === element.animations ? element : { ...element, animations };
}

/** Keeps the `rules` of an element just built, for `applyPendingRules` once its keyframes are in. */
export function pushRules(pending: PendingRules[], e: { agent_id?: string; name: string; keyframes?: readonly { path: string }[]; rules?: AgentRules }, element: TimelineElement, sceneId = ""): void {
	if (e.rules === undefined) return;
	const label = e.agent_id ?? e.name;
	refuseKeyedFollow(element, e, label);
	pending.push({ sceneId, elementId: element.id, rules: e.rules, label });
}

export function applyPendingRules({ scenes, rules, defaultSceneId }: { scenes: TScene[]; rules: readonly PendingRules[]; defaultSceneId: string }): TScene[] {
	if (rules.length === 0) return scenes;
	return scenes.map((scene) => {
		const own = rules.filter(({ sceneId }) => (sceneId || defaultSceneId) === scene.id);
		if (own.length === 0) return scene;
		let tracks: SceneTracks = scene.tracks;
		const apply = (elementId: string, given: unknown, label: string) => {
			const track = orderedTracks(tracks).find(({ elements }) => (elements as TimelineElement[]).some(({ id }) => id === elementId));
			if (track) tracks = updateElementInSceneTracks({ tracks, trackId: track.id, elementId, update: (element) => applyAgentRules(element, given, label, { tracks, scenes }) });
		};
		// What a clip follows moves first. A clip can follow one that is added with it, whichever comes first.
		const waiting: PendingRules[] = [];
		for (const { rules: given, ...link } of own) {
			const follows = Object.entries(given && typeof given === "object" ? given : {}).filter(([, rule]) => isFollow(rule));
			apply(link.elementId, follows.length > 0 ? Object.fromEntries(Object.entries(given).filter(([, rule]) => !isFollow(rule))) : given, link.label);
			if (follows.length > 0) waiting.push({ ...link, rules: Object.fromEntries(follows) });
		}
		const isCalled = (elementId: string, name: string) => elementId === name || elementsById(tracks).get(elementId)?.agentId === name;
		while (waiting.length > 0) {
			const ready = waiting.findIndex(({ rules: given }) => !Object.values(given).some((rule) => isFollow(rule) && [rule.to].flat().some((name) => waiting.some(({ elementId }) => isCalled(elementId, name)))));
			// In a circle the last one finds out.
			const [{ elementId, rules: given, label }] = waiting.splice(Math.max(0, ready), 1);
			apply(elementId, given, label);
		}
		return { ...scene, tracks: followersUpToDate(tracks) };
	});
}
