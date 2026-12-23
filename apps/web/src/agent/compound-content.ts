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
import { bounceSegment } from "@/animation/bounce";
import { type MediaTime, maxMediaTime, minMediaTime, ZERO_MEDIA_TIME } from "@/wasm";
import { generateUUID } from "@/utils/id";
import type { PendingAttachment } from "./attach";
import { type PendingRules, pushRules } from "./rules";
import type { PendingMotions } from "./motions";
import { agentMaskPath, buildAgentMasks, maskedSize } from "./masks";
import type { FrameRate } from "opencut-wasm";
import { framed } from "./touching";
import { ZOOM_EFFECT } from "@/effects/definitions/looks";
import { findTrackByName } from "./track-names";
import { orderedTracks } from "./scene-graph";
import { checkAddedFields, paramWarnings } from "./added-fields";
import {
	type AgentCompoundContent, type AgentElement, type AgentTrackRef, type AgentTrackType, type LoadedMedia, type PendingKeyframe,
	agentEasingCurve, agentSpace, buildAgentElement, checkAgentDuration, createAgentTrack, inferTrackType, pushAttachment, secs,
} from "./elements";

export type BuildContext = {
	/** The project's frame rate: clips go on the frames their rounded seconds stand for. */
	fps?: FrameRate;
	canvas: { width: number; height: number };
	keyframes: PendingKeyframe[];
	mediaFor: (e: AgentElement) => LoadedMedia | undefined;
	/** Scenes that already exist (content checks). */
	existing: TScene[];
	/** Nested scenes created while building; the caller adds them to the project. */
	created: TScene[];
	/** Clips to attach to others once all are placed (see agent/attach). */
	attachments: PendingAttachment[];
	rules: PendingRules[];
	/** Ready-made motions of 3D characters, for when every clip is in (see agent/motion-clip). */
	motions: PendingMotions[];
	/** What is wrong with the params of the clips, for the op's result. */
	warnings?: string[];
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

/** Every field of these elements and of the clips inside their compounds is one that is read (see added-fields). */
export function checkAllAddedFields(elements: readonly AgentElement[], nested = false): void {
	for (const e of elements) {
		checkAddedFields(e, nested);
		if (!e.compound) continue;
		const { elements: placed = [], ...tracks } = e.compound;
		checkAllAddedFields(compoundContentElements(tracks));
		checkAllAddedFields(placed, true);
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

/** Where a new zoom goes when nobody says: under the titles, captions and shapes on top, so only the picture gets larger. */
const underWords = (overlay: SceneTracks["overlay"]): number => {
	const first = overlay.findIndex(({ type }) => type !== "text" && type !== "graphic");
	return first < 0 ? overlay.length : first;
};

/**
 * With no track type given, a video file sent to an existing audio track goes there as its sound
 * (#1153): its own track on a replace, or an audio track of that name when no video track has it.
 */
function soundTrackType(tracks: SceneTracks, ref: AgentTrackRef, e: AgentElement, media?: LoadedMedia): "audio" | undefined {
	if (media?.type !== "video" || inferTrackType(e, media) !== "video") return undefined;
	const all = orderedTracks(tracks);
	const own = ref.id ? all.find((t) => t.id === ref.id) : undefined;
	if (own) return own.type === "audio" ? "audio" : undefined;
	return findTrackByName(all, ref.name, "audio") && !findTrackByName(all, ref.name, "video") ? "audio" : undefined;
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
		const media = ctx.mediaFor(e);
		type = ref.type ?? soundTrackType(tracks, ref, e, media) ?? inferTrackType(e, media);
	}
	// A track id (replace keeps the element's own track) wins when the type fits.
	let track: any = (ref.id ? orderedTracks(tracks).find((t) => t.id === ref.id && t.type === type) : undefined) ?? findTrackByName(orderedTracks(tracks), ref.name, type);
	const isNew = !track;
	if (isNew) track = createAgentTrack(type, ref.name);
	// Whatever name, alias or id reached it: a clip put there would be stuck under the lock.
	else if (track.locked) throw new Error(`locked: track ${track.name} is locked in the editor; ask the person to unlock it`);
	else if (type === "video" && track.muted && e.sourceAudio === true) ctx.warnings?.push(`track ${track.name} is muted, so the sound of ${e.agent_id ?? e.name} is not heard: put it on another track, or ask the person to unmute it`);
	element ??= buildAgentElement({ e, media: ctx.mediaFor(e), trackId: track.id, sceneId, canvas: ctx.canvas, keyframes: ctx.keyframes, trackType: type, attachments: ctx.attachments, rules: ctx.rules, motions: ctx.motions, warnings: ctx.warnings });
	if (ctx.fps) element = framed(element, ctx.fps);
	if (prepare) element = prepare(element, track);
	if (isNew) {
		if (type === "audio") tracks.audio.push(track);
		else tracks.overlay.splice(Math.max(0, Math.min(ref.index ?? (e.effect === ZOOM_EFFECT ? underWords(tracks.overlay) : 0), tracks.overlay.length)), 0, track);
	}
	track.elements.push(element);
	return { trackId: track.id, element };
}

/** Builds a compound clip element and its nested scene (pushed to ctx.created before the clips nested in it). */
export function buildAgentCompound({ e, hostSceneId, ctx }: { e: AgentElement; hostSceneId: string; ctx: BuildContext }): CompoundElement {
	const content = e.compound ?? {};
	if (e.motions !== undefined) throw new Error(`motions are for a 3D character, not a compound: give them to the clip inside (${e.agent_id ?? e.name})`);
	if (e.effects !== undefined) throw new Error(`effects are for video, image, text and graphic clips, not compound: give them to the clips inside (${e.agent_id ?? e.name})`);
	// Unnamed content gets the editor's next "Compound clip N", like a compound made in the UI.
	const name = e.name || getNextCompoundName({ scenes: [...ctx.existing, ...ctx.created] });
	const space = agentSpace(content.space, e.agent_id ?? name);
	const scene: TScene = { ...buildDefaultScene({ name, isMain: false }), kind: "compound", ...(space && { space }) };
	// Registered before its content is built, so unnamed nested compounds get the next numbers.
	ctx.created.push(scene);
	// The main track keeps the editor's default name (same as compounds made in the UI); "Main" reaches it by alias.
	const tracks = scene.tracks;
	const place = (el: AgentElement, ref: AgentTrackRef) => placeAgentElement({ tracks, sceneId: scene.id, e: el, ref, ctx });
	for (const el of content.main ?? []) place(el, { name: "Main", type: "video" });
	for (const def of content.overlay ?? []) {
		const track = createAgentTrack(def.type, def.name);
		tracks.overlay.push(track);
		for (const el of def.elements ?? []) {
			if (el.compound) {
				const nested = buildAgentCompound({ e: el, hostSceneId: scene.id, ctx });
				trackTypeForCompound(ctx, nested, def.type);
				track.elements.push(ctx.fps ? framed(nested, ctx.fps) : nested);
			} else {
				const built = buildAgentElement({ e: el, media: ctx.mediaFor(el), trackId: track.id, sceneId: scene.id, canvas: ctx.canvas, keyframes: ctx.keyframes, trackType: def.type, attachments: ctx.attachments, rules: ctx.rules, motions: ctx.motions, warnings: ctx.warnings });
				track.elements.push(ctx.fps ? framed(built, ctx.fps) : built);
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
	ctx.warnings?.push(...paramWarnings(element, e.params, e.agent_id ?? name));
	if (e.masks !== undefined) element.masks = buildAgentMasks(e, element, maskedSize(element, ctx.canvas));
	pushAttachment(ctx.attachments, e, element, hostSceneId);
	pushRules(ctx.rules, e, element, hostSceneId);
	for (const k of e.keyframes ?? []) {
		const paths = k.path === "scale" ? ["transform.scaleX", "transform.scaleY"] : [agentMaskPath(element, k.path)];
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

/** A bounce from a keyframe to the next one (`bounceSegment`). Throws for a path that is not a number. */
function bounceAgentKeyframe<T extends TimelineElement>(element: T, k: Pick<PendingKeyframe, "propertyPath" | "time">): T {
	if (!element.animations?.[k.propertyPath]) return element;
	const target = resolveAnimationTarget({ element, path: k.propertyPath });
	const time = maxMediaTime({ a: ZERO_MEDIA_TIME, b: minMediaTime({ a: secs(k.time), b: element.duration }) });
	const animations = target && bounceSegment({ animations: element.animations, propertyPath: k.propertyPath, time, channelLayout: target.channelLayout, coerceValue: target.coerceValue });
	if (!animations) throw new Error(`bounce needs a number to animate, not ${k.propertyPath}`);
	return animations === element.animations ? element : { ...element, animations };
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

