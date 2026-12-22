// The transition op: a transition into a clip made of editable parts (a flash or dip shape, or the
// clip before continued on a track above, leaving as its kind says or mixed with the clip by the
// compositor: timeline/transition-types.ts).
import type { DraftContext, OpOf } from "./context";
import { LOCKED_TRANSITION_ERROR, lockedTransitionParts, withoutClipTransition } from "../clip-transition-parts";
import { easeAgentKeyframe, upsertAgentKeyframe } from "../compound-content";
import { agentEasingCurve, createAgentTrack, secs } from "../elements";
import { type ElementHit, getReachableScenes, orderedTracks } from "../scene-graph";
import { assertNotStale } from "../stale";
import { resolveAnimationPathValueAtTime } from "@/animation";
import { PRESET_PARAM, presetLayerAt, readPresetSettings } from "@/animation/presets";
import type { SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";
import { buildGraphicElement, isVisualElement } from "@/timeline/element-utils";
import { canHoldLastPicture, clipBeforeCut, clipTransitionOf, footageAfterEnd, heldFootage, MAX_TRANSITION_SECONDS, transitionPartsOf, transitionPartType } from "@/timeline/transition-link";
import { buildEffectParamPath } from "@/animation/effect-param-channel";
import { effectsAt } from "@/effects/at-time";
import { masksAt } from "@/masks/at-time";
import {
	isContinuationType, isMixType, LEAVING, MIX_CURVE_PARAM, MIX_SETTINGS, MIX_TYPES, mixSettingError, mixSettingParam,
	type MixSettings, type MixType, SLIDE_IN, TRANSITION_TYPES, type TransitionType, writeMixCurve,
} from "@/timeline/transition-types";
import { generateUUID } from "@/utils/id";
import { clipSpeed } from "@/retime/curve";
import { TICKS_PER_SECOND, type MediaTime } from "@/wasm";

export { TRANSITION_TYPES, type TransitionType };

/** Takes the transition into the matched clip off: not one the person locked, or changed since `basedOn`. Returns how many parts it had. */
function removeTransition(ctx: DraftContext, { sceneId, element }: ElementHit): number {
	const { base, now } = ctx;
	const { tracks } = ctx.sceneOf(sceneId);
	const parts = transitionPartsOf({ tracks, elementId: element.id });
	if (parts.length === 0) return 0;
	if (lockedTransitionParts({ tracks, elementId: element.id }) > 0) throw new Error(LOCKED_TRANSITION_ERROR);
	for (const part of parts) assertNotStale({ base, now, sceneId, element: part.element, fields: "all", scenes: ctx.list });
	ctx.editTracks(sceneId, (edited) => {
		Object.assign(edited, withoutClipTransition({ tracks: edited, elementId: element.id, canvas: ctx.canvas }));
	}, { noRipple: true });
	ctx.touched.push({ sceneId, elementId: element.id });
	return parts.length;
}

/**
 * The op with what it leaves out taken from the transition it replaces: the kind, the length and the
 * curve, and for the same kind its settings or colour too.
 */
function filledFrom(op: OpOf<"transition">, own: ReturnType<typeof clipTransitionOf>): OpOf<"transition"> {
	if (!own) return op;
	const type = op.type ?? own.type;
	const same = type === own.type;
	const given = op.params;
	return {
		...op, type,
		duration: op.duration ?? Math.min(MAX_TRANSITION_SECONDS, own.duration),
		easing: op.easing ?? own.easing,
		...(same && own.color && op.color === undefined && { color: own.color }),
		// Params that are no object are left for the check to refuse.
		...(same && own.params && (given === undefined || isPlainObject(given)) && { params: { ...own.params, ...given } }),
	};
}

const isPlainObject = (value: unknown) => typeof value === "object" && value !== null && !Array.isArray(value);

export function transitionOp(ctx: DraftContext, given: OpOf<"transition">, result: any): void {
	const { rootSceneId, canvas, fps, base, now, touched, sceneOf, editTracks, find, address } = ctx;
	let hit = find(given.match);
	if (hit.sceneId !== rootSceneId) throw new Error("transitions work on the root timeline");
	if (given.replace !== undefined && typeof given.replace !== "boolean") throw new Error("transition replace must be true or false");
	if (given.type === "none") {
		result.type = "none";
		result.removed = removeTransition(ctx, hit);
		return;
	}
	let op = given;
	if (given.replace) {
		op = filledFrom(given, clipTransitionOf({ tracks: sceneOf(hit.sceneId).tracks, elementId: hit.element.id }));
		if (op.type === undefined) throw new Error(`transition: ${hit.element.name} has no transition to change (give a type to add one)`);
		// The clip as it is without the old one (a slide moved it in).
		if (removeTransition(ctx, hit) > 0) hit = find(given.match);
	}
	const type = op.type as TransitionType;
	if (!TRANSITION_TYPES.includes(type)) throw new Error(`transition type must be one of ${TRANSITION_TYPES.join(", ")}, none`);
	const wanted = op.duration ?? 0.5;
	if (typeof wanted !== "number" || !Number.isFinite(wanted) || wanted <= 0 || wanted > MAX_TRANSITION_SECONDS) throw new Error(`transition duration must be above 0 and at most ${MAX_TRANSITION_SECONDS} seconds`);
	// Checked before anything changes (an unknown easing fails the op).
	const curve = agentEasingCurve(op.easing);
	const mixSettings = isMixType(type) ? checkMixSettings(type, op.params) : undefined;
	if (!isMixType(type) && op.params !== undefined) throw new Error(`transition params are for ${MIX_TYPES.join(", ")} (use color for flash and dip)`);
	/** The fade, slide or other move that starts at `time` (seconds from the element's start) takes the op's easing. */
	const ease = <T extends TimelineElement>(element: T, propertyPath: string, time: number): T =>
		op.easing === undefined ? element : easeAgentKeyframe(element, { propertyPath, time, easing: op.easing });
	const frameTicks = (TICKS_PER_SECOND * fps.denominator) / fps.numerator;
	const wholeFrames = (ticks: number) => Math.floor(ticks / frameTicks + 1e-9) * frameTicks;
	const incoming = hit.element;
	const cut = incoming.startTime;
	const lane = hit.track;
	if ("hidden" in lane && lane.hidden) throw new Error("transition: the source is on a hidden track");
	if ("hidden" in incoming && incoming.hidden) throw new Error("transition: the incoming clip is a hidden clip");
	const partAgentId = `${incoming.agentId ?? incoming.id}~${type}`;
	const partExists = getReachableScenes(ctx.list, rootSceneId).some((scene) =>
		orderedTracks(scene.tracks).some((track) => track.elements.some((element) => element.agentId === partAgentId)),
	);
	if (partExists) throw new Error(`transition: part ${partAgentId} already exists (replace:true changes it)`);
	// One continuation per clip: two would each draw the clip before over the cut.
	if (isContinuationType(type)) {
		const other = orderedTracks(sceneOf(hit.sceneId).tracks).flatMap((track): TimelineElement[] => track.elements)
			.map((element) => (element.transitionOf === incoming.id ? transitionPartType(element) : undefined))
			.find(isContinuationType);
		if (other) throw new Error(`transition: ${incoming.name} already has a ${other} transition (replace:true changes it)`);
	}
	const tracksNow = sceneOf(hit.sceneId).tracks;
	// The overlay position just above the clip's track (overlay index 0 = topmost).
	const laneIndex = lane.id === tracksNow.main.id ? tracksNow.overlay.length : tracksNow.overlay.findIndex((t) => t.id === lane.id);
	if (laneIndex < 0) throw new Error("transitions are for clips on video and overlay tracks");
	// Never longer than the clip it leads into (it would cover the next edit).
	const asked = Math.round(Math.max(2 * frameTicks, Math.round(secs(wanted) / frameTicks) * frameTicks));
	let duration = Math.round(Math.min(asked, wholeFrames(incoming.duration)));
	if (duration < 2 * frameTicks) throw new Error(`transition: ${incoming.name} is shorter than two frames`);
	// Shorter than asked: the clip it leads into, or the footage the clip before has left, was shorter.
	let shortened = duration < asked;
	let held = false;
	const seconds = (ticks: number) => ticks / TICKS_PER_SECOND;
	/**
	 * Puts a generated part on a track of `type` named `name` just above the clip's track: the track
	 * there is reused when it is that kind, visible, unlocked, free at that time and, for video, muted
	 * (or not muted, for a part that plays sound), else a new one is made there.
	 */
	const placeAbove = (tracks: SceneTracks, name: string, trackType: "video" | "graphic" | "text", element: TimelineElement, { sound = false } = {}) => {
		const above = tracks.overlay[laneIndex - 1] as (TimelineTrack & { hidden?: boolean; muted?: boolean; locked?: boolean }) | undefined;
		const from = element.startTime;
		const to = element.startTime + element.duration;
		const fits = !!above && above.name === name && above.type === trackType && !above.hidden && !above.locked && (trackType !== "video" || (above.muted === false) === sound)
			&& !above.elements.some((e) => e.startTime < to && e.startTime + e.duration > from);
		if (fits) (above!.elements as TimelineElement[]).push(element);
		else tracks.overlay.splice(laneIndex, 0, { ...createAgentTrack(trackType, name, { muted: !sound }), elements: [element] });
	};
	if (!isContinuationType(type)) {
		const color = op.color ?? (type === "flash" ? "#ffffff" : "#000000");
		if (typeof color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(color)) throw new Error("transition color must be like #ffffff");
		// Centred on the cut, on whole frames: of an odd number of frames the extra one comes before
		// the cut. At the start of the timeline only the part after the cut is left.
		const from = wholeFrames(cut - duration / 2);
		const start = Math.max(0, from);
		const length = Math.round(Math.max(frameTicks, from + duration - start));
		const base = Math.min(canvas.width, canvas.height);
		let shape = {
			...buildGraphicElement({ definitionId: "rectangle", name: type === "flash" ? "Flash" : "Dip", startTime: start as MediaTime, params: { fill: color, strokeWidth: 0, cornerRadius: 0, "transform.scaleX": canvas.width / base, "transform.scaleY": canvas.height / base } }),
			id: generateUUID(), agentId: partAgentId, transitionOf: incoming.id, duration: length as MediaTime, trimStart: 0 as MediaTime, trimEnd: 0 as MediaTime,
		} as TimelineElement;
		const peak = seconds(cut - start);
		// At the very start of the timeline it starts at full strength (a peak at 0 and a fade after it).
		if (peak > 0) shape = upsertAgentKeyframe(shape, { propertyPath: "opacity", time: 0, value: 0 }, { strict: true });
		shape = upsertAgentKeyframe(shape, { propertyPath: "opacity", time: peak, value: 1 }, { strict: true });
		shape = upsertAgentKeyframe(shape, { propertyPath: "opacity", time: seconds(length), value: 0 }, { strict: true });
		if (peak > 0) shape = ease(shape, "opacity", 0);
		shape = ease(shape, "opacity", peak);
		editTracks(hit.sceneId, (tracks) => placeAbove(tracks, "Transition flashes", "graphic", shape), { noRipple: true });
		touched.push({ sceneId: hit.sceneId, elementId: shape.id });
		address(result, "element", hit.sceneId, shape.id);
		duration = length;
	} else {
		// The clip that shows at the cut and ends there (of overlapping ones, the one drawn on top), and
		// its footage after its end.
		const previous = clipBeforeCut({ track: lane, element: incoming, frameTicks });
		if (!previous) throw new Error("transition: no clip ends where this one starts on its track");
		const speed = clipSpeed(previous);
		const playedSource = speed.sourceAt(previous.duration);
		const footage = footageAfterEnd(previous, ctx.list);
		// A video whose footage runs out goes on with its last picture, without its sound.
		const hold = footage < duration && canHoldLastPicture(previous);
		if (!hold) duration = Math.min(duration, wholeFrames(footage));
		if (duration < 2 * frameTicks) throw new Error(`transition: ${previous.name} has no footage after its end to continue (use flash or dip)`);
		shortened = duration < asked;
		held = hold;
		// The continuation starts as the clip ended: its animated values at its last frame become the
		// copy's own (no jump at the cut); its keyframes stay with the clip.
		// The clip's last drawn frame.
		const lastFrame = Math.max(0, previous.duration - frameTicks);
		const at = (path: string, fallback: number) => resolveAnimationPathValueAtTime({ animations: previous.animations, propertyPath: path, localTime: lastFrame, fallbackValue: fallback });
		const param = (key: string, fallback: number) => (typeof previous.params?.[key] === "number" ? (previous.params[key] as number) : fallback);
		// Its animation presets as drawn on that frame too (an out preset may have faded or moved it).
		const shown = presetLayerAt(readPresetSettings(previous.params), lastFrame, previous.duration, canvas.height);
		// The clip before keeps playing its own sound under the continuation, fading out over it: a video
		// clip with its source audio on, not muted, on a track that is not muted, and not fading out itself.
		const sound = !hold && previous.type === "video" && (previous as { isSourceAudioEnabled?: boolean }).isSourceAudioEnabled !== false
			&& previous.params?.muted !== true && (lane as { muted?: boolean }).muted !== true
			&& !(typeof previous.params?.fadeOut === "number" && previous.params.fadeOut > 0);
		// Text going out a letter or word at a time has (all but) gone at the cut: its continuation stays
		// hidden. A typewriter going out carries its typed share over, in the text's own param.
		const ended: Record<string, number> = {
			opacity: shown.letters?.leaving ? 0 : at("opacity", param("opacity", 1)) * shown.opacity,
			...(shown.typed < 1 ? { typewriter: Math.min(at("typewriter", param("typewriter", 1)), shown.typed) } : {}),
			"transform.positionX": at("transform.positionX", param("transform.positionX", 0)),
			"transform.positionY": at("transform.positionY", param("transform.positionY", 0)) + shown.offsetY,
			"transform.scaleX": at("transform.scaleX", param("transform.scaleX", 1)) * shown.scale,
			"transform.scaleY": at("transform.scaleY", param("transform.scaleY", 1)) * shown.scale,
			"transform.rotate": at("transform.rotate", param("transform.rotate", 0)) + shown.rotate,
		};
		let tail: TimelineElement = {
			...previous,
			humanFields: undefined,
			id: generateUUID(),
			agentId: partAgentId,
			transitionOf: incoming.id,
			transitionFrom: previous.id,
			name: `${previous.name} (${type})`,
			startTime: cut as MediaTime,
			duration: Math.round(duration) as MediaTime,
			trimStart: Math.round(previous.trimStart + playedSource) as MediaTime,
			trimEnd: Math.max(0, Math.round(previous.trimEnd - (speed.sourceAt(previous.duration + duration) - playedSource))) as MediaTime,
			...(hold && heldFootage({
				clip: previous, from: previous.trimStart + playedSource, to: previous.sourceDuration ?? previous.trimStart + playedSource + previous.trimEnd, duration,
			})),
			params: {
				// A setting of a mixed kind the clip before carried (copied from a part) is not this part's.
				...withoutMixParams(previous.params), ...ended,
				...(mixSettings ? mixParams(mixSettings, curve) : {}),
				// Its volume as it ended (keyframes stay with the clip), fading out over the whole part.
				...(sound ? { volume: at("volume", param("volume", 0)) } : {}),
				fadeIn: 0, fadeOut: sound ? duration / TICKS_PER_SECOND : 0,
				[PRESET_PARAM.in]: "none", [PRESET_PARAM.out]: "none",
				// Nothing is typed in it: no typing cursor.
				...(previous.params?.typewriterCaret === true ? { typewriterCaret: false } : {}),
			},
			animations: undefined,
			// Its own effects and mask as they were on that frame too.
			...("effects" in previous && previous.effects ? { effects: effectsAt(previous.effects, previous.animations, lastFrame) } : {}),
			...("masks" in previous && previous.masks ? { masks: masksAt(previous.masks, previous.animations, lastFrame) } : {}),
			...(previous.type === "video" ? { isSourceAudioEnabled: sound } : {}),
		} as TimelineElement;
		const length = seconds(duration);
		/** A move over the whole part, from `from` to `to`, with the op's easing. */
		const move = (propertyPath: string, from: number, to: number) => {
			tail = upsertAgentKeyframe(tail, { propertyPath, time: 0, value: from }, { strict: true });
			tail = upsertAgentKeyframe(tail, { propertyPath, time: length, value: to }, { strict: true });
			tail = ease(tail, propertyPath, 0);
		};
		const leaving = LEAVING[type];
		// A blur is an effect, which only a visual clip has (not a compound clip).
		if (leaving.blur !== undefined && !isVisualElement(tail)) throw new Error(`transition: ${previous.name} cannot blur (use another kind)`);
		if (leaving.opacity !== undefined) move("opacity", ended.opacity, ended.opacity * leaving.opacity);
		if (leaving.x) move("transform.positionX", ended["transform.positionX"], ended["transform.positionX"] + leaving.x(canvas));
		if (leaving.y) move("transform.positionY", ended["transform.positionY"], ended["transform.positionY"] + leaving.y(canvas));
		if (leaving.scale !== undefined) {
			move("transform.scaleX", ended["transform.scaleX"], ended["transform.scaleX"] * leaving.scale);
			move("transform.scaleY", ended["transform.scaleY"], ended["transform.scaleY"] * leaving.scale);
		}
		if (leaving.rotate !== undefined) move("transform.rotate", ended["transform.rotate"], ended["transform.rotate"] + leaving.rotate);
		if (leaving.blur !== undefined) {
			// A Blur effect of its own, after the clip's effects, growing from none.
			const blur = { id: generateUUID(), type: "blur", params: { intensity: 0 }, enabled: true };
			tail = { ...tail, effects: [...((tail as { effects?: unknown[] }).effects ?? []), blur] } as TimelineElement;
			move(buildEffectParamPath({ effectId: blur.id, paramKey: "intensity" }), 0, leaving.blur);
		}
		// The copy goes on a track of its kind (a title on a text track, a shape on a graphic track).
		const trackType = previous.type === "text" ? "text" : previous.type === "graphic" || previous.type === "sticker" ? "graphic" : "video";
		// A slide (or whip) also moves the clip itself in from the other side: not over keyframes the user set.
		const slideIn = SLIDE_IN[type];
		if (slideIn) assertNotStale({ base, now, sceneId: hit.sceneId, element: incoming, fields: ["keyframes"], scenes: ctx.list });
		editTracks(hit.sceneId, (tracks) => {
			placeAbove(tracks, "Transitions", trackType, tail, { sound });
			if (slideIn) {
				const track = orderedTracks(tracks).find((t) => t.id === lane.id) as any;
				const index = track.elements.findIndex((e: TimelineElement) => e.id === incoming.id);
				let moving = track.elements[index] as TimelineElement;
				if ((moving.animations as Record<string, unknown> | undefined)?.[slideIn.path]) throw new Error(`transition: ${moving.name} already animates its position (${type} would replace it)`);
				const at = typeof moving.params?.[slideIn.path] === "number" ? (moving.params[slideIn.path] as number) : 0;
				moving = upsertAgentKeyframe(moving, { propertyPath: slideIn.path, time: 0, value: at + slideIn.from(canvas) }, { strict: true });
				moving = upsertAgentKeyframe(moving, { propertyPath: slideIn.path, time: length, value: at }, { strict: true });
				moving = ease(moving, slideIn.path, 0);
				track.elements[index] = moving;
			}
		}, { noRipple: true });
		touched.push({ sceneId: hit.sceneId, elementId: tail.id });
		if (slideIn) touched.push({ sceneId: hit.sceneId, elementId: incoming.id });
		address(result, "element", hit.sceneId, tail.id);
	}
	result.type = type;
	result.duration = duration / TICKS_PER_SECOND;
	if (shortened) result.shortened = true;
	if (held) result.held = true;
	if (mixSettings) result.params = mixSettings;
}

/** The op's `params` for a mixed kind with the defaults filled in, or the error naming what is wrong. */
function checkMixSettings(type: MixType, given: unknown): MixSettings {
	const settings = MIX_SETTINGS[type];
	if (given !== undefined && (typeof given !== "object" || given === null || Array.isArray(given))) throw new Error("transition params must be an object");
	const values = (given ?? {}) as Record<string, unknown>;
	for (const key of Object.keys(values)) {
		if (!settings.some((setting) => setting.key === key)) {
			throw new Error(settings.length === 0 ? `${type} has no settings` : `${type} has no setting ${key} (its settings: ${settings.map((setting) => setting.key).join(", ")})`);
		}
	}
	const checked: MixSettings = {};
	for (const setting of settings) {
		const value = values[setting.key] ?? setting.default;
		const error = mixSettingError(type, setting, value);
		if (error) throw new Error(`transition: ${error}`);
		checked[setting.key] = value as string | number;
	}
	return checked;
}

/** A mixed part's params for its settings and curve. */
const mixParams = (settings: MixSettings, curve: [number, number, number, number] | null) => ({
	...Object.fromEntries(Object.entries(settings).map(([key, value]) => [mixSettingParam(key), value])),
	[MIX_CURVE_PARAM]: writeMixCurve(curve),
});

/** The params without those of a mixed part (`transition.<key>`). */
const withoutMixParams = (params: TimelineElement["params"] | undefined) =>
	params && Object.keys(params).some((key) => key.startsWith("transition."))
		? Object.fromEntries(Object.entries(params).filter(([key]) => !key.startsWith("transition.")))
		: params;
