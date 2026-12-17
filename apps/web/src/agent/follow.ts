// A property that follows one of another clip, as a draft gives it: {"kind":"follow","to":"bar-1","delay":0.1} among
// `rules` (see ./rules and timeline/property-follow).
import { MOST_DELAY } from "@/animation/follow";
import { getFollow } from "@/animation/rule-edits";
import type { AnimationPath, ElementAnimations, PropertyFollow } from "@/animation/types";
import { elementsById } from "@/attach/follow";
import { getGraphicDefinition } from "@/graphics";
import { getElementParams } from "@/params/registry";
import type { SceneTracks, TimelineElement, TScene } from "@/timeline";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import { chainBetween, followFrom, numberTarget, withFollow } from "@/timeline/property-follow";
import { TICKS_PER_SECOND } from "@/wasm";
import { orderedTracks } from "./scene-graph";

/** `to`: the clip by its agentId or id (a list: the pieces of one that was split). `keep`: from how the property is now, at the start of the clip or at `at` (seconds of the timeline). */
export type AgentFollow = { kind: "follow"; to: string | string[]; path?: string; amount?: number; offset?: number; delay?: number; keep?: boolean; at?: number };
/** Where a clip is, with the clips around it: what it can follow. */
export type Around = { tracks: SceneTracks; scenes: readonly TScene[] };

const FIELDS = ["to", "path", "amount", "offset", "delay", "keep", "at"];
/** As many of a clip's properties as an error names. */
const MOST_NAMED = 24;

export const isFollow = (rule: unknown): rule is AgentFollow => !!rule && typeof rule === "object" && (rule as { kind?: unknown }).kind === "follow";

/** What an agent calls a clip. */
export const calledIn = (tracks: SceneTracks) => (id: string): string => elementsById(tracks).get(id)?.agentId ?? id;

/** The clip of `tracks` it names. Throws for one that is not there. */
function named(name: string, { tracks, scenes }: Around): TimelineElement {
	const among = (there: SceneTracks) => {
		const clips = orderedTracks(there).flatMap((track): TimelineElement[] => track.elements);
		return clips.find(({ agentId }) => agentId === name) ?? clips.find(({ id }) => id === name);
	};
	const found = among(tracks);
	if (found) return found;
	throw new Error(scenes.some((scene) => scene.tracks !== tracks && among(scene.tracks))
		? `"${name}" is in another scene; a clip can only follow one on the same timeline` : `there is no clip "${name}" in this scene to follow`);
}

/** The number properties of a clip that take keyframes, as an agent names them. */
function numbersOf(element: TimelineElement): string {
	const own = getElementParams({ element }).filter((param) => param.type === "number" && param.keyframable !== false).map(({ key }) => key);
	const settings = element.type === "graphic" ? getGraphicDefinition({ definitionId: element.definitionId }).params.filter(({ type, keyframable }) => type === "number" && keyframable !== false).map(({ key }) => key) : [];
	const names = [...new Set([...settings, ...own.map((key) => (key.startsWith("transform.scale") ? "scale" : key))])];
	return names.length > MOST_NAMED ? `${names.slice(0, MOST_NAMED).join(", ")}, …` : names.join(", ");
}

/**
 * The animations of `element` with the properties `paths` (both sides of a scale, else one) following what `given`
 * says. `pathsOf` reads a path of an agent on a clip. Throws for what cannot be followed.
 */
export function followedAnimations({ element, path, paths, given, around, pathsOf }: {
	element: TimelineElement; path: string; paths: readonly AnimationPath[]; given: AgentFollow; around: Around | undefined; pathsOf: (element: TimelineElement, path: string) => AnimationPath[];
}): ElementAnimations | undefined {
	const { kind: _, ...fields } = given;
	const unknown = Object.keys(fields).filter((field) => !FIELDS.includes(field));
	if (unknown.length > 0) throw new Error(`a follow has no ${unknown.join(", ")}; it takes ${FIELDS.join(", ")}`);
	const names = (Array.isArray(given.to) ? given.to : [given.to]) as unknown[];
	if (names.length === 0 || !names.every((name): name is string => typeof name === "string" && name !== "")) throw new Error("a follow needs to, the clip to follow by its agentId or id");
	const number = (field: "amount" | "offset" | "delay" | "at", min: number, max: number): number | undefined => {
		const value = given[field];
		if (value === undefined || (typeof value === "number" && value >= min && value <= max)) return value;
		throw new Error(field === "delay" ? `delay is in seconds, from ${min} to ${max}` : field === "at" ? "at is a moment of the timeline, in seconds" : `${field} is a number`);
	};
	const amount = number("amount", -1e6, 1e6), offset = number("offset", -1e9, 1e9), delay = number("delay", -MOST_DELAY, MOST_DELAY), at = number("at", 0, 1e6);
	if (given.path !== undefined && (typeof given.path !== "string" || !given.path)) throw new Error("path is the property to follow there");
	if (given.keep !== undefined && typeof given.keep !== "boolean") throw new Error("keep is true or false");
	if (given.keep && offset !== undefined) throw new Error("give keep or offset, not both");
	if (at !== undefined && !given.keep) throw new Error("at goes with keep");
	if (!around) throw new Error("there is no other clip here to follow");
	const { tracks } = around;
	const followed = names.map((name) => named(name, around));
	const call = calledIn(tracks);

	return paths.reduce<ElementAnimations | undefined>((animations, own, index) => {
		const there = followed.map((clip, piece) => {
			if (clip.id === element.id) throw new Error("a clip cannot follow itself");
			let wanted: AnimationPath[];
			try {
				wanted = pathsOf(clip, given.path ?? path);
			} catch (error) {
				throw new Error(`"${names[piece]}": ${error instanceof Error ? error.message : String(error)}`);
			}
			const followedPath = wanted[index] ?? wanted[0];
			if (!resolveAnimationTarget({ element: clip, path: followedPath })) throw new Error(`"${names[piece]}" has no "${given.path ?? path}"; its number properties are ${numbersOf(clip)}`);
			if (!numberTarget(clip, followedPath)) throw new Error(`"${given.path ?? path}" of "${names[piece]}" is not a number, so it cannot be followed`);
			const chain = chainBetween({ tracks, from: { id: clip.id, path: followedPath }, to: { id: element.id, path: own } });
			if (chain) throw new Error(`"${names[piece]}" already follows this one (${chain.map(call).join(" > ")})`);
			return followedPath;
		});
		const now = animations === element.animations ? element : { ...element, animations };
		const from = given.keep
			? followFrom({ element: now, path: own, followed: followed[0], followedPath: there[0], time: at === undefined ? element.startTime : Math.round(at * TICKS_PER_SECOND), amount })
			: { amount: amount ?? 1, offset: offset ?? 0 };
		return withFollow({ tracks, element: now, path: own, follow: { to: followed.map(({ id }) => id), path: there[0], ...from, delay: delay ?? 0 } });
	}, element.animations);
}

/** What a property follows, as a draft takes it; what is left out is as it would be without it. */
export function followFacts({ to, path, amount, offset, delay }: PropertyFollow, own: AnimationPath, call: (id: string) => string): AgentFollow {
	const names = to.map(call);
	return {
		kind: "follow", to: names.length === 1 ? names[0] : names, ...(path !== own && { path }),
		...(amount !== 1 && { amount }), ...(offset !== 0 && { offset }), ...(delay !== 0 && { delay }),
	};
}

/** Refuses a keyframe, or a value in `params`, on a property that follows another clip: it would not show. */
export function refuseOnFollower({ element, paths, given, name, call, label }: { element: TimelineElement; paths: readonly AnimationPath[]; given: "keyframes" | "params"; name: string; call: (id: string) => string; label: string }): void {
	const follow = paths.flatMap((propertyPath) => getFollow({ animations: element.animations, propertyPath }) ?? [])[0];
	if (!follow) return;
	const holder = call(follow.to[0]);
	throw new Error(given === "params" ? `params.${name}: it follows "${holder}". Change offset or amount of its rule (${label})`
		: `keyframes.${name}: it follows "${holder}", so its keyframes come from there. Change them on "${holder}", or give "rules":{"${name}":null} in the same op (${label})`);
}
