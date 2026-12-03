// Compound clips built from agent definitions (draft `compound` op, `add` with `element.compound`,
// bundle elements with `compound`). The nested scene's tracks are built like a draft `add`, so
// every part stays a normal, editable element; times inside are relative to the clip's content.
import { agentKeyframeValue } from "./keyframe-value";
import { animateAgentElement } from "./animate";
import type { CompoundElement, SceneTracks, TScene, TimelineElement, TimelineTrack } from "@/timeline";
import { calculateTotalDuration, updateElementInSceneTracks } from "@/timeline";
import { buildDefaultScene } from "@/timeline/scenes";
import { getNextCompoundName, sceneHasVisualContent } from "@/timeline/compound";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import { buildDefaultParamValues, getBuiltInElementParams } from "@/params/registry";
import { setSegmentEasing, upsertPathKeyframe } from "@/animation";
import { isLeafChannelData } from "@/animation/channel-data";
import { isScalarChannel } from "@/animation/interpolation";
import type { NormalizedCubicBezier } from "@/animation/types";
import { type MediaTime, maxMediaTime, minMediaTime, ZERO_MEDIA_TIME } from "@/wasm";
import { generateUUID } from "@/utils/id";
import { findTrackByName } from "./track-names";
import { orderedTracks } from "./scene-graph";
import {
	type AgentCompoundContent, type AgentElement, type AgentTrackRef, type AgentTrackType, type LoadedMedia, type PendingKeyframe,
	agentEasingCurve, buildAgentElement, checkAgentDuration, createAgentTrack, inferTrackType, secs,
} from "./elements";

export type BuildContext = {
	canvas: { width: number; height: number };
	keyframes: PendingKeyframe[];
	mediaFor: (e: AgentElement) => LoadedMedia | undefined;
	/** Scenes that already exist (content checks). */
	existing: TScene[];
	/** Nested scenes created while building; the caller adds them to the project. */
	created: TScene[];
};

export function compoundContentElements(content: AgentCompoundContent): AgentElement[] {
	return [...(content.main ?? []), ...(content.overlay ?? []).flatMap((track) => track.elements ?? []), ...(content.audio ?? []), ...(content.elements ?? [])];
}

/** Every element definition, including the content of compound clips (depth first). */
export function* walkAgentElements(elements: AgentElement[]): Generator<AgentElement> {
	for (const e of elements) {
		yield e;
		if (e.compound) yield* walkAgentElements(compoundContentElements(e.compound));
	}
}

export const cloneTracks = (tracks: SceneTracks): SceneTracks => {
	const copy = (track: any) => ({ ...track, elements: [...track.elements] });
	return { main: copy(tracks.main), overlay: tracks.overlay.map(copy), audio: tracks.audio.map(copy) };
};

function trackTypeForCompound(ctx: BuildContext, element: CompoundElement, requested?: AgentTrackType): AgentTrackType {
	const visual = sceneHasVisualContent({ scenes: [...ctx.existing, ...ctx.created], sceneId: element.sceneId });
	const type = requested ?? (visual ? "video" : "audio");
	if (type === "video" || (type === "audio" && !visual)) return type;
	throw new Error(type === "audio" ? "a compound clip with visual content cannot go on an audio track" : `a compound clip cannot go on a ${type} track`);
}

/**
 * Puts one element definition on a track of `tracks` (mutable copies, see cloneTracks): the track
 * named `ref.name` of the right type (Main/Utama alias), else a new one (audio appended, others
 * inserted at `ref.index`, default 0 = topmost overlay).
 */
export function placeAgentElement({ tracks, sceneId, e, ref, ctx, prepare }: {
	tracks: SceneTracks; sceneId: string; e: AgentElement; ref: AgentTrackRef; ctx: BuildContext;
	prepare?: (element: TimelineElement, track: TimelineTrack) => TimelineElement;
}): { trackId: string; element: any } {
	let element: any = null;
	let type: AgentTrackType;
	if (e.compound) {
		element = buildAgentCompound({ e, hostSceneId: sceneId, ctx });
		// A replacement (ref.id, no type asked for) stays on its own track when that track takes it: a video
		// track holds any compound, also an audio-only one, unless the track is muted (it would go silent).
		const own = ref.id && !ref.type ? orderedTracks(tracks).find((t) => t.id === ref.id) : undefined;
		const visual = sceneHasVisualContent({ scenes: [...ctx.existing, ...ctx.created], sceneId: element.sceneId });
		type = own?.type === "video" && (visual || !(own as { muted?: boolean }).muted) ? "video" : trackTypeForCompound(ctx, element, ref.type);
	} else {
		type = ref.type ?? inferTrackType(e, ctx.mediaFor(e));
	}
	// A track id (replace keeps the element's own track) wins when the type fits.
	let track: any = (ref.id ? orderedTracks(tracks).find((t) => t.id === ref.id && t.type === type) : undefined) ?? findTrackByName(orderedTracks(tracks), ref.name, type);
	const isNew = !track;
	// A compound's own audio plays only on an unmuted track.
	if (isNew) track = createAgentTrack(type, ref.name, { muted: !e.compound });
	element ??= buildAgentElement({ e, media: ctx.mediaFor(e), trackId: track.id, sceneId, canvas: ctx.canvas, keyframes: ctx.keyframes });
	if (prepare) element = prepare(element, track);
	if (isNew) {
		if (type === "audio") tracks.audio.push(track);
		else tracks.overlay.splice(Math.max(0, Math.min(ref.index ?? 0, tracks.overlay.length)), 0, track);
	}
	track.elements.push(element);
	return { trackId: track.id, element };
}

/** Builds a compound clip element and its nested scene (pushed to ctx.created before the clips nested in it). */
export function buildAgentCompound({ e, hostSceneId, ctx }: { e: AgentElement; hostSceneId: string; ctx: BuildContext }): CompoundElement {
	const content = e.compound ?? {};
	// Unnamed content gets the editor's next "Compound clip N", like a compound made in the UI.
	const name = e.name || getNextCompoundName({ scenes: [...ctx.existing, ...ctx.created] });
	const scene: TScene = { ...buildDefaultScene({ name, isMain: false }), kind: "compound" };
	// Registered before its content is built, so unnamed nested compounds get the next numbers.
	ctx.created.push(scene);
	// The main track keeps the editor's default name (same as compounds made in the UI); "Main" reaches it by alias.
	const tracks = scene.tracks;
	const place = (el: AgentElement, ref: AgentTrackRef) => placeAgentElement({ tracks, sceneId: scene.id, e: el, ref, ctx });
	for (const el of content.main ?? []) place(el, { name: "Main", type: "video" });
	for (const def of content.overlay ?? []) {
		const track = createAgentTrack(def.type, def.name, { muted: !(def.elements ?? []).some((el) => el.compound) });
		tracks.overlay.push(track);
		for (const el of def.elements ?? []) {
			if (el.compound) {
				const nested = buildAgentCompound({ e: el, hostSceneId: scene.id, ctx });
				trackTypeForCompound(ctx, nested, def.type);
				track.elements.push(nested);
			} else {
				track.elements.push(buildAgentElement({ e: el, media: ctx.mediaFor(el), trackId: track.id, sceneId: scene.id, canvas: ctx.canvas, keyframes: ctx.keyframes }));
			}
		}
	}
	for (const el of content.audio ?? []) place(el, { name: "Audio", type: "audio" });
	for (const el of content.elements ?? []) {
		if (!el.track || typeof el.track.name !== "string") throw new Error(`element ${el.agent_id ?? el.name} in compound ${e.name} needs track:{name}`);
		place(el, el.track);
	}
	if (orderedTracks(tracks).every((track) => track.elements.length === 0)) throw new Error(`compound clip ${e.name} has no content`);

	const sourceDuration = calculateTotalDuration({ tracks });
	const trimStart = secs(e.trimStart ?? 0);
	checkAgentDuration(e);
	const duration = (typeof e.duration === "number" ? secs(e.duration) : Math.max(0, sourceDuration - trimStart)) as MediaTime;
	if (duration <= 0) throw new Error(`compound clip ${e.name} has no duration`);
	const element = {
		id: generateUUID(), type: "compound", name, agentId: e.agent_id, groupId: e.group, sceneId: scene.id,
		startTime: secs(e.start ?? 0), duration, trimStart, trimEnd: Math.max(0, sourceDuration - trimStart - duration) as MediaTime, sourceDuration,
		params: { ...buildDefaultParamValues(getBuiltInElementParams({ type: "compound" })), ...(e.params ?? {}) },
	} as CompoundElement;
	for (const k of e.keyframes ?? []) {
		const paths = k.path === "scale" ? ["transform.scaleX", "transform.scaleY"] : [k.path];
		for (const propertyPath of paths) ctx.keyframes.push({ sceneId: hostSceneId, trackId: "", elementId: element.id, propertyPath, time: k.time, interpolation: k.interpolation, easing: k.easing, value: agentKeyframeValue({ params: element.params as Record<string, unknown>, propertyPath, keyframe: k }) });
	}
	return e.animate === undefined ? element : animateAgentElement(element, e.animate);
}

/**
 * Adds pending keyframes to their elements (found by id in their scene; unset sceneId = defaultSceneId).
 * `strict` throws for a key the element cannot take (a path it cannot animate, or an invalid value).
 */
export function applyAgentKeyframes({ scenes, keyframes, defaultSceneId, strict = false }: { scenes: TScene[]; keyframes: PendingKeyframe[]; defaultSceneId: string; strict?: boolean }): TScene[] {
	if (keyframes.length === 0) return scenes;
	return scenes.map((scene) => {
		const own = keyframes.filter((k) => (k.sceneId ?? defaultSceneId) === scene.id);
		if (own.length === 0) return scene;
		let tracks = scene.tracks;
		const update = (k: PendingKeyframe, change: (element: TimelineElement) => TimelineElement) => {
			const track = orderedTracks(tracks).find((t) => t.elements.some((element) => element.id === k.elementId));
			if (track) tracks = updateElementInSceneTracks({ tracks, trackId: track.id, elementId: k.elementId, update: change });
		};
		for (const k of own) update(k, (element) => upsertAgentKeyframe(element, k, { strict }));
		// Easings once every key is in: each one shapes the curve to the next key of its path.
		for (const k of own) if (k.easing !== undefined) update(k, (element) => easeAgentKeyframe(element, k));
		return { ...scene, tracks };
	});
}

/** The easing of a keyframe (`k.easing`) on the curve from it to the next key of its path. Throws for an invalid one. */
export function easeAgentKeyframe<T extends TimelineElement>(element: T, k: Pick<PendingKeyframe, "propertyPath" | "time" | "easing">): T {
	if (k.easing === "bounce") return bounceAgentKeyframe(element, k);
	const curve = agentEasingCurve(k.easing);
	if (!curve) return element;
	const time = maxMediaTime({ a: ZERO_MEDIA_TIME, b: minMediaTime({ a: secs(k.time), b: element.duration }) });
	const animations = setSegmentEasing({ animations: element.animations, propertyPath: k.propertyPath, time, curve });
	return animations === element.animations ? element : { ...element, animations };
}

/**
 * A bounce from a keyframe to the next one, as a dropped ball lands: it falls to the next value, bounces
 * back up three times, each lower (to 75%, 94% and 98% of the way), and settles. No single curve can do
 * that, so it is six keyframes in between, each arc an exact parabola: falling faster (ease in) towards
 * the next value, rising slower (ease out) away from it. They stay keyframes the person can edit.
 */
const BOUNCE: { at: number; share: number }[] = [
	{ at: 1 / 2.75, share: 1 },
	{ at: 1.5 / 2.75, share: 0.75 },
	{ at: 2 / 2.75, share: 1 },
	{ at: 2.25 / 2.75, share: 0.9375 },
	{ at: 2.5 / 2.75, share: 1 },
	{ at: 2.625 / 2.75, share: 0.984375 },
];
const FALL: NormalizedCubicBezier = [1 / 3, 0, 2 / 3, 1 / 3];
const RISE: NormalizedCubicBezier = [1 / 3, 2 / 3, 2 / 3, 1];

function bounceAgentKeyframe<T extends TimelineElement>(element: T, k: Pick<PendingKeyframe, "propertyPath" | "time">): T {
	const data = element.animations?.[k.propertyPath];
	const target = resolveAnimationTarget({ element, path: k.propertyPath });
	if (!data || !target || !isLeafChannelData(data) || !isScalarChannel(data)) {
		if (data) throw new Error(`bounce needs a number to animate, not ${k.propertyPath}`);
		return element;
	}
	const time = maxMediaTime({ a: ZERO_MEDIA_TIME, b: minMediaTime({ a: secs(k.time), b: element.duration }) });
	const index = data.keys.findIndex((key) => key.time === time);
	const from = data.keys[index];
	const to = data.keys[index + 1];
	// A key with no next key, or a segment whose value does not change, keeps its curve (as other easings do).
	if (!from || !to || from.value === to.value) return element;
	let animations = element.animations;
	const times = [from.time];
	for (const { at, share } of BOUNCE) {
		const keyTime = Math.round(from.time + (to.time - from.time) * at) as MediaTime;
		times.push(keyTime);
		animations = upsertPathKeyframe({
			animations, propertyPath: k.propertyPath, time: keyTime, value: from.value + (to.value - from.value) * share,
			interpolation: "linear", channelLayout: target.channelLayout, coerceValue: target.coerceValue,
		});
	}
	for (const [i, keyTime] of times.entries()) {
		animations = setSegmentEasing({ animations, propertyPath: k.propertyPath, time: keyTime, curve: i % 2 === 0 ? FALL : RISE });
	}
	return { ...element, animations };
}

/**
 * Adds one keyframe to an element (time in seconds relative to it, clamped to its span; an existing
 * key at that time takes the new value). Throws for a path the element cannot animate.
 */
export function upsertAgentKeyframe<T extends TimelineElement>(element: T, k: Pick<PendingKeyframe, "propertyPath" | "time" | "value" | "interpolation">, { strict = false } = {}): T {
	const target = resolveAnimationTarget({ element, path: k.propertyPath });
	if (!target) {
		if (strict) throw new Error(`cannot animate ${k.propertyPath} on ${element.type} ${element.name}`);
		return element;
	}
	const invalid = () => new Error(`invalid value for ${k.propertyPath}: ${JSON.stringify(k.value)}`);
	if (strict && (target.coerceValue({ value: k.value }) === null || (typeof k.value === "number" && !Number.isFinite(k.value)))) throw invalid();
	const time = maxMediaTime({ a: ZERO_MEDIA_TIME, b: minMediaTime({ a: secs(k.time), b: element.duration }) });
	const animations = upsertPathKeyframe({
		animations: element.animations, propertyPath: k.propertyPath, time, value: k.value, interpolation: k.interpolation ?? "linear",
		channelLayout: target.channelLayout, coerceValue: target.coerceValue,
	});
	// upsertPathKeyframe returns the input unchanged when it cannot use the value.
	if (strict && animations === element.animations) throw invalid();
	return { ...element, animations };
}

