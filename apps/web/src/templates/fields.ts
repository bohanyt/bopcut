// The fields of a template: each shows and writes properties of the clips inside, so a field and the picture
// cannot disagree (pure).
import { hasKeyframesForPath } from "@/animation";
import { buildGraphicParamPath } from "@/animation/graphic-param-channel";
import { getGraphicDefinition } from "@/graphics";
import { BOX_FIT, type PictureBox, readPictureBox } from "@/media/picture-box";
import { coerceParamValue, parseColorToLinearRgba, type ParamDefinition, type ParamValue } from "@/params";
import { getElementParam, getElementParams, readElementParamValue, writeElementParamValue, type ElementParamDefinition } from "@/params/registry";
import { reconcileCaptionEdit } from "@/text/caption";
import type { SceneTracks, TimelineElement, TimelineTrack, TScene } from "@/timeline";
import { canElementBeHidden } from "@/timeline/element-utils";
import { recordHumanTrackEdit } from "@/timeline/human-fields";
import { followersUpToDate } from "@/timeline/property-follow";
import { clipList, mapClips, mapTracks } from "./tracks";
import type { TemplateField, TemplateTarget } from "./types";

export type TemplateFieldKind = "text" | "color" | "number" | "choice" | "switch" | "font" | "picture";

export type TemplateFieldState = {
	field: TemplateField;
	kind: TemplateFieldKind;
	/** The property behind it: its limits and options. */
	param: ParamDefinition;
	/** null: its properties differ. */
	value: ParamValue | null;
	/** One of its properties has keyframes inside the clip: they decide, so it is not set here. */
	animated: boolean;
};

const KINDS: Partial<Record<ParamDefinition["type"], TemplateFieldKind>> = {
	text: "text", color: "color", number: "number", select: "choice", boolean: "switch", font: "font", picture: "picture",
};

/** A part that can be left out: on shows it. */
const SHOWN: ElementParamDefinition = { key: "hidden", labelKey: "template.shown", type: "boolean", default: true, keyframable: false };

/** The picture of a clip. Without one the clip is hidden: an empty field shows nothing, also in an older bopcut. */
const PICTURE: ElementParamDefinition = { key: "mediaId", labelKey: "template.picture", type: "picture", default: "", keyframable: false };

/** The clip to ask for the settings it has: those of an image are also a 3D model's, which a picture does nothing with. */
export const asPicture = (element: TimelineElement): TimelineElement => (element.type === "image" ? { ...element, type: "sticker", stickerId: "" } : element);

type Property = { param: ParamDefinition; path: string | null; read: (element: TimelineElement) => ParamValue | null; write: (element: TimelineElement, value: ParamValue) => TimelineElement };

function propertyOf(element: TimelineElement, key: string): Property | null {
	if (key === "hidden") {
		return canElementBeHidden(element) ? {
			param: SHOWN, path: null,
			read: (clip) => !(clip as { hidden?: boolean }).hidden,
			write: (clip, shown) => ({ ...clip, hidden: !shown }) as TimelineElement,
		} : null;
	}
	if (key === "mediaId") {
		return element.type === "image" ? {
			param: PICTURE, path: null,
			read: (clip) => (clip.type === "image" ? clip.mediaId : null),
			write: (clip, picture) => {
				if (clip.type !== "image") return clip;
				const hidden = picture === "" || (clip.mediaId !== "" && clip.hidden);
				return { ...clip, mediaId: String(picture), hidden };
			},
		} : null;
	}
	const param = getElementParam({ element: asPicture(element), key });
	if (param) {
		return {
			param, path: param.keyframable === false ? null : key,
			read: (clip) => readElementParamValue({ element: clip, param }),
			write: (clip, value) => writeElementParamValue({ element: clip, param, value }),
		};
	}
	if (element.type !== "graphic") return null;
	const own = getGraphicDefinition({ definitionId: element.definitionId }).params.find((candidate) => candidate.key === key);
	return own ? {
		param: own, path: own.keyframable === false ? null : buildGraphicParamPath({ paramKey: key }),
		read: (clip) => clip.params[key] ?? own.default,
		write: (clip, value) => ({ ...clip, params: { ...clip.params, [key]: value } }) as TimelineElement,
	} : null;
}

export const fieldKindOf = ({ type }: ParamDefinition): TemplateFieldKind | undefined => KINDS[type];

/** Every property of a clip that a field could set, as it is now. */
export function templateProperties(element: TimelineElement): { param: ParamDefinition; value: ParamValue | null; animated: boolean }[] {
	const keys = [
		"mediaId", "hidden", ...getElementParams({ element: asPicture(element) }).map(({ key }) => key),
		...(element.type === "graphic" ? getGraphicDefinition({ definitionId: element.definitionId }).params.map(({ key }) => key) : []),
	];
	return [...new Set(keys)].flatMap((key) => {
		const property = propertyOf(element, key);
		return property ? [{ param: property.param, value: property.read(element), animated: isAnimated(element, property) }] : [];
	});
}

const isAnimated = ({ animations }: TimelineElement, { path }: Property) => !!path && hasKeyframesForPath({ animations, propertyPath: path });

const elementsById = (tracks: SceneTracks) => new Map(clipList(tracks).map((element) => [element.id, element] as const));

type Target = { target: TemplateTarget; element: TimelineElement; property: Property };

function targetsOf(field: TemplateField, elements: Map<string, TimelineElement>): Target[] {
	return field.set.flatMap((target) => {
		const element = elements.get(target.element);
		const property = element && propertyOf(element, target.param);
		return property ? [{ target, element, property }] : [];
	});
}

export const sameValue = (a: ParamValue | null, b: ParamValue | null) =>
	a === b || (typeof a === "string" && typeof b === "string" && a.startsWith("#") && a.toLowerCase() === b.toLowerCase());

/** The fields of a template as they are now. One whose clips are all gone is left out. */
export function readTemplateFields({ template, tracks }: Pick<TScene, "template" | "tracks">): TemplateFieldState[] {
	if (!template) return [];
	const elements = elementsById(tracks);
	return template.fields.flatMap((field): TemplateFieldState[] => {
		const targets = targetsOf(field, elements);
		const [first, ...others] = targets.filter(({ target }) => !target.as);
		const kind = first && KINDS[first.property.param.type];
		if (!first || !kind) return [];
		const value = first.property.read(first.element);
		return [{
			field, kind, param: first.property.param,
			value: others.every(({ element, property }) => sameValue(property.read(element), value)) ? value : null,
			animated: targets.some(({ element, property }) => isAnimated(element, property)),
		}];
	});
}

/** Whether it is a template with words to fill in. */
export const hasTextField = (scene: TScene): boolean => readTemplateFields(scene).some(({ kind, animated }) => kind === "text" && !animated);

/** The fields all of these templates have, by id and kind: `value` is null when they differ. */
export function sharedTemplateFields(contents: readonly TScene[]): TemplateFieldState[] {
	const [first = [], ...others] = contents.map(readTemplateFields);
	return first.flatMap((state) => {
		const theirs = others.map((states) => states.find(({ field, kind }) => field.id === state.field.id && kind === state.kind));
		if (theirs.some((other) => !other)) return [];
		return [{
			...state,
			value: theirs.every((other) => other!.value !== null && sameValue(other!.value, state.value)) ? state.value : null,
			animated: state.animated || theirs.some((other) => other!.animated),
		}];
	});
}

const DARK_INK = "#111111", LIGHT_INK = "#FFFFFF";
const luminance = (color: string): number | null => {
	const rgb = parseColorToLinearRgba({ color });
	return rgb && 0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b;
};

/** The text color that reads best on `color`: near black or white. */
export function inkOn(color: string): string {
	const [on, dark] = [luminance(color), luminance(DARK_INK)!];
	if (on === null) return DARK_INK;
	return 1.05 / (on + 0.05) > (on + 0.05) / (dark + 0.05) ? LIGHT_INK : DARK_INK;
}

/**
 * The content with these fields filled in, by field id. Throws for a field it does not have, for a value the
 * property cannot take, and for one whose property is animated.
 */
export function fillTemplate(scene: TScene, values: Record<string, unknown>): TScene {
	const { template } = scene;
	if (!template) throw new Error("not a template");
	const elements = elementsById(scene.tracks);
	const changed = new Set<string>();
	const states = new Map(readTemplateFields(scene).map((state) => [state.field.id, state]));
	for (const [id, given] of Object.entries(values)) {
		const state = states.get(id);
		if (!state) throw new Error(`no field "${id}" (it has ${[...states.keys()].join(", ") || "none"})`);
		if (state.animated) throw new Error(`field "${id}" is animated inside the clip`);
		const value = coerceParamValue({ param: state.param, value: given });
		if (value === null || (state.kind === "color" && luminance(String(value)) === null)) throw new Error(`field "${id}" cannot be ${JSON.stringify(given)}`);
		// Read again for each: an earlier field can have changed the same clip.
		for (const { target, property } of targetsOf(state.field, elements)) {
			const element = elements.get(target.element)!;
			const next = target.as === "ink" ? inkOn(String(value)) : coerceParamValue({ param: property.param, value });
			if (next === null || sameValue(property.read(element), next)) continue;
			const written = property.write(element, next);
			elements.set(element.id, element.type === "text" && written.type === "text" && target.param === "content" ? reconcileCaptionEdit(element, written) : written);
			changed.add(element.id);
		}
	}
	if (changed.size === 0) return scene;
	const change = <T extends TimelineTrack>(track: T): T => (track.elements.some(({ id }) => changed.has(id))
		? { ...track, elements: track.elements.map((element) => elements.get(element.id) ?? element) } as T : track);
	return { ...scene, tracks: followersUpToDate(mapTracks(scene.tracks, change)), updatedAt: new Date() };
}

/**
 * The content as its design has it: what its fields have now is the design's own, and what is filled in from here on
 * is not. Nor is what `isFilled` says: words given that are the design's too, and those of a clip that became one.
 */
export function asMade(scene: TScene, isFilled: (state: TemplateFieldState) => boolean): TScene {
	const { template } = scene;
	if (!template?.from) return scene;
	const values = Object.fromEntries(readTemplateFields(scene).flatMap((state) => (state.value === null || state.animated || isFilled(state) ? [] : [[state.field.id, state.value]])));
	return { ...scene, template: { ...template, from: { ...template.from, made: { in: template.in, out: template.out, values } } } };
}

/** The same filled in by the person: an agent's later draft leaves it as it is. */
export const fillByPerson = (scene: TScene, values: Record<string, unknown>): TScene => byPerson(scene, fillTemplate(scene, values));

/** `after`, with what differs from `before` noted as the person's. */
export const byPerson = (before: TScene, after: TScene): TScene => (after === before ? before : { ...after, tracks: recordHumanTrackEdit(before.tracks, after.tracks) });

/** What a field changes of a clip, by the name the person's changes are noted with (`humanFields`); "unmanaged": it has none. */
export const notedAs = (clip: TimelineElement, param: string) =>
	(param === "hidden" || param === "mediaId" ? "unmanaged" : param === "content" && clip.type === "text" && clip.caption ? "caption" : `params.${param}`);

/** Whether the person filled this field in, of a template an agent placed. */
export const isByPerson = ({ template, tracks }: TScene, fieldId: string): boolean => {
	const set = template?.fields.find(({ id }) => id === fieldId)?.set ?? [];
	return clipList(tracks).some((clip) => set.some(({ element, param }) => element === clip.id && clip.humanFields?.includes(notedAs(clip, param))));
};

/** The clips a field shows its picture in, those that have a box. */
const boxedClips = ({ template, tracks }: Pick<TScene, "template" | "tracks">, fieldId: string) => {
	const set = new Set(template?.fields.find(({ id }) => id === fieldId)?.set.flatMap(({ element, param }) => (param === "mediaId" ? [element] : [])));
	return clipList(tracks).filter((element) => element.type === "image" && set.has(element.id) && readPictureBox(element.params));
};

/** How the picture of a field lies in its box: null when that differs, undefined when there is no box. */
export function pictureFit(scenes: readonly TScene[], fieldId: string): PictureBox["fit"] | null | undefined {
	const [first, ...others] = scenes.flatMap((scene) => boxedClips(scene, fieldId)).map(({ params }) => readPictureBox(params)!.fit);
	return others.every((fit) => fit === first) ? first : null;
}

/** The picture of a field whole in its box, or covering it. */
export function fitPicture(scene: TScene, fieldId: string, fit: PictureBox["fit"]): TScene {
	const clips = new Set(boxedClips(scene, fieldId).filter(({ params }) => readPictureBox(params)!.fit !== fit).map(({ id }) => id));
	if (clips.size === 0) return scene;
	return { ...scene, tracks: mapClips(scene.tracks, (element) => (clips.has(element.id) ? { ...element, params: { ...element.params, [BOX_FIT]: fit } } : element)), updatedAt: new Date() };
}

/** The same as the person chose it. */
export const fitByPerson: typeof fitPicture = (scene, fieldId, fit) => byPerson(scene, fitPicture(scene, fieldId, fit));

/** A template on the timeline as `set` takes it: what its fields have now (null: their clips differ). Animated ones are left out. */
export function templateFacts(scene: TScene): { id?: string; fields: Record<string, ParamValue | null> } | undefined {
	if (!scene.template) return undefined;
	const { from } = scene.template;
	return {
		...(from && { id: from.id }),
		fields: Object.fromEntries(readTemplateFields(scene).filter(({ animated }) => !animated).map(({ field, value }) => [field.id, value])),
	};
}
