// Agent elements (bundle/draft) -> native OpenCut timeline elements.
import type { AgentAttachTo, PendingAttachment } from "./attach";
import type { AgentPlace } from "./place";
import { type AgentRules, type PendingRules, pushRules } from "./rules";
import { type AgentMotion, type PendingMotions, pushMotions } from "./motions";
import { agentKeyframeValue } from "./keyframe-value";
import { checkPresetParams } from "@/animation/presets";
import { animateAgentElement } from "./animate";
import { buildElementFromMedia, buildEffectElement, buildGraphicElement, buildTextElement } from "@/timeline/element-utils";
import { fitNewTextToCanvas } from "@/text/fit-new-text";
import { mediaTimeFromSeconds, TICKS_PER_SECOND, ZERO_MEDIA_TIME } from "@/wasm";
import { getGraphicDefinition } from "@/graphics";
import type { ParamValues } from "@/params";
import { startPlace } from "@/space3d/lights";
import { generateUUID } from "@/utils/id";
import type { SfxFile, SfxSource } from "@/sounds/sfx-types";
import type { MusicFile, MusicSource } from "@/sounds/music-types";
import { buildAgentCaption, type AgentCaption } from "./captions";
import { shownMediaSize } from "@/media/picture-box";
import { type SourceWord } from "@/media/words";
import { type AgentMask, agentMaskPath, buildAgentMasks, maskedSize } from "./masks";
import { type AgentEffect, agentEffectPath, applyAgentEffects, checkAdjustmentLayer, checkNoEffectParams, layerSettings } from "./effects";
import { LUT_EFFECT } from "@/effects/definitions/lut";
import { type SpeedCurve, speedCurve } from "@/retime/curve";
import { type AgentSpeed, agentRetime } from "./speed";
import { paramWarnings } from "./added-fields";

/**
 * A file under AGENT_FILES_ROOT (`path`), a section of an online video (`url` + `start`/`end` or `duration`,
 * fetched with POST /api/agent/retrieve into `retrieved/`; `audioOnly` keeps only the sound), or a sound
 * effect found by name (`sfx`, best match in the library folders, then myinstants, then Openverse, or only `sfxSources`).
 */
export type AgentAsset = {
	path?: string; url?: string; start?: number | string; end?: number | string; duration?: number | string;
	height?: number; audioOnly?: boolean; sfx?: string; sfxSources?: SfxSource[];
	/** A song by name (best match in the music folders, then online, then Openverse), or only `musicSources`. */
	music?: string; musicSources?: MusicSource[];
	/** `lut`: a `.cube` file, for the `lut` effect only. */
	type: "image" | "video" | "audio" | "model" | "lut"; name: string;
	/** Spoken words of the file (source seconds), kept with the media for cuts that never chop a word. */
	words?: SourceWord[];
};
/** Time in seconds relative to the element; `interpolation` of the segment that starts at this key. */
/**
 * The curve from a keyframe to the next one: a CSS-like name or `[x1, y1, x2, y2]` of a `cubic-bezier`
 * (x within 0..1; y may leave 0..1 for an overshoot, as `out-back` does). `bounce` (keyframes only) is no
 * single curve: it adds keyframes between the two (see `bounceAgentKeyframe`).
 */
export type AgentEasing = "linear" | "ease" | "ease-in" | "ease-out" | "ease-in-out" | "out-back" | "bounce" | [number, number, number, number];
export type AgentKeyframe = { path: string; time: number; value: number | string; interpolation?: "linear" | "hold" | "bezier"; easing?: AgentEasing };

const EASINGS: Record<Exclude<AgentEasing, "linear" | "bounce" | readonly number[]>, [number, number, number, number]> = {
	ease: [0.25, 0.1, 0.25, 1],
	"ease-in": [0.42, 0, 1, 1],
	"ease-out": [0, 0, 0.58, 1],
	"ease-in-out": [0.42, 0, 0.58, 1],
	"out-back": [0.34, 1.56, 0.64, 1],
};

/** The cubic-bezier of an easing (null for linear); throws for one that is not valid. */
export function agentEasingCurve(easing: unknown): [number, number, number, number] | null {
	if (easing === undefined || easing === "linear") return null;
	if (typeof easing === "string" && Object.hasOwn(EASINGS, easing)) return EASINGS[easing as keyof typeof EASINGS];
	if (easing === "bounce") throw new Error("bounce works on keyframes only: use linear, ease, ease-in, ease-out, ease-in-out, out-back, or [x1, y1, x2, y2]");
	if (Array.isArray(easing) && easing.length === 4 && easing.every((n) => typeof n === "number" && Number.isFinite(n)) &&
		easing[0] >= 0 && easing[0] <= 1 && easing[2] >= 0 && easing[2] <= 1) {
		return easing as [number, number, number, number];
	}
	throw new Error(`invalid easing ${JSON.stringify(easing)}: use linear, ease, ease-in, ease-out, ease-in-out, out-back, bounce (keyframes only), or [x1, y1, x2, y2] with x1 and x2 within 0..1`);
}
export type AgentElement = {
	agent_id?: string; name: string; start: number; duration: number; trimStart?: number;
	/** Instead of `start`, in a top-level add: the words said on the timeline as it starts (see draft-ops/heard). */
	when?: string;
	/** Video only: play the video's own sound (off by default). */
	sourceAudio?: boolean;
	asset?: string | AgentAsset;
	/** An existing media id of the project, used instead of `asset` (nothing is imported). */
	mediaId?: string;
	/** `"words"`: a start or end inside a spoken word of the media moves out of it (see word-cuts). */
	cut?: "words";
	/** Starts the clip where this word of its media starts / ends it where this word ends (see word-cuts). */
	startAtWord?: import("@/timeline/word-cuts").WordRef; endAfterWord?: import("@/timeline/word-cuts").WordRef;
	model3d?: { params?: ParamValues }; effect?: string; effectParams?: Record<string, unknown>;
	graphic?: { definitionId: string; params?: ParamValues }; icon?: { name: string; color?: string; svg?: string }; text?: string; group?: string;
	params?: ParamValues; size?: [number, number];
	caption?: AgentCaption;
	keyframes?: AgentKeyframe[];
	/** What its properties do by themselves, by path: loop, sway, wiggle or spring (see agent/rules). */
	rules?: AgentRules;
	/** 3D characters: ready-made motions, one after another on top of `keyframes` (see agent/motions). */
	motions?: AgentMotion[];
	/** In and out animation presets (see agent/animate). */
	animate?: import("./animate").AgentAnimate;
	/**
	 * Video and audio: plays the source at this rate (1.5 = 1.5 times as fast). `duration` stays what plays
	 * on the timeline, so the clip shows `duration * speed` seconds of its source from `trimStart`.
	 * A list of points makes a speed ramp (see AgentSpeedPoint).
	 */
	speed?: AgentSpeed["speed"];
	/** With `speed`: the sound keeps its pitch. */
	maintainPitch?: boolean;
	/** With a speed ramp: silent where it does not play at normal speed. */
	muteRamp?: boolean;
	/** Clips with a picture, text and compound clips too: each a shape and its params over the shape's defaults, and what it does to what the ones before it leave. See agent/masks. */
	masks?: AgentMask[];
	/** Video, image, text and graphic clips: the clip's own effects, the first applied first (see agent/effects). `effect` instead makes an adjustment layer. */
	effects?: AgentEffect[];
	/** Makes this element a compound clip holding these nested tracks (times relative to the clip's content). */
	compound?: AgentCompoundContent;
	/** A draft `add` of a caption or text: the agent_id or id of the voice clip whose words it shows, which it then follows. */
	captionOf?: string;
	/** Clips with a place in the picture: the clip of the same timeline this one goes, turns and grows with (see agent/attach). */
	attachTo?: AgentAttachTo;
	/** The same clips: a point of this one lands on a point of another clip, which it then follows, or of the frame (see agent/place). */
	place?: AgentPlace;
};
export type AgentTrackType = "video" | "audio" | "effect" | "graphic" | "text";
/** Where an element goes: a track by name (Main/Utama alias), created at `index` (0 = topmost overlay) if missing. */
export type AgentTrackRef = { name: string; type?: AgentTrackType; index?: number; id?: string };
export type AgentSpace = "3d" | "flat";
/** Whether a compound's content is a 3D scene, as the scene stores it. */
export function agentSpace(space: unknown, label: string): "3d" | undefined {
	if (space !== undefined && space !== "3d" && space !== "flat") throw new Error(`space must be "3d" or "flat" (${label})`);
	return space === "3d" ? "3d" : undefined;
}
/**
 * Nested tracks of a compound clip, bundle style (`main`, `overlay` with index 0 = topmost, `audio`)
 * and/or draft style (`elements`, each with its own `track`, placed like a draft `add`).
 */
export type AgentCompoundContent = {
	/** "3d" makes it a 3D scene: its clips stand in one space, seen by its camera (see space3d/). Unset: flat layers. */
	space?: AgentSpace;
	main?: AgentElement[];
	overlay?: { name: string; type: "video" | "effect" | "graphic" | "text"; elements: AgentElement[] }[];
	audio?: AgentElement[];
	elements?: (AgentElement & { track: AgentTrackRef })[];
};
export type LoadedMedia = { id: string; type: AgentAsset["type"]; name?: string; width?: number; height?: number; duration?: number; hasAudio?: boolean; words?: SourceWord[]; retrieved?: RetrievedAsset; sfx?: SfxFile; music?: MusicFile };
/** What the retrieve endpoint fetched for a `url` asset: its file under AGENT_FILES_ROOT and its source. */
export type RetrievedAsset = { path: string; name: string; source: { link: string; title?: string; uploader?: string; start: number; end: number } };

/** Identity of an asset within one draft or bundle, so the same file or section is loaded once. */
export function assetKey(asset: AgentAsset): string {
	if (asset.path) return asset.path;
	if (asset.sfx !== undefined && !asset.url) return JSON.stringify(["sfx", asset.sfx, asset.sfxSources]);
	if (asset.music !== undefined && !asset.url) return JSON.stringify(["music", asset.music, asset.musicSources]);
	return JSON.stringify([asset.url, asset.start, asset.end, asset.duration, asset.height, asset.audioOnly]);
}

/** Keyframe to add once the element is placed; time in seconds, relative to the element. */
export type PendingKeyframe = { sceneId?: string; trackId: string; elementId: string; propertyPath: string; time: number; value: number | string; interpolation?: AgentKeyframe["interpolation"]; easing?: AgentEasing };

export const secs = (seconds: number) => mediaTimeFromSeconds({ seconds });

/** Track type an element goes on when the draft or bundle does not say. */
export function inferTrackType(e: AgentElement, media?: LoadedMedia): AgentTrackType {
	if (e.caption) return "text";
	return media?.type === "audio" ? "audio" : e.effect ? "effect" : (e.graphic || e.icon) ? "graphic" : e.text !== undefined ? "text" : "video";
}

/** Empty agent track. It is not muted: each clip says itself whether its own sound plays (`sourceAudio`). */
export function createAgentTrack(type: AgentTrackType, name: string, { muted = false }: { muted?: boolean } = {}): any {
	if (type === "audio") return { id: generateUUID(), name, type, muted: false, elements: [] };
	if (type === "effect") return { id: generateUUID(), name, type, hidden: false, elements: [] };
	if (type === "graphic" || type === "text") return { id: generateUUID(), name, type, hidden: false, elements: [] };
	return { id: generateUUID(), name, type, muted, hidden: false, elements: [] };
}

/** Keeps the `attachTo` and `place` of a clip just built, for attachAgentClips. */
export function pushAttachment(attachments: PendingAttachment[], e: AgentElement, { id }: { id: string }, sceneId = ""): void {
	// A clip that is new follows nothing yet.
	const attachTo = e.attachTo ?? undefined;
	if (attachTo !== undefined || e.place !== undefined) attachments.push({ sceneId, elementId: id, ...(attachTo !== undefined && { attachTo }), ...(e.place !== undefined && { place: e.place }), label: e.agent_id ?? e.name });
}

/**
 * Build an OpenCut element (not a compound clip; see buildAgentNode). Keyframes are collected in
 * `keyframes`, tagged with `sceneId` when given.
 */
export function buildAgentElement(args: {
	e: AgentElement; media?: LoadedMedia; trackId: string; sceneId?: string; canvas: { width: number; height: number }; keyframes: PendingKeyframe[];
	/** The type of the track it goes on: a video file on an audio track becomes that file's sound (#1153). */
	trackType?: AgentTrackType;
	/** Takes the `attachTo`s, which wait until every clip they can name is placed. */
	attachments: PendingAttachment[];
	/** Takes the `rules`, which wait until the keyframes are in. */
	rules: PendingRules[];
	/** Takes the `motions`, which wait until the keyframes are in and the voices they follow are placed. */
	motions: PendingMotions[];
	/** Takes what is wrong with its params but does not stop it. */
	warnings?: string[];
}): any {
	const firstKey = args.keyframes.length;
	let element = buildAgentElementOnly(args);
	args.warnings?.push(...[args.e.graphic?.params, args.e.model3d?.params, args.e.params].flatMap((given) => paramWarnings(element, given, args.e.agent_id ?? args.e.name)));
	pushAttachment(args.attachments, args.e, element, args.sceneId);
	pushRules(args.rules, args.e, element, args.sceneId);
	pushMotions(args.motions, args.e, element, args.sceneId);
	// Animation presets written as raw params are checked like `animate`.
	checkPresetParams(element, args.e.params);
	checkNoEffectParams(args.e.params, args.e.agent_id ?? args.e.name);
	if (args.e.masks !== undefined) {
		element.masks = buildAgentMasks(args.e, element, maskedSize(element, args.canvas, args.media));
	}
	if (args.e.effects !== undefined) element = applyAgentEffects(element, args.e.effects, { mode: "replace", label: args.e.agent_id ?? args.e.name, fresh: true });
	// Keys on an effect or a mask name it by type: its id exists only now.
	for (const key of args.keyframes.slice(firstKey)) {
		if (key.elementId === element.id) key.propertyPath = agentMaskPath(element, agentEffectPath(element, key.propertyPath));
	}
	return args.e.animate === undefined ? element : animateAgentElement(element, args.e.animate);
}

/** A time given as text, such as "3": every check and sum after this takes a number. */
export function checkSeconds(e: { agent_id?: string; name?: string; start?: unknown; duration?: unknown; trimStart?: unknown }): void {
	for (const key of ["start", "duration", "trimStart"] as const) {
		const value = e[key];
		if (value != null && typeof value !== "number") throw new Error(`${key} is a number of seconds, such as 3 or 2.5, not ${JSON.stringify(value)} (${e.agent_id ?? e.name})`);
	}
}

/**
 * An added clip that asks for more than its file has: it plays to the end and then stands still or is silent. Told,
 * not refused: a last picture held for a moment can be meant. Nothing left to play at all is refused.
 */
function pastItsEnd({ e, type, length, trimStart, duration, speed }: { e: AgentElement; type: string; length: number; trimStart: number; duration: number; speed: SpeedCurve }): string[] {
	const label = e.agent_id ?? e.name;
	const round = (seconds: number) => Math.floor(seconds * 1000) / 1000;
	if (trimStart >= length) throw new Error(`trimStart ${trimStart} s is past the end of the file, which lasts ${round(length)} s (${label})`);
	if (trimStart + speed.sourceAt(duration) - length <= 0.1) return [];
	const fits = round(speed.clipAt(length - trimStart));
	return [`${label} plays for ${round(duration)} s, but its file has only ${fits} s from there: after that ${type === "video" ? "its last picture stands still" : "it is silent"}. Unless that is meant, ${e.agent_id ? `send {"op":"set","match":{"agentId":${JSON.stringify(e.agent_id)}},"duration":${fits}}` : `set its duration to ${fits}`}`];
}

/** What an added clip cannot do without: where it starts, and how long it lasts when no file says so. */
function checkPlaced(e: AgentElement, needs: readonly ("start" | "duration")[]): void {
	const missing = needs.filter((key) => e[key] == null);
	if (missing.length) throw new Error(`${e.agent_id ?? e.name}: give ${missing.map((key) => (key === "start" ? "start, the second of the timeline it begins at" : "duration in seconds, such as 3")).join(", and ")}`);
}

export function checkAgentTrim(e: { agent_id?: string; name?: string; trimStart?: number | null }): void {
	checkSeconds(e);
	if (e.trimStart != null && !(e.trimStart >= 0 && Number.isFinite(e.trimStart))) throw new Error(`trimStart must be 0 or more for ${e.agent_id ?? e.name}`);
}

export function checkAgentDuration(e: { agent_id?: string; name?: string; duration?: number | null }): void {
	checkSeconds(e);
	if (e.duration != null && !(e.duration * TICKS_PER_SECOND > 0.5)) throw new Error(`duration must be above 0 (${e.agent_id ?? e.name})`);
}

// A text sized by the agent keeps its size; one left at the default starts inside the frame.
const isSizingPath = (path: string) => path === "fontSize" || path === "scale" || path.startsWith("transform.scale");
const fitsToFrame = (e: AgentElement) => !Object.keys(e.params ?? {}).some(isSizingPath) && !(e.keyframes ?? []).some((k) => isSizingPath(k.path));

/**
 * The font a new text is measured in when it is fitted to the frame, so it can come in first. A malformed
 * element gives none: building it fails, and its own op reports why.
 */
export function fittedTextFamily(e: AgentElement | undefined): string | undefined {
	try {
		if (!e || e.caption || e.effect || e.text === undefined || !fitsToFrame(e)) return undefined;
		const family = e.params?.fontFamily ?? buildTextElement({ raw: {}, startTime: ZERO_MEDIA_TIME }).params.fontFamily;
		return typeof family === "string" && family ? family : undefined;
	} catch {
		return undefined;
	}
}

/** The media id of the picture a graphic takes as its file (`asset` or `mediaId` beside `graphic`); throws for a graphic that takes none, or a file that is no picture. */
function graphicPicture(definition: { id: string; params: readonly { key: string; type: string }[] }, media: LoadedMedia, who: string): string {
	if (!definition.params.some(({ key, type }) => key === "mediaId" && type === "picture")) throw new Error(`${who}: a ${definition.id} graphic takes no file; only light3d (a 360° photo to light with) and ground3d (a picture of where it is wet) do`);
	if (media.type !== "image") throw new Error(`${who}: the file of a ${definition.id} is a picture (.hdr, .jpg or .png), not ${media.type} media`);
	return media.id;
}

function buildAgentElementOnly({ e, media, trackId, sceneId, canvas, keyframes: collected, trackType, warnings }: {
	e: AgentElement; media?: LoadedMedia; trackId: string; sceneId?: string; canvas: { width: number; height: number }; keyframes: PendingKeyframe[];
	trackType?: AgentTrackType; warnings?: string[];
}): any {
	checkAgentDuration(e);
	checkPlaced(e, e.caption || e.effect || e.text !== undefined || e.icon || e.graphic ? ["start", "duration"] : ["start"]);
	const keyframes = { push: (k: PendingKeyframe) => collected.push(sceneId ? { ...k, sceneId } : k) };
	if (e.caption) return buildAgentCaption({ e, trackId, sceneId, canvas, keyframes: collected, sized: !fitsToFrame(e) || Object.keys(e.caption.style ?? {}).some(isSizingPath) });
	if (e.effect) {
		checkAdjustmentLayer(e.effect, e.agent_id ?? e.name);
		const el: any = { ...buildEffectElement({ effectType: e.effect, startTime: secs(e.start), duration: secs(e.duration) }), id: generateUUID(), agentId: e.agent_id };
		el.name = e.name;
		const settings = Object.keys(el.params);
		el.params = { ...el.params, ...layerSettings(e.effect, e.effectParams ?? {}, e.agent_id ?? e.name) };
		if (e.effect === LUT_EFFECT && media) {
			if (media.type !== "lut") throw new Error(`the lut effect needs a .cube file, not ${media.type} media (${e.agent_id ?? e.name})`);
			el.params.mediaId = media.id;
		} else if (media?.type === "lut") throw new Error(`${e.agent_id ?? e.name}: only the ${LUT_EFFECT} effect takes a LUT file, not ${e.effect}`);
		// A setting of the effect animates as `params.<key>`, like a graphic's.
		for (const k of e.keyframes ?? []) {
			const propertyPath = settings.includes(k.path) ? `params.${k.path}` : k.path;
			keyframes.push({ trackId, elementId: el.id, propertyPath, time: k.time, interpolation: k.interpolation, easing: k.easing, value: agentKeyframeValue({ params: el.params, propertyPath, keyframe: k }) });
		}
		return el;
	}
	if (e.text !== undefined) {
		const el: any = { ...buildTextElement({ raw: { name: e.name, params: { content: e.text } }, startTime: secs(e.start) }), id: generateUUID(), agentId: e.agent_id, groupId: e.group, duration: secs(e.duration) };
		Object.assign(el.params, e.params ?? {});
		if (fitsToFrame(e)) {
			el.params = fitNewTextToCanvas({ element: el, canvas }).params;
		}
		for (const k of e.keyframes ?? []) {
			const paths = k.path === "scale" ? ["transform.scaleX", "transform.scaleY"] : [k.path];
			for (const propertyPath of paths) keyframes.push({ trackId, elementId: el.id, propertyPath, time: k.time, interpolation: k.interpolation, easing: k.easing, value: agentKeyframeValue({ params: el.params, propertyPath, keyframe: k }) });
		}
		return el;
	}
	if (e.icon) {
		if (!e.icon.svg) throw new Error("Icon not loaded: " + e.icon.name);
		e = { ...e, graphic: { definitionId: "icon", params: { iconName: e.icon.name, color: e.icon.color ?? "#ffffff", svg: e.icon.svg } } };
	}
	if (e.graphic) {
		const definition = getGraphicDefinition({ definitionId: e.graphic.definitionId });
		const el: any = { ...buildGraphicElement({ definitionId: e.graphic.definitionId, name: e.name, startTime: secs(e.start), params: e.graphic.params }), id: generateUUID(), agentId: e.agent_id, groupId: e.group, duration: secs(e.duration) };
		// A light or the ground of a 3D scene has a place of its own to start from.
		Object.assign(el.params, startPlace(definition.id, canvas), e.graphic.params);
		if (e.size) {
			const baseSize = Math.min(canvas.width, canvas.height);
			el.params["transform.scaleX"] = e.size[0] / baseSize;
			el.params["transform.scaleY"] = e.size[1] / baseSize;
		}
		Object.assign(el.params, e.params ?? {});
		// The picture a light or the ground of a 3D scene works with comes as the element's own file.
		if (media) el.params.mediaId = graphicPicture(definition, media, e.agent_id ?? e.name);
		for (const k of e.keyframes ?? []) {
			const paths = k.path === "scale" ? ["transform.scaleX", "transform.scaleY"] : [definition.params.some((p) => p.key === k.path) ? `params.${k.path}` : k.path];
			for (const propertyPath of paths) keyframes.push({ trackId, elementId: el.id, propertyPath, time: k.time, interpolation: k.interpolation, easing: k.easing, value: agentKeyframeValue({ params: el.params, propertyPath, keyframe: k }) });
		}
		return el;
	}
	if (e.model3d && media?.type !== "model") throw new Error("Model asset missing for " + (e.agent_id ?? e.name));
	if (!media) {
		const who = e.agent_id ?? e.name;
		if (e.asset || e.mediaId) throw new Error(`Asset missing for ${who}`);
		// Written as the project stores a text: {"type": "text", "params": {"content": "…"}}.
		if (trackType === "text" || typeof e.params?.content === "string") throw new Error(`${who}: a text clip takes its words as "text" (and a caption as "caption"), beside params`);
		throw new Error(`${who}: an element takes one of "asset", "mediaId", "text", "caption", "graphic", "icon", "effect" or "compound"`);
	}
	if (media.type === "lut") throw new Error(`${e.agent_id ?? e.name}: a LUT is no clip; give it to a clip in effects: [{"type":"lut","asset":{...}}], or to an adjustment layer with effect: "lut"`);
	checkAgentTrim(e);
	// A video file on an audio track is its sound: an audio clip of the file, as Extract audio makes one
	// (AGENT.md: "add an audio element with the same asset"). A video clip there would export silent.
	const sound = trackType === "audio" && media.type === "video";
	// hasAudio is false also for a soundtrack this browser cannot decode (the import said so): the export could not play it.
	if (sound && media.hasAudio === false) throw new Error(`${e.agent_id ?? e.name}: the video has no sound the editor can read (none, or a codec this browser cannot decode; convert its audio to AAC), so it cannot go on an audio track`);
	const type = sound ? "audio" : media.type;
	const retime = agentRetime(e, type);
	const trimStart = e.trimStart ?? 0;
	const speed = speedCurve({ retime, trimStart, unit: TICKS_PER_SECOND });
	// Without a duration, audio and video play to the end of the media (e.g. a sound effect found by name).
	const duration = typeof e.duration === "number" && e.duration > 0 ? e.duration : media.duration ? speed.clipAt(Math.max(0.01, media.duration - trimStart)) : 5;
	const el: any = { ...buildElementFromMedia({ mediaId: media.id, mediaType: type === "model" ? "image" : type, name: e.name, duration: secs(duration), startTime: secs(e.start) }), id: generateUUID(), agentId: e.agent_id, groupId: e.group };
	if ((type === "video" || type === "audio") && media.duration) warnings?.push(...pastItsEnd({ e, type, length: media.duration, trimStart, duration, speed }));
	if (e.model3d) Object.assign(el.params, e.model3d.params ?? {});
	if (media.type !== "image" && media.duration) {
		el.sourceDuration = secs(media.duration);
		el.trimStart = secs(trimStart);
		// At another speed the clip shows more or less of its source than its duration.
		el.trimEnd = secs(Math.max(0, media.duration - trimStart - speed.sourceAt(duration)));
	} else if (media.type === "image" && media.duration) {
		// A Lottie (a picture with a length) starts trimStart into its animation and loops past its end.
		el.trimStart = secs(trimStart);
	}
	if (retime) el.retime = retime;
	// A video's own sound is off unless asked for: clips usually bring their sound as separate audio elements.
	if (type === "video") el.isSourceAudioEnabled = e.sourceAudio === true;
	const picture = !sound && e.size ? shownMediaSize({ type, params: e.params ?? {} }, media) : undefined;
	if (picture && e.size) {
		const contain = Math.min(canvas.width / picture.width, canvas.height / picture.height);
		const base = e.size[0] / (picture.width * contain);
		el.params["transform.scaleX"] = base;
		el.params["transform.scaleY"] = base;
	}
	for (const [k, v] of Object.entries(e.params ?? {})) el.params[k] = v;
	for (const k of e.keyframes ?? []) {
		const paths = k.path === "scale" ? ["transform.scaleX", "transform.scaleY"] : [k.path];
		for (const propertyPath of paths) keyframes.push({ trackId, elementId: el.id, propertyPath, time: k.time, interpolation: k.interpolation, easing: k.easing, value: agentKeyframeValue({ params: el.params, propertyPath, keyframe: k }) });
	}
	return el;
}
