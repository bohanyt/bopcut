// A timeline handed on to Premiere Pro or DaVinci Resolve (#415, #1879): Final Cut Pro 7 XML ("xmeml"), the one
// form both read without a plug-in. Cuts, tracks, speed, place, size, turn, opacity, volume and fades go along, and
// compound clips as sequences of their own; what the format has no word for is listed, never dropped in silence.
//
// How the numbers count, checked against files Premiere wrote:
// - Every place is a whole frame of the sequence, rounded once from the timeline's ticks, so nothing adds up.
// - `in`, `out` and a keyframe's `when` count frames of the clip after its speed change.
// - `center` is the middle's way from the frame's middle in pixels, over the media's own (unscaled) size.
import { isPathAnimated } from "@/animation";
import { NO_PRESET_LAYER, presetLayerAt, readPresetSettings } from "@/animation/presets";
import { resolveOpacityAtTime } from "@/animation/values";
import { frameRateToFloat } from "@/fps/utils";
import { designClipAudio } from "@/media/audio-effects";
import { trackHasEffects } from "@/media/track-sound";
import { isDrawnFile } from "@/media/media-utils";
import { sceneShownBy, tracksHeard } from "@/multicam/angles";
import { type BlendMode, buildTransformFromParams, readBlendModeFromParams, readOpacityFromParams } from "@/rendering";
import { resolveTransformAtTime } from "@/rendering/animation-values";
import { applyHeld, readHeld } from "@/rendering/held";
import { applyShake, readShakeSettings } from "@/rendering/shake";
import { clipSpeed, hasSpeedRamp } from "@/retime/curve";
import { pitchShift } from "@/retime/pitch";
import { calculateTotalDuration, type CompoundElement, type TimelineElement, type TimelineTrack, type TScene, type VideoElement, type ImageElement } from "@/timeline";
import { type AudioCapableElement, createAudioGainResolver, hasAnimatedVolume, isElementSilent } from "@/timeline/audio-state";
import { isTrackSilent } from "@/timeline/track-capabilities";
import { isTransitionPart, partsHiddenWithTheirClip, transitionPartType } from "@/timeline/transition-link";
import { LEAVING } from "@/timeline/transition-types";
import { TICKS_PER_SECOND } from "@/wasm/ticks";
import type { FrameRate } from "opencut-wasm";
import type { TBackground } from "@/project/types";
import type { EditorTarget, HandoffLeft, LeftReason } from "./editor-targets";

/** A media file of the project, as the other editor finds it. */
export type HandoffMedia = {
	id: string;
	name: string;
	/** Its whole path on this computer. */
	path: string;
	type: string;
	width?: number;
	height?: number;
	seconds?: number;
	fps?: FrameRate;
	/** The channels of each of its sound tracks. */
	sound: number[];
	/** The sound track that is heard. */
	audioTrack: number;
};

type Canvas = { width: number; height: number };
type PlacedElement = VideoElement | ImageElement | CompoundElement;
type Key = { frame: number; value: number };

/** 23.976, 29.97 and 59.94 are 24, 30 and 60 with `ntsc`: that is how the format writes a rate over 1001. */
export function xmlRate({ numerator, denominator }: FrameRate): { timebase: number; ntsc: boolean; exact: boolean } {
	const timebase = Math.max(1, Math.round(numerator / denominator));
	const ntsc = numerator * 1001 === timebase * 1000 * denominator;
	return { timebase, ntsc, exact: ntsc || numerator === timebase * denominator };
}

/** The frame nearest a moment (ticks), worked out from the start each time. */
export const frameAt = (ticks: number, { numerator, denominator }: FrameRate): number => Math.round((ticks * numerator) / (denominator * TICKS_PER_SECOND));

/** A file's address as Premiere writes it: `file://localhost/D%3a/Videos/a%20b.mp4`; every part encoded once. */
export function fileUrl(path: string): string {
	const parts = path.replace(/\\/g, "/").split("/").map((part) =>
		encodeURIComponent(part).replace(/%3A/g, "%3a").replace(/[!'()*]/g, (letter) => `%${letter.charCodeAt(0).toString(16)}`));
	const joined = parts.join("/");
	return `file://localhost${joined.startsWith("/") ? "" : "/"}${joined}`;
}

/** Only the keys a straight line between its neighbours does not already give, within `tolerance`. */
export function fewestKeys(values: readonly number[], first: number, tolerance: number): Key[] {
	const kept = new Set([0, values.length - 1]);
	const open: [number, number][] = [[0, values.length - 1]];
	for (let span = open.pop(); span; span = open.pop()) {
		const [from, to] = span;
		let worst = tolerance, at = -1;
		for (let index = from + 1; index < to; index++) {
			const off = Math.abs(values[index] - (values[from] + ((values[to] - values[from]) * (index - from)) / (to - from)));
			if (off > worst) [worst, at] = [off, index];
		}
		if (at < 0) continue;
		kept.add(at);
		open.push([from, at], [at, to]);
	}
	return [...kept].sort((a, b) => a - b).map((index) => ({ frame: first + index, value: values[index] }));
}

const XML_ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
/** Text for XML: its signs as entities, and without the control characters XML 1.0 does not allow. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: those are what is taken out
const text = (value: string) => value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/[&<>"]/g, (sign) => XML_ENTITIES[sign]);
const tag = (name: string, value: string | number | boolean) => `<${name}>${typeof value === "boolean" ? (value ? "TRUE" : "FALSE") : typeof value === "number" ? String(value) : text(value)}</${name}>`;
const round = (value: number, places = 4) => Number(value.toFixed(places)) + 0;

/** The blend modes both editors know by name; the others come out as normal and are listed. */
const COMPOSITE: Partial<Record<BlendMode, string>> = {
	normal: "normal", darken: "darken", multiply: "multiply", lighten: "lighten", screen: "screen", "plus-lighter": "add",
	overlay: "overlay", "soft-light": "softlight", "hard-light": "hardlight", difference: "difference",
};
/** Files the other editors do not open (checked by ending: the project keeps a file's own). */
const FOREIGN_FILE = /\.(webm|mkv|ogg|oga|opus|svg)$/i;
/** The loudest the format's volume goes: +12 dB. */
const MAX_LEVEL = 3.98107;

/**
 * The timeline `root` as an xmeml document for `target`, and what it could not carry. Premiere wants a stereo
 * sound as two "exploded" tracks marked as one; Resolve reads each channel as a track of its own.
 */
export function editorTimeline({ target, name, root, scenes, media, fps, canvas, background }: {
	target: EditorTarget;
	name: string;
	root: TScene;
	scenes: readonly TScene[];
	media: readonly HandoffMedia[];
	fps: FrameRate;
	canvas: Canvas;
	background?: TBackground;
}): { xml: string; left: HandoffLeft[] } {
	const files = new Map(media.map((file) => [file.id, file]));
	const sceneOf = new Map(scenes.map((scene) => [scene.id, scene]));
	const rate = xmlRate(fps);
	const rateXml = `<rate>${tag("timebase", rate.timebase)}${tag("ntsc", rate.ntsc)}</rate>`;
	const frame = (ticks: number) => frameAt(ticks, fps);
	const ticksOf = (frames: number) => (frames * fps.denominator * TICKS_PER_SECOND) / fps.numerator;

	const left = new Map<LeftReason, HandoffLeft>();
	const leave = (reason: LeftReason, clip: string) => {
		const entry = left.get(reason) ?? { reason, count: 0, names: [] };
		entry.count++;
		if (entry.names.length < 5 && !entry.names.includes(clip)) entry.names.push(clip);
		left.set(reason, entry);
	};
	if (background && (background.type === "blur" || !/^(#000(000)?(ff)?|black)$/i.test(background.color))) leave("background", background.type);
	if (!rate.exact) leave("frame-rate", `${round(frameRateToFloat(fps), 3)} fps`);

	let clipNumber = 0;
	const nextClip = () => `clipitem-${++clipNumber}`;
	/** What was already written whole: a second use names it only. */
	const written = new Set<string>();

	const fileXml = (file: HandoffMedia): string => {
		const id = `file-${text(file.id)}`;
		if (written.has(id)) return `<file id="${id}"/>`;
		written.add(id);
		const own = file.type === "video" && file.fps ? file.fps : fps;
		const ownRate = xmlRate(own);
		const ownRateXml = `<rate>${tag("timebase", ownRate.timebase)}${tag("ntsc", ownRate.ntsc)}</rate>`;
		const picture = file.type === "audio" ? "" :
			`<video><samplecharacteristics>${ownRateXml}${tag("width", file.width ?? canvas.width)}${tag("height", file.height ?? canvas.height)}${tag("pixelaspectratio", "square")}</samplecharacteristics></video>`;
		const sound = file.sound.map((channels) => `<audio><samplecharacteristics>${tag("depth", 16)}${tag("samplerate", 48000)}</samplecharacteristics>${tag("channelcount", channels)}</audio>`).join("");
		return `<file id="${id}">${tag("name", file.name)}${tag("pathurl", fileUrl(file.path))}${ownRateXml}` +
			`${file.seconds ? tag("duration", Math.round(file.seconds * frameRateToFloat(own))) : ""}` +
			`<timecode>${ownRateXml}${tag("string", "00:00:00:00")}${tag("frame", 0)}${tag("displayformat", "NDF")}</timecode><media>${picture}${sound}</media></file>`;
	};

	const parameter = (id: string, label: string, [min, max]: [number, number], keys: readonly Key[], places?: number) =>
		`<parameter authoringApp="PremierePro">${tag("parameterid", id)}${tag("name", label)}${tag("valuemin", min)}${tag("valuemax", max)}${tag("value", round(keys[0].value, places))}` +
		`${keys.length > 1 ? keys.map((key) => `<keyframe>${tag("when", key.frame)}${tag("value", round(key.value, places))}</keyframe>`).join("") : ""}</parameter>`;
	const effect = (label: string, id: string, category: string, mediatype: string, parameters: string) =>
		`<filter><effect>${tag("name", label)}${tag("effectid", id)}${tag("effectcategory", category)}${tag("effecttype", category)}${tag("mediatype", mediatype)}${parameters}</effect></filter>`;
	const speedXml = (speed: number, mediatype: "video" | "audio") => speed === 1 ? "" : effect("Time Remap", "timeremap", "motion", mediatype,
		`<parameter>${tag("parameterid", "variablespeed")}${tag("name", "variablespeed")}${tag("valuemin", 0)}${tag("valuemax", 1)}${tag("value", 0)}</parameter>` +
		`<parameter>${tag("parameterid", "speed")}${tag("name", "speed")}${tag("valuemin", -100000)}${tag("valuemax", 100000)}${tag("value", round(speed * 100))}</parameter>` +
		`<parameter>${tag("parameterid", "reverse")}${tag("name", "reverse")}${tag("value", false)}</parameter>` +
		`<parameter>${tag("parameterid", "frameblending")}${tag("name", "frameblending")}${tag("value", false)}</parameter>`);

	/** Where a clip lies: whole frames on the timeline, and the same length in the clip after its speed change. */
	const spanOf = (element: TimelineElement, speed: number) => {
		const start = frame(element.startTime);
		const end = frame(element.startTime + element.duration);
		const from = element.type === "image" ? 0 : frame(element.trimStart / speed);
		return { start, end, from, to: from + end - start };
	};
	type Span = ReturnType<typeof spanOf>;
	/** How long the whole clip could be, in its own frames: the media's length after the speed change. */
	const wholeLength = (span: Span, speed: number, seconds?: number) => Math.max(span.to, seconds ? frame((seconds * TICKS_PER_SECOND) / speed) : 0);
	/** `read` at each frame the clip shows, from its start (ticks); one value for a clip that stands still. */
	const each = <T>(span: Span, moves: boolean, read: (localTime: number) => T): T[] =>
		Array.from({ length: moves ? span.end - span.start : 1 }, (_, index) => read(Math.round(ticksOf(index))));
	const keys = (values: readonly number[], span: Span, tolerance: number) => fewestKeys(values, span.from, tolerance);

	/** Its one speed; a ramp goes along as the speed that plays the same part of the media in the same time. */
	const speedOf = (element: TimelineElement): number => {
		if (element.type !== "video" && element.type !== "audio") return 1;
		const curve = clipSpeed(element);
		if (!hasSpeedRamp(element.retime)) return curve.constant ?? 1;
		leave("speed-ramp", element.name);
		return Math.max(0.01, curve.sourceAt(element.duration) / element.duration);
	};

	/** The clip's place, size, turn and opacity, as they show: with its keyframes, animation presets, shake and hand-held movement. */
	const lookXml = (element: PlacedElement, span: Span, size: Canvas, frameSize: Canvas): string => {
		const { params, animations } = element;
		const presets = readPresetSettings(params);
		const hasPresets = presets.in !== undefined || presets.out !== undefined;
		const shake = readShakeSettings(params);
		const shakes = isPathAnimated({ animations, propertyPath: "shake.intensity" }) || isPathAnimated({ animations, propertyPath: "shake.rotation" }) || (shake?.intensity ?? 0) > 0 || (shake?.rotation ?? 0) > 0;
		const held = readHeld(params);
		const base = buildTransformFromParams({ params });
		const baseOpacity = readOpacityFromParams({ params });
		const turns = (["transform.positionX", "transform.positionY", "transform.scaleX", "transform.scaleY", "transform.rotate"] as const)
			.some((propertyPath) => isPathAnimated({ animations, propertyPath }));
		const contain = Math.min(frameSize.width / size.width, frameSize.height / size.height);
		const layerAt = (localTime: number) => hasPresets ? presetLayerAt(presets, localTime, element.duration, frameSize.height) : NO_PRESET_LAYER;
		const states = each(span, turns || shakes || hasPresets || held !== undefined, (localTime) => {
			const layer = layerAt(localTime);
			const own = resolveTransformAtTime({ baseTransform: base, animations, localTime });
			const shaken = shakes ? applyShake({ transform: own, settings: shake, animations, localTime, ticksPerSecond: TICKS_PER_SECOND }) : own;
			const transform = applyHeld({ transform: shaken, settings: held, seconds: localTime / TICKS_PER_SECOND, canvas: frameSize });
			return {
				x: transform.position.x, y: transform.position.y + layer.offsetY, rotate: transform.rotate + layer.rotate,
				scaleX: transform.scaleX * layer.scale, scaleY: transform.scaleY * layer.scale,
			};
		});
		if (states.some(({ scaleX, scaleY }) => Math.abs(scaleX - scaleY) > 0.001 || scaleX < 0)) leave("stretch", element.name);
		const scale = keys(states.map(({ scaleX, scaleY }) => Math.sqrt(Math.abs(scaleX * scaleY)) * contain * 100), span, 0.05);
		const rotation = keys(states.map(({ rotate }) => rotate), span, 0.05);
		// Both ways of a move need their keys at the same frames: the frames either needs.
		const across = states.map(({ x }) => x), down = states.map(({ y }) => y);
		const moments = [...new Set([...keys(across, span, 0.25), ...keys(down, span, 0.25)].map((key) => key.frame))].sort((a, b) => a - b);
		const point = (at: number) => `<value>${tag("horiz", round(across[at - span.from] / size.width, 6))}${tag("vert", round(down[at - span.from] / size.height, 6))}</value>`;
		const center = `<parameter authoringApp="PremierePro">${tag("parameterid", "center")}${tag("name", "Center")}${point(moments[0])}` +
			`${moments.length > 1 ? moments.map((at) => `<keyframe>${tag("when", at)}${point(at)}</keyframe>`).join("") : ""}</parameter>`;
		const opacity = keys(each(span, hasPresets || isPathAnimated({ animations, propertyPath: "opacity" }), (localTime) =>
			100 * resolveOpacityAtTime({ baseOpacity, animations, localTime }) * layerAt(localTime).opacity), span, 0.75);
		const still = [scale, rotation].every((channel) => channel.length === 1) && moments.length === 1;
		const plain = still && Math.abs(scale[0].value - 100) < 0.001 && rotation[0].value === 0 && across[0] === 0 && down[0] === 0;
		return (plain ? "" : effect("Basic Motion", "basic", "motion", "video", parameter("scale", "Scale", [0, 1000], scale) + parameter("rotation", "Rotation", [-8640, 8640], rotation) + center)) +
			(opacity.length === 1 && opacity[0].value === 100 ? "" : effect("Opacity", "opacity", "motion", "video", parameter("opacity", "opacity", [0, 100], opacity, 2)));
	};

	const volumeXml = (element: AudioCapableElement, span: Span): string => {
		const gainAt = createAudioGainResolver({ element });
		const gains = each(span, hasAnimatedVolume({ element }), (localTime) => gainAt(localTime / TICKS_PER_SECOND));
		if (gains.some((gain) => gain > MAX_LEVEL)) leave("loud", element.name);
		const level = keys(gains.map((gain) => Math.min(MAX_LEVEL, gain)), span, 0.004);
		return level.length === 1 && level[0].value === 1 ? "" : effect("Audio Levels", "audiolevels", "audiolevels", "audio", parameter("level", "Level", [0, MAX_LEVEL], level));
	};

	/** What a clip that goes along loses on the way. */
	const listLosses = (element: PlacedElement) => {
		if ("effects" in element && element.effects?.some(({ enabled }) => enabled)) leave("effects", element.name);
		if (element.masks?.length) leave("mask", element.name);
		if (element.attachedTo) leave("attached", element.name);
		if (!COMPOSITE[readBlendModeFromParams({ params: element.params })]) leave("blend", element.name);
	};

	/** The sequence of a scene. Inside itself a scene cannot be: `above` holds those it is in. */
	const sequenceXml = (scene: TScene, id: string, title: string, frameSize: Canvas, above: ReadonlySet<string>): string => {
		if (written.has(id)) return `<sequence id="${id}"/>`;
		written.add(id);
		const within = new Set(above).add(scene.id);
		const hiddenParts = partsHiddenWithTheirClip(scene.tracks);
		const { overlay, main, audio } = scene.tracks;
		/** Sounds by the bopcut track they are on; each becomes one track, or two for its stereo clips. */
		const sounds: { enabled: boolean; clips: { channels: number; offset: number; xml: (channel: number, id: string, links: string) => string; ids: string[]; partner?: string[] }[] }[] = [];
		const marks: string[] = [];
		const mark = (label: string, note: string, start: number, end?: number) =>
			marks.push(`<marker>${tag("name", label)}${tag("comment", note)}${tag("in", start)}${tag("out", end ?? -1)}</marker>`);
		for (const note of scene.bookmarks ?? []) {
			if (note.note?.trim() && !note.resolved) mark(note.note.trim().split("\n")[0].slice(0, 80), note.note.trim(), frame(note.time), note.duration ? frame(note.time + note.duration) : undefined);
		}

		/** The sequence a compound clip shows, or null when it cannot go along. */
		const nestedOf = (element: CompoundElement) => {
			const stored = sceneOf.get(element.sceneId);
			if (!stored || within.has(stored.id) || within.size > 16) return null;
			const shown = sceneShownBy(stored, element);
			return { scene: shown, id: `sequence-${text(stored.id)}${stored.multicam && element.angle ? `-${text(element.angle)}` : ""}`, name: element.name || stored.name };
		};
		const hasSound = (inner: TScene, seen: ReadonlySet<string>): boolean => !seen.has(inner.id) && [...inner.tracks.overlay, inner.tracks.main, ...inner.tracks.audio].some((track) =>
			(track.elements as TimelineElement[]).some((element) => element.type === "audio" ? true
				: element.type === "video" ? (files.get(element.mediaId)?.sound.length ?? 0) > 0 && element.isSourceAudioEnabled !== false
				: element.type === "compound" && !!sceneOf.get(element.sceneId) && hasSound(sceneShownBy(sceneOf.get(element.sceneId)!, element), new Set(seen).add(inner.id))));

		/** Adds a clip's sound to `track`. `ids` are the clips it moves with. */
		const addSound = ({ track, element: clip, span, speed, source, seconds, channels, offset, enabled }: {
			track: (typeof sounds)[number]; element: AudioCapableElement | CompoundElement; span: Span; speed: number; source: () => string; seconds?: number; channels: number; offset: number; enabled: boolean;
		}): string[] => {
			// A compound clip has the same sound settings (volume, fades, mute) as a clip with a sound of its own.
			const element = clip as AudioCapableElement;
			if (designClipAudio({ params: element.params, sampleRate: 48_000 }) || pitchShift(element.params) !== 0) leave("sound-effects", element.name);
			const ids = Array.from({ length: channels }, nextClip);
			const filters = speedXml(speed, "audio") + volumeXml(element, span);
			track.clips.push({
				channels, offset, ids,
				xml: (channel, id, links) => `<clipitem id="${id}"${target === "premiere" ? ` premiereChannelType="${channels > 1 ? "stereo" : "mono"}"` : ""}>${tag("name", element.name)}${tag("enabled", enabled && !isElementSilent({ element }))}` +
					`${tag("duration", wholeLength(span, speed, seconds))}${rateXml}${tag("start", span.start)}${tag("end", span.end)}${tag("in", span.from)}${tag("out", span.to)}${source()}` +
					`<sourcetrack>${tag("mediatype", "audio")}${tag("trackindex", offset + channel + 1)}</sourcetrack>${filters}${links}</clipitem>`,
			});
			return ids;
		};
		/** The heard track of a file: how many channels go along, and where they start among the file's channels. */
		const soundOf = (file: HandoffMedia, clip: string) => {
			const heard = Math.min(file.audioTrack, file.sound.length - 1);
			if (heard > 0 && target === "resolve") leave("audio-track", clip);
			return { channels: Math.min(2, Math.max(1, file.sound[heard])), offset: file.sound.slice(0, heard).reduce((sum, channels) => sum + channels, 0) };
		};
		const linkXml = (picture: string | undefined, ids: readonly string[]) => {
			const members = [...(picture ? [[picture, "video"]] : []), ...ids.map((id) => [id, "audio"])];
			return members.length < 2 ? "" : members.map(([id, kind]) => `<link>${tag("linkclipref", id)}${tag("mediatype", kind)}</link>`).join("");
		};

		// A hidden track is silent too, but for an angle of a multicam clip: every angle is heard, whichever shows.
		const asHeard = tracksHeard(sceneOf.get(scene.id) ?? scene);
		const silent = new Set([asHeard.main, ...asHeard.overlay].filter(isTrackSilent).map((track) => track.id));
		const pictureTracks = [main, ...overlay.toReversed()].map((track) => {
			const heard = { enabled: !silent.has(track.id), clips: [] as (typeof sounds)[number]["clips"] };
			sounds.push(heard);
			if (trackHasEffects(track) && track.elements.length > 0) leave("sound-effects", track.name);
			const clips = (track.elements as TimelineElement[]).toSorted((a, b) => a.startTime - b.startTime).map((element) =>
				pictureXml({ element, track, heard }) ?? "").join("");
			return clips && `<track>${clips}${tag("enabled", !("hidden" in track && track.hidden))}${tag("locked", false)}</track>`;
		}).join("");

		function pictureXml({ element, heard }: { element: TimelineElement; track: TimelineTrack; heard: (typeof sounds)[number] }): string | null {
			const off = ("hidden" in element && element.hidden === true) || hiddenParts.has(element.id);
			const kind = isTransitionPart(element) ? transitionPartType(element) : undefined;
			const start = frame(element.startTime), end = frame(element.startTime + element.duration);
			/** Left out, with a marker where it was, so it can be made again there. */
			const leaveOut = (reason: LeftReason, note?: string) => {
				leave(reason, element.name);
				if (!off && note !== undefined) mark(element.name || reason, note, start, end);
				return null;
			};
			if (kind === "flash" || kind === "dip" || (kind && Object.keys(LEAVING[kind]).length === 0)) return leaveOut("transition", `Transition: ${kind}`);
			if (element.type === "text") {
				return element.caption !== undefined || element.captionOf !== undefined ? leaveOut("captions") : leaveOut("text", String(element.params.content ?? ""));
			}
			if (element.type === "sticker" || element.type === "graphic") return leaveOut("graphics", element.type === "graphic" ? element.definitionId : element.name);
			if (element.type === "effect") return leaveOut("effect-layer", element.effectType);
			if (element.type === "audio" || end <= start) return null;
			const speed = speedOf(element);
			const span = spanOf(element, speed);
			const id = nextClip();
			let source: () => string, size: Canvas, seconds: number | undefined, sound: { channels: number; offset: number } | null = null;
			if (element.type === "compound") {
				const nested = nestedOf(element);
				if (!nested) return leaveOut("missing", element.name);
				if (nested.scene.space === "3d") return leaveOut("scene-3d", element.name);
				source = () => sequenceXml(nested.scene, nested.id, nested.name, frameSize, within);
				size = frameSize;
				if (hasSound(nested.scene, within)) sound = { channels: 2, offset: 0 };
			} else {
				const file = files.get(element.mediaId);
				if (!file) return leaveOut("missing", element.name);
				if (isDrawnFile({ name: file.path })) return leaveOut("scene-3d", element.name);
				if (FOREIGN_FILE.test(file.path)) leave("format", file.name);
				source = () => fileXml(file);
				seconds = element.type === "video" ? file.seconds : undefined;
				size = { width: file.width || frameSize.width, height: file.height || frameSize.height };
				if (element.type === "video" && element.isSourceAudioEnabled !== false && file.sound.length > 0) sound = soundOf(file, element.name);
			}
			listLosses(element);
			const looks = lookXml(element, span, size, frameSize);
			// The picture is written before its sound: a file's or a sequence's whole description stands at its first use.
			const body = source();
			const ids = sound && element.type !== "image" ? addSound({ track: heard, element, span, speed, source, seconds, ...sound, enabled: !off }) : [];
			const added = heard.clips.at(-1);
			if (ids.length && added) added.partner = [id];
			return `<clipitem id="${id}">${tag("name", element.name)}${tag("enabled", !off)}${tag("duration", wholeLength(span, speed, seconds))}${rateXml}${tag("start", span.start)}${tag("end", span.end)}${tag("in", span.from)}${tag("out", span.to)}` +
				`${body}${tag("compositemode", COMPOSITE[readBlendModeFromParams({ params: element.params })] ?? "normal")}${speedXml(speed, "video")}${looks}${linkXml(id, ids)}</clipitem>`;
		}

		for (const track of audio) {
			if (trackHasEffects(track) && track.elements.length > 0) leave("sound-effects", track.name);
			const heard = { enabled: !track.muted, clips: [] as (typeof sounds)[number]["clips"] };
			sounds.push(heard);
			for (const element of track.elements.toSorted((a, b) => a.startTime - b.startTime)) {
				if (frame(element.startTime + element.duration) <= frame(element.startTime)) continue;
				const speed = speedOf(element);
				const span = spanOf(element, speed);
				if (element.type === "compound") {
					const nested = nestedOf(element);
					if (!nested) leave("missing", element.name);
					else addSound({ track: heard, element, span, speed, source: () => sequenceXml(nested.scene, nested.id, nested.name, frameSize, within), channels: 2, offset: 0, enabled: !element.hidden });
					continue;
				}
				const file = element.sourceType === "upload" ? files.get(element.mediaId) : undefined;
				if (!file || file.sound.length === 0) {
					leave(element.sourceType === "library" ? "library-sound" : "missing", element.name);
					continue;
				}
				if (FOREIGN_FILE.test(file.path)) leave("format", file.name);
				addSound({ track: heard, element, span, speed, source: () => fileXml(file), seconds: file.seconds, ...soundOf(file, element.name), enabled: true });
			}
		}

		const soundTracks = sounds.flatMap(({ enabled, clips }) => {
			// One track holds stereo or mono clips, not both: Premiere gives a track its kind.
			const kinds = target === "premiere" ? [clips.filter(({ channels }) => channels > 1), clips.filter(({ channels }) => channels === 1)] : [clips];
			return kinds.filter((group) => group.length > 0).flatMap((group) => {
				const lanes = Math.max(...group.map(({ channels }) => channels));
				return Array.from({ length: lanes }, (_, lane) => {
					const kind = target === "premiere" ? ` currentExplodedTrackIndex="${lane}" totalExplodedTrackCount="${lanes}" premiereTrackType="${lanes > 1 ? "Stereo" : "Mono"}"` : "";
					return `<track${kind}>${group.filter(({ channels }) => lane < channels).map(({ xml, ids, partner }) => xml(lane, ids[lane], linkXml(partner?.[0], ids))).join("")}` +
						`${tag("enabled", enabled)}${tag("locked", false)}${lanes > 1 ? tag("outputchannelindex", lane + 1) : ""}</track>`;
				});
			});
		}).join("");

		return `<sequence id="${id}"${target === "premiere" ? ' explodedTracks="true"' : ""}>${tag("name", title)}${tag("duration", frame(calculateTotalDuration({ tracks: scene.tracks })))}${rateXml}` +
			`<timecode>${rateXml}${tag("string", "00:00:00:00")}${tag("frame", 0)}${tag("displayformat", "NDF")}</timecode>` +
			`<media><video><format><samplecharacteristics>${rateXml}${tag("width", frameSize.width)}${tag("height", frameSize.height)}${tag("pixelaspectratio", "square")}</samplecharacteristics></format>${pictureTracks}</video>` +
			`<audio>${tag("numOutputChannels", 2)}<format><samplecharacteristics>${tag("depth", 16)}${tag("samplerate", 48000)}</samplecharacteristics></format>${soundTracks}</audio></media>${marks.join("")}</sequence>`;
	};

	const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n<xmeml version="5">${sequenceXml(root, "sequence-main", name, canvas, new Set())}</xmeml>\n`;
	return { xml, left: [...left.values()] };
}
