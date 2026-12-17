// A template as a file: `<workspace>/templates/<id>.bopcut-template.json`. Its clips are stored as a project
// stores them, with short names in place of ids and nothing of the project around them. One check reads them all,
// also one from a stranger: only what is known here gets through, in its own limits (pure).
import { getChannelEntriesFromData, isCompositeChannelData, isLeafChannelData } from "@/animation/channel-data";
import { ANIMATION_IN_TYPES, ANIMATION_OUT_TYPES, checkPresetParams, MAX_PRESET_SECONDS, MIN_PRESET_SECONDS, PRESET_PARAM } from "@/animation/presets";
import { followingChannels, MOST_DELAY } from "@/animation/follow";
import type { ElementAnimations, PropertyFollow, PropertyRule } from "@/animation/types";
import { elementsById, holdersAbove } from "@/attach/follow";
import { POSE_KEYS } from "@/attach/pose";
import { effectClipTypes, effectsRegistry, registerDefaultEffects } from "@/effects";
import type { Effect } from "@/effects/types";
import { getGraphicDefinition, graphicsRegistry, registerDefaultGraphics } from "@/graphics";
import { buildDefaultMaskInstance, getMaskDefinition, registerDefaultMasks } from "@/masks";
import { parseFreeformPath } from "@/masks/freeform/path";
import { MASK_MODES } from "@/masks/modes";
import type { Mask, MaskType } from "@/masks/types";
import { clampToNumberRange, coerceParamValue, parseColorToLinearRgba, type ParamDefinition, type ParamValue, type ParamValues } from "@/params";
import { boxParamDefinition, readPictureBox } from "@/media/picture-box";
import { getElementParam } from "@/params/registry";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations/version";
import { calculateTotalDuration } from "@/timeline";
import type { CompoundElement, SceneTracks, TimelineElement, TimelineTrack, TScene } from "@/timeline";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import { chainBetween, followersUpToDate, numberTarget } from "@/timeline/property-follow";
import { mediaTimeFromSeconds, mediaTimeToSeconds, TICKS_PER_SECOND } from "@/wasm";
import type { Frame } from "./definition";
import { asPicture, readTemplateFields } from "./fields";
import { checkPicture, PICTURE_LIMITS, type TemplatePicture } from "./picture-data";
import { clipList } from "./tracks";
import type { TemplateField, TemplateTarget } from "./types";

export const TEMPLATE_FORMAT = "bopcut-template";
export const TEMPLATE_EXTENSION = ".bopcut-template.json";
export const FILE_GROUPS = ["names", "titles", "cards", "other"] as const;
export type FileGroup = (typeof FILE_GROUPS)[number];

export const TEMPLATE_LIMITS = {
	bytes: 8 * 1024 * 1024, clips: 60, layers: 60, keyframes: 2000, letters: 2000, fields: 20, seconds: 30,
	name: 60, about: 200, strip: 1024 * 1024, drawing: 64 * 1024,
} as const;

export type TemplateFile = {
	format: typeof TEMPLATE_FORMAT;
	v: 1;
	/** The project format its clips are in. */
	project: number;
	id: string;
	name: string;
	group: FileGroup;
	about?: string;
	frame: Frame;
	/** Seconds: the whole, and the start and the end that keep their length. */
	duration: number;
	in: number;
	out: number;
	fields: TemplateField[];
	/** The fonts its texts are set in. */
	fonts: string[];
	space?: "3d";
	tracks: SceneTracks;
	/** Its pictures, by the name its picture clips have in place of a media id. */
	pictures?: Record<string, TemplatePicture>;
	/** How the clip that shows it was placed, turned and moved as a whole, when it was. */
	clip?: Pick<CompoundElement, "params" | "animations" | "masks">;
	/** 16 small pictures of it playing, as one WebP data URL. */
	strip?: string;
};

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => !!value && typeof value === "object" && !Array.isArray(value);
const fail = (message: string): never => {
	throw new Error(message);
};
const shown = (value: unknown) => (typeof value === "string" ? `“${value.slice(0, 60)}”` : (JSON.stringify(value) ?? "nothing").slice(0, 60));

/** The file's own id, also the stem of its file name: it can never lead out of the folder. */
export const TEMPLATE_ID = /^[\p{L}\p{N}][\p{L}\p{N}_-]{0,63}$/u;
const KEY = /^(?!__proto__$)[A-Za-z0-9_-]{1,64}$/;
const CONTROLS = /[\u0000-\u001f\u007f]/;

/** A text as the name of a template: on one line, and not longer than a name can be. */
export const toFileName = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, TEMPLATE_LIMITS.name).trimEnd();

function textOf(value: unknown, what: string, most: number): string {
	if (typeof value !== "string" || !value.trim() || value.length > most || CONTROLS.test(value)) return fail(`${what} must be a text of 1 to ${most} characters`);
	return value.trim();
}
function numberOf(value: unknown, what: string, from: number, to: number): number {
	return typeof value === "number" && Number.isFinite(value) && value >= from && value <= to ? value : fail(`${what} must be a number from ${from} to ${to}`);
}
/** A number of ticks: how long something is, or when. */
function ticks(value: unknown, what: string, from = 0): never {
	return Math.round(numberOf(value, what, from, TEMPLATE_LIMITS.seconds * 120 * TICKS_PER_SECOND)) as never;
}
/** The keys of `value` that are none of `known`: the first one is an error. */
function onlyKnown(value: Json, known: readonly string[], what: string): void {
	const other = Object.keys(value).find((key) => !known.includes(key) && value[key] !== undefined);
	if (other) fail(`${what} has something this bopcut does not know: ${shown(other)}`);
}

/** The value as it may be stored: of its own kind, within its limits (a number is not rounded to its step). */
function paramValue(param: ParamDefinition, value: unknown, what: string): ParamValue {
	if (param.type === "number") {
		if (typeof value !== "number" || !Number.isFinite(value)) return fail(`${what} must be a number`);
		const { min, max = 1e9, minMagnitude, displayMultiplier: scale = 1 } = param;
		return clampToNumberRange({ value, min: min / scale, max: max / scale, minMagnitude });
	}
	// A LUT is a file of the project it was made in.
	if (param.type === "lut") return value === "" ? value : fail(`${what}: a template cannot hold a LUT file`);
	const coerced = coerceParamValue({ param, value });
	if (coerced === null || (param.type === "color" && !parseColorToLinearRgba({ color: String(coerced) }))) return fail(`${what} cannot be ${shown(value)}`);
	if (typeof coerced === "string") {
		const most = param.key === "svg" || param.key === "d" || param.type === "curve" ? TEMPLATE_LIMITS.drawing : param.key === "content" ? TEMPLATE_LIMITS.letters : 200;
		if (coerced.length > most) return fail(`${what} is longer than ${most} characters`);
		if (param.type === "font" && /["\\;{}<>]/.test(coerced)) return fail(`${what} cannot be ${shown(value)}`);
	}
	return coerced;
}

const PRESETS: Record<string, readonly string[] | "seconds"> = {
	[PRESET_PARAM.in]: ["none", ...ANIMATION_IN_TYPES],
	[PRESET_PARAM.out]: ["none", ...ANIMATION_OUT_TYPES],
	[PRESET_PARAM.inDuration]: "seconds",
	[PRESET_PARAM.outDuration]: "seconds",
};

/** The setting `key` of a clip; undefined for one its kind does not have. */
function settingOf(element: TimelineElement, key: string): ParamDefinition | undefined {
	if (element.type === "effect") return effectsRegistry.get(element.effectType).params.find((param) => param.key === key);
	if (element.type === "image") return boxParamDefinition(key) ?? getElementParam({ element: asPicture(element), key }) ?? undefined;
	const own = getElementParam({ element, key });
	if (own || element.type !== "graphic") return own ?? undefined;
	return getGraphicDefinition({ definitionId: element.definitionId }).params.find((param) => param.key === key);
}

function paramsOf(element: TimelineElement, given: unknown, what: string): ParamValues {
	if (!isObject(given)) return fail(`${what} has no settings`);
	const params: ParamValues = {};
	for (const [key, value] of Object.entries(given)) {
		const preset = Object.hasOwn(PRESETS, key) ? PRESETS[key] : undefined;
		if (preset && element.type !== "effect") {
			const known = preset === "seconds" ? typeof value === "number" && value >= MIN_PRESET_SECONDS && value <= MAX_PRESET_SECONDS : preset.includes(value as string);
			params[key] = known ? (value as ParamValue) : fail(`${what}: ${key} cannot be ${shown(value)}`);
			continue;
		}
		const param = settingOf(element, key) ?? fail(`${what} has a setting this bopcut does not know: ${shown(key)}`);
		params[key] = paramValue(param, value, `${what}: ${key}`);
	}
	return params;
}

function ruleOf(given: unknown, what: string): PropertyRule {
	if (!isObject(given)) return fail(`${what}: not a rule`);
	switch (given.kind) {
		case "loop":
			return given.mode === "repeat" || given.mode === "mirror" ? { kind: "loop", mode: given.mode } : fail(`${what}: not a loop`);
		case "wiggle":
			return {
				kind: "wiggle",
				// Below 0 on one that followed another clip the other way round.
				amount: numberOf(given.amount, `${what}: amount`, -1e6, 1e6),
				perSecond: numberOf(given.perSecond, `${what}: perSecond`, 0.1, 30),
				seed: Math.round(numberOf(given.seed, `${what}: seed`, 0, 1e9)),
				...(given.shift !== undefined && { shift: Math.round(numberOf(given.shift, `${what}: shift`, -1e12, 1e12)) }),
			};
		case "sway":
			return {
				kind: "sway",
				amount: numberOf(given.amount, `${what}: amount`, 0, 1e6),
				seconds: numberOf(given.seconds, `${what}: seconds`, 0.1, 600),
				...(given.shift !== undefined && { shift: Math.round(numberOf(given.shift, `${what}: shift`, -1e12, 1e12)) }),
			};
		case "spring":
			return { kind: "spring", past: numberOf(given.past, `${what}: past`, 0, 2), settle: numberOf(given.settle, `${what}: settle`, 0.05, 10) };
		default:
			return fail(`${what}: not a rule this bopcut knows`);
	}
}

function followOfFile(given: unknown, what: string): PropertyFollow {
	if (!isObject(given) || !Array.isArray(given.to) || !given.to.length || !given.to.every((id) => typeof id === "string") || typeof given.path !== "string") return fail(`${what}: follows nothing`);
	return {
		to: given.to as string[], path: given.path,
		amount: numberOf(given.amount, `${what}: amount`, -1e6, 1e6), offset: numberOf(given.offset, `${what}: offset`, -1e9, 1e9), delay: numberOf(given.delay, `${what}: delay`, -MOST_DELAY, MOST_DELAY),
	};
}

/** The keyframes of a clip, whose settings, effects and masks are checked already. `count` counts those of the whole file. */
function animationsOf(element: TimelineElement, given: unknown, what: string, count: { keys: number }): ElementAnimations | undefined {
	if (given === undefined) return undefined;
	if (!isObject(given)) return fail(`${what}: not keyframes`);
	const animations: ElementAnimations = {};
	for (const [path, data] of Object.entries(given)) {
		if (data === undefined) continue;
		const where = `${what}: keyframes of ${path.slice(0, 80)}`;
		const target = resolveAnimationTarget({ element, path }) ?? fail(`${where}: nothing this bopcut can animate`);
		const range = target.numericRanges?.value;
		const handle = (value: unknown) => {
			if (value === undefined) return undefined;
			if (!isObject(value)) return fail(`${where}: not a curve`);
			return { dt: Math.round(numberOf(value.dt, where, -1e12, 1e12)) as never, dv: numberOf(value.dv, where, -1e9, 1e9) };
		};
		const channel = (value: unknown, scalar: boolean) => {
			if (!isObject(value) || !Array.isArray(value.keys)) return fail(`${where}: not a list`);
			onlyKnown(value, ["keys", "rule", "extrapolation", "follow"], where);
			// Its keyframes are worked out once all clips are there.
			if (scalar && value.follow !== undefined) return { keys: [], follow: followOfFile(value.follow, where) };
			count.keys += value.keys.length;
			if (count.keys > TEMPLATE_LIMITS.keyframes) return fail(`a template has at most ${TEMPLATE_LIMITS.keyframes} keyframes`);
			const keys = value.keys.map((key: unknown, index) => {
				if (!isObject(key)) return fail(`${where}: not a keyframe`);
				const base = { id: `k${index}`, time: Math.round(numberOf(key.time, where, -1e12, 1e12)) as never };
				if (!scalar) {
					const held = target.coerceValue({ value: key.value as ParamValue });
					if (held === null || typeof held === "number" || (typeof held === "string" && held.length > 200)) return fail(`${where}: cannot be ${shown(key.value)}`);
					return { ...base, value: held };
				}
				const number = numberOf(key.value, where, -1e9, 1e9);
				if (key.segmentToNext !== "step" && key.segmentToNext !== "linear" && key.segmentToNext !== "bezier") return fail(`${where}: not a way to move`);
				if (key.tangentMode !== "auto" && key.tangentMode !== "aligned" && key.tangentMode !== "broken" && key.tangentMode !== "flat") return fail(`${where}: not a curve`);
				const [leftHandle, rightHandle] = [handle(key.leftHandle), handle(key.rightHandle)];
				return {
					...base,
					value: Math.min(range?.max ?? Infinity, Math.max(range?.min ?? -Infinity, number)),
					segmentToNext: key.segmentToNext,
					tangentMode: key.tangentMode,
					...(leftHandle && { leftHandle }),
					...(rightHandle && { rightHandle }),
				};
			});
			const beyond = value.extrapolation;
			const side = (way: unknown) => (way === "hold" || way === "linear" ? way : fail(`${where}: not a way to go on`));
			return {
				keys,
				...(scalar && value.rule !== undefined && { rule: ruleOf(value.rule, where) }),
				...(scalar && isObject(beyond) && { extrapolation: { before: side(beyond.before), after: side(beyond.after) } }),
			};
		};
		const layout = target.channelLayout;
		if (layout.kind === "leaf") {
			if (!isLeafChannelData(data as never)) return fail(`${where}: not a list`);
			animations[path] = channel(data, layout.component.valueKind === "scalar") as never;
			continue;
		}
		if (!isCompositeChannelData(data as never)) return fail(`${where}: not a color`);
		const known = new Map(layout.components.map(({ key, valueKind }) => [key as string, valueKind as string]));
		animations[path] = Object.fromEntries(
			getChannelEntriesFromData({ data: data as never }).map(([key, part]) => [key, channel(part, (known.get(key) ?? fail(`${where}: ${shown(key)}`)) === "scalar")]),
		) as never;
	}
	return Object.keys(animations).length ? animations : undefined;
}

function effectsOf(element: TimelineElement, given: unknown, what: string): Effect[] | undefined {
	if (given === undefined) return undefined;
	if (!Array.isArray(given) || given.length > 20) return fail(`${what}: not a list of effects`);
	const ids = new Set<string>();
	return given.map((effect: unknown): Effect => {
		if (!isObject(effect) || typeof effect.type !== "string" || !effectsRegistry.has(effect.type) || !(effectClipTypes(effect.type) as readonly string[]).includes(element.type)) {
			return fail(`${what} has an effect this bopcut does not know: ${shown(isObject(effect) ? effect.type : effect)}`);
		}
		const { type } = effect;
		onlyKnown(effect, ["id", "type", "params", "enabled"], `${what}: ${type}`);
		const id = typeof effect.id === "string" && KEY.test(effect.id) && !ids.has(effect.id) ? effect.id : fail(`${what}: ${type} needs a name of its own`);
		ids.add(id);
		const settings = effectsRegistry.get(type).params;
		const params: ParamValues = {};
		for (const [key, value] of Object.entries(isObject(effect.params) ? effect.params : {})) {
			const param = settings.find((candidate) => candidate.key === key) ?? fail(`${what}: ${type} has a setting this bopcut does not know: ${shown(key)}`);
			params[key] = paramValue(param, value, `${what}: ${type} ${key}`);
		}
		return { id, type, params, enabled: effect.enabled !== false };
	});
}

const MASKS: readonly MaskType[] = ["rectangle", "ellipse", "split", "cinematic-bars", "heart", "diamond", "star", "text", "freeform"];

function masksOf(given: unknown, what: string): Mask[] | undefined {
	if (given === undefined) return undefined;
	if (!Array.isArray(given) || given.length > 20) return fail(`${what}: not a list of masks`);
	const ids = new Set<string>();
	return given.map((mask: unknown): Mask => {
		if (!isObject(mask) || !MASKS.includes(mask.type as MaskType) || !isObject(mask.params)) return fail(`${what} has a mask this bopcut does not know`);
		const type = mask.type as MaskType;
		const where = `${what}: ${type} mask`;
		onlyKnown(mask, ["id", "type", "mode", "params"], where);
		const id = typeof mask.id === "string" && KEY.test(mask.id) && !ids.has(mask.id) ? mask.id : fail(`${where} needs a name of its own`);
		ids.add(id);
		const mode = mask.mode === undefined ? undefined : (MASK_MODES.find((known) => known === mask.mode) ?? fail(`${where}: ${shown(mask.mode)}`));
		const defaults = buildDefaultMaskInstance({ maskType: type }).params as unknown as Json;
		const definitions = getMaskDefinition(type).params as ParamDefinition[];
		const params: Json = {};
		for (const [key, value] of Object.entries(mask.params)) {
			const param = definitions.find((candidate) => candidate.key === key);
			const usual = key === "canvasLocked" ? false : Object.hasOwn(defaults, key) ? defaults[key] : undefined;
			if (key === "path") params[key] = pathOf(value, where);
			else if (param) params[key] = paramValue(param, value, `${where}: ${key}`);
			else if (usual === undefined) return fail(`${where} has a setting this bopcut does not know: ${shown(key)}`);
			else if (typeof value !== typeof usual || (typeof value === "string" && value.length > TEMPLATE_LIMITS.letters)) return fail(`${where}: ${key} cannot be ${shown(value)}`);
			else params[key] = typeof value === "number" ? numberOf(value, `${where}: ${key}`, -1e6, 1e6) : value;
		}
		return { id, type, ...(mode && { mode }), params: { ...defaults, ...params } } as unknown as Mask;
	});
}

/** The points of a drawn mask. */
function pathOf(value: unknown, what: string) {
	if (!Array.isArray(value) || value.length > 500) return fail(`${what}: not a drawn shape`);
	const points = parseFreeformPath({ path: JSON.stringify(value) });
	if (points.length !== value.length) return fail(`${what}: not a drawn shape`);
	return points.map(({ x, y, inX, inY, outX, outY }, index) => {
		const [a, b, c, d, e, f] = [x, y, inX, inY, outX, outY].map((number) => numberOf(number, what, -1e6, 1e6));
		return { id: `p${index}`, x: a, y: b, inX: c, inY: d, outX: e, outY: f };
	});
}

const STICKER = /^(icons:[a-z0-9-]+:[a-z0-9-]+|(flags|shapes):[A-Za-z0-9_-]{1,60})$/;
const CLIP_KEYS = [
	"id", "name", "type", "startTime", "duration", "trimStart", "trimEnd", "sourceDuration", "params", "animations", "hidden", "locked", "groupId",
	"attachedTo", "effects", "masks", "caption", "definitionId", "stickerId", "intrinsicWidth", "intrinsicHeight", "effectType",
];
const clipKeys = (type: unknown) => (type === "image" ? [...CLIP_KEYS, "mediaId"] : CLIP_KEYS);

/** A clip with only what a file can hold: settings from an older or newer bopcut and what ties it to its project go. */
export function storableClip<T extends TimelineElement>(element: T): T {
	const kept = Object.fromEntries(clipKeys(element.type).flatMap((key) => {
		const value = (element as unknown as Json)[key];
		return value === undefined || value === false ? [] : [[key, value]];
	})) as unknown as T;
	const params = Object.fromEntries(Object.entries(element.params).filter(([key]) => (Object.hasOwn(PRESETS, key) ? element.type !== "effect" : settingOf(element, key))));
	const animations = Object.entries(element.animations ?? {}).filter(([path, data]) => data && resolveAnimationTarget({ element, path }));
	delete kept.animations;
	return { ...kept, params, ...(animations.length > 0 && { animations: Object.fromEntries(animations) }) };
}

/** What is counted of the whole file while its clips are read, and the names of its pictures. */
type Count = { keys: number; pictures: ReadonlySet<string> };

function clipOf(given: unknown, count: Count): TimelineElement {
	if (!isObject(given)) return fail("a template has something in it that is no clip");
	const what = shown(typeof given.name === "string" ? given.name : "a clip");
	onlyKnown(given, clipKeys(given.type), what);
	const base = {
		id: typeof given.id === "string" && KEY.test(given.id) ? given.id : fail(`${what} needs a name of its own`),
		name: typeof given.name === "string" ? given.name.slice(0, 200) : "",
		startTime: ticks(given.startTime, `${what}: startTime`),
		duration: ticks(given.duration, `${what}: duration`, 1),
		trimStart: ticks(given.trimStart ?? 0, `${what}: trimStart`),
		trimEnd: ticks(given.trimEnd ?? 0, `${what}: trimEnd`),
		...(given.sourceDuration !== undefined && { sourceDuration: ticks(given.sourceDuration, `${what}: sourceDuration`) }),
		...(given.locked === true && { locked: true }),
		...(given.hidden === true && { hidden: true }),
		...(typeof given.groupId === "string" && KEY.test(given.groupId) && { groupId: given.groupId }),
	};
	switch (given.type) {
		case "text":
			return finished({ ...base, type: "text", params: {}, ...(given.caption !== undefined && { caption: captionOf(given.caption, what) }) } as TimelineElement, given, what, count);
		case "graphic": {
			registerDefaultGraphics();
			const { definitionId } = given;
			if (typeof definitionId !== "string" || !graphicsRegistry.has(definitionId)) return fail(`${what} is a shape this bopcut does not know: ${shown(definitionId)}`);
			return finished({ ...base, type: "graphic", definitionId, params: {} } as TimelineElement, given, what, count);
		}
		case "sticker": {
			const { stickerId, intrinsicWidth, intrinsicHeight } = given;
			if (typeof stickerId !== "string" || !STICKER.test(stickerId)) return fail(`${what} is a sticker this bopcut does not know: ${shown(stickerId)}`);
			return finished({
				...base, type: "sticker", stickerId, params: {},
				...(intrinsicWidth !== undefined && { intrinsicWidth: numberOf(intrinsicWidth, what, 1, 10_000) }),
				...(intrinsicHeight !== undefined && { intrinsicHeight: numberOf(intrinsicHeight, what, 1, 10_000) }),
			} as TimelineElement, given, what, count);
		}
		case "image": {
			const { mediaId } = given;
			if (typeof mediaId !== "string" || (mediaId && !count.pictures.has(mediaId))) return fail(`${what} shows a picture that is not in the file`);
			const clip = finished({ ...base, type: "image", mediaId, ...(!mediaId && { hidden: true }), params: {} } as TimelineElement, given, what, count);
			// Without it nobody could lay the template out who has not opened the picture.
			return readPictureBox(clip.params) ? clip : fail(`${what} does not say what shape its picture has (box.shape)`);
		}
		case "effect": {
			const { effectType } = given;
			if (typeof effectType !== "string" || !effectsRegistry.has(effectType)) return fail(`${what} is an effect this bopcut does not know: ${shown(effectType)}`);
			return finished({ ...base, type: "effect", effectType, params: {} } as TimelineElement, given, what, count);
		}
		default:
			return fail(`${what}: a template cannot hold a clip of the kind ${shown(given.type)}`);
	}
}

/** The clip with its settings, effects, masks and keyframes: a keyframe can name an effect or a mask, so those come first. */
function finished<T extends TimelineElement>(element: T, given: Json, what: string, count: { keys: number }): T {
	const effects = element.type === "effect" || element.type === "compound" ? undefined : effectsOf(element, given.effects, what);
	const masks = element.type === "effect" ? undefined : masksOf(given.masks, what);
	const params = paramsOf(element, given.params, what);
	const whole = { ...element, params, ...(effects?.length && { effects }), ...(masks?.length && { masks }) } as T;
	checkPresetParams(whole, params);
	const animations = animationsOf(whole, given.animations, what, count);
	return { ...whole, ...(animations && { animations }) };
}

function captionOf(given: unknown, what: string) {
	if (!isObject(given) || !Array.isArray(given.words) || given.words.length > 500) return fail(`${what}: not words of a subtitle`);
	const most = TEMPLATE_LIMITS.seconds * 120;
	return {
		approximate: given.approximate === true,
		words: given.words.map((word: unknown) => {
			if (!isObject(word) || typeof word.text !== "string" || word.text.length > 200) return fail(`${what}: not words of a subtitle`);
			return {
				text: word.text, start: numberOf(word.start, what, 0, most), end: numberOf(word.end, what, 0, most),
				...(word.highlight === true && { highlight: true }), ...(word.approximate === true && { approximate: true }),
			};
		}),
	};
}

/** The other clips a clip is attached to, once all of them are known. */
function attachedOf(given: unknown, ids: ReadonlySet<string>, what: string) {
	const { to, rest }: Json = isObject(given) ? given : {};
	if (!Array.isArray(to) || !to.length || !to.every((id) => ids.has(id)) || !isObject(rest)) return fail(`${what} is attached to a clip that is not there`);
	return { to: to as string[], rest: Object.fromEntries(POSE_KEYS.map((key) => [key, numberOf(rest[key], `${what}: ${key}`, -1e7, 1e7)])) };
}

const HOLDS: Record<string, readonly string[]> = { text: ["text"], graphic: ["graphic", "sticker"], effect: ["effect"], video: ["image"] };

function tracksOf(given: unknown, count: Count): SceneTracks {
	if (!isObject(given) || !Array.isArray(given.overlay) || !isObject(given.main)) return fail("a template needs layers");
	if (given.overlay.length > TEMPLATE_LIMITS.layers) return fail(`a template has at most ${TEMPLATE_LIMITS.layers} layers`);
	if (Array.isArray(given.audio) && given.audio.length) return fail("a template cannot hold sound");
	const ids = new Set<string>();
	const attached = new Map<string, unknown>();
	const track = (layer: unknown, index: number): TimelineTrack => {
		if (!isObject(layer) || typeof layer.type !== "string" || !Object.hasOwn(HOLDS, layer.type) || !Array.isArray(layer.elements)) return fail("a template has a layer this bopcut does not know");
		const { type } = layer;
		const elements = layer.elements
			.map((item: unknown) => {
				const element = clipOf(item, count);
				if (!HOLDS[type].includes(element.type)) return fail(`${shown(element.name)} is on a layer for another kind of clip`);
				if (ids.has(element.id)) return fail(`two clips are named ${shown(element.id)}`);
				ids.add(element.id);
				if (ids.size > TEMPLATE_LIMITS.clips) return fail(`a template has at most ${TEMPLATE_LIMITS.clips} clips`);
				if ((item as Json).attachedTo !== undefined) attached.set(element.id, (item as Json).attachedTo);
				return element;
			})
			.sort((one, other) => one.startTime - other.startTime);
		return {
			id: `track${index}`, name: typeof layer.name === "string" ? layer.name.slice(0, 100) : "", type, hidden: layer.hidden === true,
			...(type === "video" && { muted: layer.muted === true }), ...(layer.locked === true && { locked: true }), elements,
		} as unknown as TimelineTrack;
	};
	const main = track(given.main, 0);
	if (main.type !== "video") return fail("a template needs a main layer");
	const overlay = given.overlay.map((layer: unknown, index) => track(layer, index + 1));
	const link = (layer: TimelineTrack) => ({
		...layer,
		elements: layer.elements.map((element) => (attached.has(element.id) ? { ...element, attachedTo: attachedOf(attached.get(element.id), ids, shown(element.name)) } : element)),
	});
	const tracks = { overlay: overlay.map(link), main: link(main), audio: [] } as unknown as SceneTracks;
	const clips = elementsById(tracks);
	const round = attached.size > 0 && clipList(tracks).find(({ id }) => holdersAbove(id, clips).has(id));
	if (round) return fail(`${shown(round.name)} is attached to itself`);
	for (const clip of clipList(tracks)) for (const [path, { follow }] of followingChannels(clip.animations)) {
		const what = `${shown(clip.name)}: ${path.slice(0, 80)}`;
		for (const id of follow.to) {
			const followed = clips.get(id);
			if (!followed || !numberTarget(followed, follow.path)) return fail(`${what} follows something that is not there`);
			if (id === clip.id || chainBetween({ tracks, from: { id, path: follow.path }, to: { id: clip.id, path } })) return fail(`${what} follows itself`);
		}
	}
	return followersUpToDate(tracks);
}

function fieldsOf(given: unknown, tracks: SceneTracks): TemplateField[] {
	if (!Array.isArray(given) || given.length > TEMPLATE_LIMITS.fields) return fail(`a template has at most ${TEMPLATE_LIMITS.fields} fields`);
	const ids = new Set<string>();
	const clips = new Set(clipList(tracks).map(({ id }) => id));
	const fields = given.map((field: unknown): TemplateField => {
		if (!isObject(field) || typeof field.id !== "string" || !KEY.test(field.id) || ids.has(field.id) || !Array.isArray(field.set) || !field.set.length || field.set.length > 200) {
			return fail("a template has a field this bopcut cannot read");
		}
		const { id } = field;
		ids.add(id);
		return {
			id,
			name: textOf(field.name, "a field's name", TEMPLATE_LIMITS.name),
			...(field.fits !== undefined && { fits: Math.round(numberOf(field.fits, `${id}: fits`, 1, TEMPLATE_LIMITS.letters)) }),
			set: field.set.map((target: unknown): TemplateTarget => {
				if (!isObject(target) || !clips.has(target.element as string) || typeof target.param !== "string" || (target.as !== undefined && target.as !== "ink")) return fail(`field ${id} sets something that is not there`);
				return { element: target.element as string, param: target.param, ...(target.as === "ink" && { as: "ink" as const }) };
			}),
		};
	});
	const read = new Set(readTemplateFields({ template: { name: "", frame: { width: 1, height: 1 }, in: 0 as never, out: 0 as never, fields }, tracks }).map(({ field }) => field.id));
	const lost = fields.find(({ id }) => !read.has(id));
	return lost ? fail(`field ${lost.id} sets something that is not there`) : fields;
}

const STRIP = /^data:image\/webp;base64,([A-Za-z0-9+/]+={0,2})$/;
/** The pictures of a template: a WebP by its first bytes, not only by its name. */
function stripOf(given: unknown): string {
	const data = typeof given === "string" && given.length <= TEMPLATE_LIMITS.strip ? STRIP.exec(given)?.[1] : undefined;
	const head = data && data.length >= 16 ? atob(data.slice(0, 16)) : "";
	return head.startsWith("RIFF") && head.slice(8, 12) === "WEBP" ? (given as string) : fail("its pictures are not a small WebP");
}

function picturesOf(given: unknown): Map<string, TemplatePicture> {
	if (given === undefined) return new Map();
	const listed = isObject(given) ? Object.entries(given) : fail("its pictures cannot be read");
	if (listed.length > PICTURE_LIMITS.count) return fail(`a template has at most ${PICTURE_LIMITS.count} pictures`);
	return new Map(listed.map(([key, picture]) => [KEY.test(key) ? key : fail(`a picture cannot be named ${shown(key)}`), checkPicture(picture, `the picture ${shown(key)}`)]));
}

const side = (value: unknown) => Math.round(numberOf(value, "a frame's side", 2, 8192));

/** The clip that shows a template, as far as its placing: one to check `clip` against. */
const showing = (duration: number) => ({ id: "clip", type: "compound", name: "", sceneId: "", startTime: 0, duration, trimStart: 0, trimEnd: 0, params: {} }) as unknown as CompoundElement;

/**
 * A template file, checked: what it returns holds nothing that was not checked. Throws a sentence that names
 * what is wrong. A file in an older project format goes through `openTemplateFile`.
 */
export function checkTemplateFile(given: unknown): TemplateFile {
	if (!isObject(given) || given.format !== TEMPLATE_FORMAT) return fail("this is not a bopcut template");
	if (given.v !== 1 || (typeof given.project === "number" && given.project > CURRENT_PROJECT_VERSION)) return fail("this template was made with a newer bopcut");
	if (given.project !== CURRENT_PROJECT_VERSION) return fail("this template is in a project format this bopcut cannot read");
	onlyKnown(given, ["format", "v", "project", "id", "name", "group", "about", "frame", "duration", "in", "out", "fields", "fonts", "space", "tracks", "pictures", "clip", "strip"], "the template");
	registerDefaultEffects();
	registerDefaultMasks();
	const pictures = picturesOf(given.pictures);
	const count: Count = { keys: 0, pictures: new Set(pictures.keys()) };
	const tracks = tracksOf(given.tracks, count);
	const shows = new Set(clipList(tracks).flatMap((element) => (element.type === "image" && element.mediaId ? [element.mediaId] : [])));
	const length = calculateTotalDuration({ tracks });
	const duration = mediaTimeToSeconds({ time: length });
	if (length <= 0) return fail("the template is empty");
	if (duration > TEMPLATE_LIMITS.seconds) return fail(`a template is at most ${TEMPLATE_LIMITS.seconds} seconds long`);
	const frame = isObject(given.frame) ? given.frame : {};
	let clip: TemplateFile["clip"];
	if (given.clip !== undefined) {
		const own = isObject(given.clip) ? given.clip : fail("the clip cannot be read");
		onlyKnown(own, ["params", "animations", "masks"], "the clip");
		const { params, animations, masks } = finished(showing(length), own, "the clip", count);
		clip = { params, ...(animations && { animations }), ...(masks && { masks }) };
	}
	return {
		format: TEMPLATE_FORMAT, v: 1, project: CURRENT_PROJECT_VERSION,
		id: typeof given.id === "string" && TEMPLATE_ID.test(given.id) ? given.id : fail("the template's id is not valid"),
		name: textOf(given.name, "the name", TEMPLATE_LIMITS.name),
		group: FILE_GROUPS.find((group) => group === given.group) ?? "other",
		...(given.about !== undefined && given.about !== "" && { about: textOf(given.about, "what it is for", TEMPLATE_LIMITS.about) }),
		frame: { width: side(frame.width), height: side(frame.height) },
		duration,
		in: numberOf(given.in, "the start", 0, TEMPLATE_LIMITS.seconds),
		out: numberOf(given.out, "the end", 0, TEMPLATE_LIMITS.seconds),
		fields: fieldsOf(given.fields, tracks),
		fonts: [...new Set(clipList(tracks).flatMap(({ params }) => (typeof params.fontFamily === "string" && params.fontFamily ? [params.fontFamily] : [])))],
		...(given.space === "3d" && { space: "3d" as const }),
		tracks,
		...(shows.size > 0 && { pictures: Object.fromEntries([...pictures].filter(([key]) => shows.has(key))) }),
		...(clip && { clip }),
		...(given.strip !== undefined && { strip: stripOf(given.strip) }),
	};
}

/** The same for a file that can be in an older project format: its clips are brought up to date first. */
export async function openTemplateFile(given: unknown): Promise<TemplateFile> {
	if (!isObject(given) || given.format !== TEMPLATE_FORMAT || !Number.isInteger(given.project) || (given.project as number) >= CURRENT_PROJECT_VERSION) return checkTemplateFile(given);
	const { migrateProject } = await import("@/services/storage/project-migration");
	const version = given.project as number;
	const now = new Date().toISOString();
	const migrated = await migrateProject(
		{
			version, metadata: { id: "template", name: "", createdAt: now, updatedAt: now }, currentSceneId: "template", settings: { canvasSize: given.frame },
			scenes: [{ id: "template", name: "", isMain: true, tracks: given.tracks, bookmarks: [], createdAt: now, updatedAt: now }],
		} as never,
		"template",
		version,
	);
	return checkTemplateFile({ ...given, project: CURRENT_PROJECT_VERSION, tracks: migrated.scenes?.[0]?.tracks });
}

/** The content of a template file, as a scene whose clips have the file's short names for ids. */
export function sceneOfFile(file: TemplateFile, hash: string): TScene {
	const seconds = (value: number) => mediaTimeFromSeconds({ seconds: value });
	return {
		id: "template", name: file.name, isMain: false, kind: "compound", ...(file.space && { space: file.space }),
		tracks: file.tracks, bookmarks: [], createdAt: new Date(), updatedAt: new Date(),
		template: { from: { id: file.id, hash }, name: file.name, frame: file.frame, in: seconds(file.in), out: seconds(file.out), fields: file.fields },
	};
}
