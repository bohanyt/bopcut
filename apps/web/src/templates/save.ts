// A compound clip saved as a template: what is in the way, what can be filled in each time, how long its start
// and end are, and the file it becomes (pure). Its pictures are read before (picture-reading.ts).
import { hasKeyframesForPath } from "@/animation";
import { getChannelsFromData } from "@/animation/channel-data";
import { madeAnimations, withLinksAlone } from "@/animation/follow";
import { readPresetSettings } from "@/animation/presets";
import { letGo } from "@/attach/links";
import { isDrawnFile } from "@/media/media-utils";
import { BOX_FIT, BOX_SHAPE, readPictureBox } from "@/media/picture-box";
import type { MediaAsset } from "@/media/types";
import { parseColorToLinearRgba, type ParamValue, type ParamValues } from "@/params";
import { buildDefaultParamValues, getBuiltInElementParams } from "@/params/registry";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations/version";
import { calculateTotalDuration } from "@/timeline";
import type { CompoundElement, SceneTracks, TimelineElement, TScene } from "@/timeline";
import { clipElementToRange, withoutCutFades } from "@/timeline/compound";
import { animationsOfCopy, followingOnly, letPropertiesGo } from "@/timeline/property-follow";
import { isTransitionPart, transitionPartType } from "@/timeline/transition-link";
import { isMixType } from "@/timeline/transition-types";
import { type MediaTime, mediaTimeToSeconds, TICKS_PER_SECOND } from "@/wasm";
import type { Frame } from "./definition";
import { fieldKindOf, inkOn, readTemplateFields, type TemplateFieldKind, templateProperties } from "./fields";
import { checkTemplateFile, type FileGroup, storableClip, TEMPLATE_FORMAT, TEMPLATE_LIMITS, type TemplateFile } from "./file";
import { PICTURE_LIMITS, type TemplatePicture } from "./picture-data";
import { type ClipParams, clipList, mapClips, mapTracks } from "./tracks";
import type { TemplateField, TemplateTarget } from "./types";

/** What the clip shows of its content, from its start: a clip that was cut keeps only its piece. */
export function shownContent(scene: TScene, clip: Pick<CompoundElement, "trimStart" | "duration">): TScene {
	const rangeEnd = (clip.trimStart + clip.duration) as MediaTime;
	if (clip.trimStart === 0 && calculateTotalDuration({ tracks: scene.tracks }) <= rangeEnd) return scene;
	const cut = (element: TimelineElement) => {
		const piece = clipElementToRange({ element, rangeStart: clip.trimStart, rangeEnd });
		return piece && withoutCutFades(piece, element);
	};
	const staying = new Set(clipList(scene.tracks).filter(cut).map(({ id }) => id));
	const stays = (_: TimelineElement, other: string) => staying.has(other);
	const apart = letPropertiesGo({ tracks: letGo({ tracks: scene.tracks, space: scene.space === "3d", staysWith: stays }), staysWith: stays });
	const tracks = mapTracks(apart, (track) => ({
		...track,
		elements: (track.elements as TimelineElement[]).flatMap((element) => {
			const piece = cut(element);
			return piece ? [{ ...piece, startTime: (piece.startTime - clip.trimStart) as MediaTime }] : [];
		}),
	}) as typeof track);
	const { template } = scene;
	return {
		...scene,
		tracks,
		// Its start or its end may be gone: how long they are is worked out again.
		...(template && { template: { ...template, ...guessTiming({ tracks }) } }),
	};
}

export type SaveProblem = { why: "video" | "sound" | "drawn" | "missing" | "pictures" | "compound" | "lut" | "transition" | "empty" | "long" | "many" | "keys"; /** The clip in the way. */ name?: string };

const hasLut = (element: TimelineElement) => [
	...(element.type === "effect" ? [element.params] : []), ...(("effects" in element && element.effects) || []).map(({ params }) => params),
].some(({ mediaId }) => typeof mediaId === "string" && mediaId !== "");

/** The first thing that keeps this from being a template; null when nothing does. `media` are the files its pictures are among. */
export function saveProblem({ tracks }: Pick<TScene, "tracks">, media: readonly Pick<MediaAsset, "id" | "file">[] = []): SaveProblem | null {
	const clips = clipList(tracks);
	const pictures = new Set<string>();
	for (const element of clips) {
		const { type, name } = element;
		if (type === "video" || type === "compound") return { why: type, name };
		if (type === "audio") return { why: "sound", name };
		// A picture goes along in the file. One without a picture is an empty field.
		if (type === "image" && element.mediaId) {
			const asset = media.find(({ id }) => id === element.mediaId);
			if (!asset) return { why: "missing", name };
			if (isDrawnFile(asset.file)) return { why: "drawn", name };
			pictures.add(asset.id);
		}
		if (hasLut(element)) return { why: "lut", name };
		if (isTransitionPart(element) && isMixType(transitionPartType(element))) return { why: "transition", name };
	}
	const keys = clips.reduce((sum, { animations }) => sum + Object.values(madeAnimations(animations) ?? {}).reduce((count, data) => count + getChannelsFromData({ data }).reduce((all, channel) => all + channel.keys.length, 0), 0), 0);
	if (clips.length === 0) return { why: "empty" };
	if (pictures.size > PICTURE_LIMITS.count) return { why: "pictures" };
	if (clips.length > TEMPLATE_LIMITS.clips) return { why: "many" };
	if (keys > TEMPLATE_LIMITS.keyframes) return { why: "keys" };
	return calculateTotalDuration({ tracks }) > TEMPLATE_LIMITS.seconds * TICKS_PER_SECOND ? { why: "long" } : null;
}

/**
 * How long the start and the end are, guessed from what moves: the last moment in the first half at which
 * something has come to rest, and the first in the second half at which something starts to leave.
 */
export function guessTiming({ tracks }: Pick<TScene, "tracks">): { in: MediaTime; out: MediaTime } {
	const whole = calculateTotalDuration({ tracks });
	const moments = clipList(tracks).flatMap((element) => {
		const { startTime, duration, animations, params } = element;
		const presets = readPresetSettings(params);
		return [
			startTime, startTime + duration,
			...(presets.in ? [startTime + Math.min(duration, presets.in.seconds * TICKS_PER_SECOND)] : []),
			...(presets.out ? [startTime + duration - Math.min(duration, presets.out.seconds * TICKS_PER_SECOND)] : []),
			...Object.values(madeAnimations(animations) ?? {}).flatMap((data) => getChannelsFromData({ data }).flatMap(({ keys }) => keys.map(({ time }) => startTime + time))),
		];
	}).filter((time) => time > 0 && time < whole);
	const start = moments.filter((time) => time <= whole / 2), end = moments.filter((time) => time > whole / 2);
	return { in: Math.round(Math.max(0, ...start)) as MediaTime, out: Math.round(whole - Math.min(whole, ...end)) as MediaTime };
}

/** Something that can be filled in each time, offered in the dialog. */
export type FieldChoice = {
	id: string;
	kind: TemplateFieldKind;
	value: ParamValue | null;
	set: TemplateTarget[];
	fits?: number;
	on: boolean;
	/** The name it has already; without one it is named after `as` and `number`. */
	name?: string;
	as: "title" | "subtitle" | "text" | "picture" | "color" | "other";
	number: number;
};

/** Whether the color of this setting can be seen on the clip as it is. */
function colorShows({ params, ...element }: TimelineElement, key: string): boolean {
	const more = (name: string) => typeof params[name] === "number" && (params[name] as number) > 0;
	const box = params["background.enabled"] === true;
	switch (key) {
		case "background.color": return box;
		case "background.borderColor": return box && more("background.borderWidth");
		case "stroke.inner.color": return more("stroke.inner.width") || more("stroke.inner.widthPx");
		case "stroke.outer.color": return more("stroke.outer.width") || more("stroke.outer.widthPx");
		case "shadow.color": return more("shadow.opacity");
		case "caption.activeColor": return element.type === "text" && !!element.caption && params["caption.activeEnabled"] === true;
		case "caption.highlightColor": return element.type === "text" && !!element.caption?.words.some(({ highlight }) => highlight);
		case "stroke": return !("fill" in params) || more("strokeWidth");
		default: return true;
	}
}

/** White, black and the greys near them: rarely what makes one copy differ from another. */
function isPlain(color: string): boolean {
	const rgb = parseColorToLinearRgba({ color });
	if (!rgb) return true;
	const channels = [rgb.r, rgb.g, rgb.b].map((value) => Math.cbrt(Math.max(0, value)));
	return Math.max(...channels) - Math.min(...channels) < 0.06;
}

const upper = (value: ParamValue | null) => (typeof value === "string" ? value.toUpperCase() : "");
const targetKey = ({ element, param }: TemplateTarget) => `${element} ${param}`;

/**
 * What can be filled in: the fields it has, then its texts, its pictures and its colors, those of one value as one
 * field. Ticked are the fields it has, or on a first save every text and picture and each color that is not white, black or grey.
 */
export function fieldChoices(scene: Pick<TScene, "template" | "tracks">): FieldChoice[] {
	const clips = clipList(scene.tracks);
	const there = new Set(clips.map(({ id }) => id));
	const had = readTemplateFields(scene).filter(({ animated }) => !animated);
	// Without the clips it set that are deleted, or cut off this copy.
	const choices: FieldChoice[] = had.map(({ field: { id, name, set, fits }, kind, value }) => ({ id, kind, value, set: set.filter(({ element }) => there.has(element)), ...(fits && { fits }), on: true, name, as: "other", number: 1 }));
	const taken = new Set(had.flatMap(({ field }) => field.set.map(targetKey)));
	const ids = new Set(choices.map(({ id }) => id));
	const add = (choice: Omit<FieldChoice, "id" | "on">, wanted: string, on: boolean) => {
		let id = wanted;
		for (let next = 2; ids.has(id); next++) id = `${wanted}${next}`;
		ids.add(id);
		choices.push({ ...choice, id, on: on && had.length === 0 });
	};

	const texts = new Map<string, TimelineElement[]>();
	for (const element of clips) {
		const content = element.params.content;
		if (element.type !== "text" || typeof content !== "string" || !content.trim() || taken.has(targetKey({ element: element.id, param: "content" }))) continue;
		texts.set(content, [...(texts.get(content) ?? []), element]);
	}
	const size = ([first]: TimelineElement[]) => Number(first.params.fontSize ?? 0) * Math.abs(Number(first.params["transform.scaleY"] ?? 1));
	const at = ([{ startTime, params }]: TimelineElement[]) => [startTime, Number(params["transform.positionY"] ?? 0), Number(params["transform.positionX"] ?? 0)];
	const inOrder = (a: TimelineElement[], b: TimelineElement[]) => at(a).map((value, index) => value - at(b)[index]).find((by) => by !== 0) ?? 0;
	// The largest text is the title and the next one the subtitle; listed as they are read.
	const bySize = [...texts.values()].sort((a, b) => size(b) - size(a));
	const read = [...texts.entries()].sort(([, a], [, b]) => inOrder(a, b));
	let unnamed = had.length ? 0 : 2;
	for (const [value, elements] of read) {
		const as = (had.length ? undefined : (["title", "subtitle"] as const)[bySize.indexOf(elements)]) ?? "text";
		const number = as === "text" ? ++unnamed : 1;
		add({ kind: "text", value, set: elements.map(({ id }) => ({ element: id, param: "content" })), as, number }, as === "text" ? `text${number}` : as, true);
	}

	const pictures = new Map<string, TimelineElement[]>();
	for (const element of clips) {
		if (element.type !== "image" || !element.mediaId || taken.has(targetKey({ element: element.id, param: "mediaId" }))) continue;
		pictures.set(element.mediaId, [...(pictures.get(element.mediaId) ?? []), element]);
	}
	const hung = [...pictures.entries()].sort(([, a], [, b]) => inOrder(a, b));
	for (const [index, [value, elements]] of hung.entries()) add({ kind: "picture", value, set: elements.map(({ id }) => ({ element: id, param: "mediaId" })), as: "picture", number: index + 1 }, "picture", true);

	const colors = new Map<string, TemplateTarget[]>();
	for (const element of clips) {
		const background = element.params["background.color"];
		// A text that is black or white as its box asks for stays that way on a box of another color.
		const inked = element.type === "text" && element.params["background.enabled"] === true && typeof background === "string" && upper(element.params.color) === inkOn(background).toUpperCase();
		for (const { param, value, animated } of templateProperties(element)) {
			const target: TemplateTarget = { element: element.id, param: param.key };
			if (param.type !== "color" || typeof value !== "string" || animated || taken.has(targetKey(target)) || !colorShows(element, param.key) || (parseColorToLinearRgba({ color: value })?.a ?? 0) === 0) continue;
			if (inked && param.key === "color" && !hasKeyframesForPath({ animations: element.animations, propertyPath: "background.color" })) continue;
			const also: TemplateTarget[] = inked && param.key === "background.color" && !hasKeyframesForPath({ animations: element.animations, propertyPath: "color" }) ? [{ element: element.id, param: "color", as: "ink" }] : [];
			colors.set(upper(value), [...(colors.get(upper(value)) ?? []), target, ...also]);
		}
	}
	const found = [...colors.entries()].sort(([a], [b]) => Number(isPlain(a)) - Number(isPlain(b)));
	for (const [index, [value, set]] of found.entries()) add({ kind: "color", value, set, as: "color", number: index + 1 }, `color${index + 1}`, !isPlain(value));
	return choices;
}

/** The other settings of a clip that can be a field, by their param key: those with keyframes and those in `choices` are left out. */
export function otherProperties(element: TimelineElement, choices: readonly FieldChoice[]) {
	const taken = new Set(choices.flatMap(({ set }) => set.map(targetKey)));
	return templateProperties(element).filter(({ param, animated }) => !animated && fieldKindOf(param) && !taken.has(targetKey({ element: element.id, param: param.key })));
}

const KINDS: Partial<Record<TimelineElement["type"], string>> = { text: "text", graphic: "shape", sticker: "sticker", effect: "look", image: "picture" };

/** A picture as the file holds it, the shape of its box, and whether it is shown whole in there: one that is clear in places, or longer than a box can be. */
export type SavedPicture = { picture: TemplatePicture; shape: number; whole: boolean };
/** By their media id. */
export type SavedPictures = ReadonlyMap<string, SavedPicture>;

/**
 * The box of every picture that has none yet: of its own shape, so it looks the same, and another one put in its
 * place keeps to it. A logo is then shown whole, and a photo covers the box.
 */
export function pictureBoxes(tracks: SceneTracks, pictures: SavedPictures): ClipParams {
	return Object.fromEntries(clipList(tracks).flatMap((element): [string, ParamValues][] => {
		const found = element.type === "image" && !readPictureBox(element.params) ? pictures.get(element.mediaId) : undefined;
		return found ? [[element.id, { [BOX_SHAPE]: found.shape, [BOX_FIT]: found.whole ? "contain" : "cover" }]] : [];
	}));
}

/**
 * The file this content becomes, checked. `content` is what the clip shows (`shownContent`) and `clip` the clip
 * itself, whose place and moves go along. `pictures` are those its clips show, each of which has its box
 * (`pictureBoxes`). Throws with the reason when it cannot be one.
 */
export function toTemplateFile({ content, clip, id, name, group, about, fields, timing, frame, pictures, strip }: {
	content: TScene; clip?: CompoundElement; id: string; name: string; group: FileGroup; about?: string;
	fields: readonly (Pick<TemplateField, "id" | "name" | "set" | "fits">)[]; timing: { in: number; out: number }; frame: Frame; pictures?: SavedPictures; strip?: string;
}): TemplateFile {
	const keys = new Map<string, string>();
	const used = new Set<string>();
	const call = (element: string, wanted: string) => {
		if (keys.has(element)) return;
		let key = wanted;
		for (let next = 2; used.has(key); next++) key = `${wanted}${next}`;
		used.add(key);
		keys.set(element, key);
	};
	// A field's text is called as its field is.
	for (const field of fields) for (const { element, param } of field.set) if (param === "content") call(element, field.id);
	for (const element of clipList(content.tracks)) call(element.id, KINDS[element.type] ?? element.type);
	const groups = new Map<string, string>();
	const shortGroup = (groupId: string) => groups.get(groupId) ?? groups.set(groupId, `group${groups.size + 1}`).get(groupId)!;
	// Called by a short name in the file, and not by its id in the project.
	const shown: Record<string, TemplatePicture> = {}, shownAs = new Map<string, string>();
	const shortPicture = (mediaId: string) => {
		const known = shownAs.get(mediaId), found = pictures?.get(mediaId);
		if (known || !mediaId) return known ?? "";
		if (!found) throw new Error("a picture of the template was not read");
		const key = `picture${shownAs.size + 1}`;
		shownAs.set(mediaId, key);
		shown[key] = found.picture;
		return key;
	};
	/** What a property gets from the one it follows is worked out again where the file is read. */
	const linked = (element: TimelineElement) => {
		const animations = animationsOfCopy(storableClip(element).animations, (id) => keys.get(id));
		return animations && { animations: withLinksAlone(animations) };
	};
	const short = <E extends TimelineElement>(element: E): E => ({
		...storableClip(element), id: keys.get(element.id)!,
		...(element.type === "image" && { mediaId: shortPicture(element.mediaId) }),
		...(element.groupId && { groupId: shortGroup(element.groupId) }),
		...(element.attachedTo && { attachedTo: { ...element.attachedTo, to: element.attachedTo.to.map((holder) => keys.get(holder) ?? holder) } }),
		...linked(element),
	});
	const tracks = mapClips(content.tracks, short);
	const usual = buildDefaultParamValues(getBuiltInElementParams({ type: "compound" }));
	const own = clip && storableClip(followingOnly(clip));
	const params = Object.fromEntries(Object.entries(own?.params ?? {}).filter(([key, value]) => value !== usual[key] && value !== "none"));
	const moved = own && (Object.keys(params).length > 0 || own.animations || own.masks?.length);
	return checkTemplateFile(JSON.parse(JSON.stringify({
		format: TEMPLATE_FORMAT, v: 1, project: CURRENT_PROJECT_VERSION, id, name, group, about: about || undefined,
		frame: { width: frame.width, height: frame.height }, in: timing.in, out: timing.out,
		fields: fields.map(({ set, ...field }) => ({ ...field, set: set.map((target) => ({ ...target, element: keys.get(target.element) ?? target.element })) })),
		space: content.space,
		tracks: { ...tracks, overlay: tracks.overlay.filter(({ elements }) => elements.length > 0), audio: [] } satisfies SceneTracks,
		pictures: shownAs.size > 0 ? shown : undefined,
		clip: moved ? { params, animations: own.animations, masks: own.masks } : undefined,
		strip,
	})));
}
