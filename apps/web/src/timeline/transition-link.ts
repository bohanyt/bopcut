// Transition parts (a continuation of the clip before, such as a crossfade or slide, or a flash or dip
// shape: timeline/transition-types.ts) belong to the clip they
// lead into. A part stores that clip's id (`transitionOf`); parts made before the link existed are
// found by their agentId, `<the clip's agentId or id>~<type>`. Deleting, trimming or moving the
// clip carries over to its parts, and a hidden clip (or one on a hidden track) hides them (pure).
// A continuation also stores the clip before the cut whose footage it goes on showing
// (`transitionFrom`): deleting that clip, or moving its end off the cut, removes the part, and
// trimming its end or changing its speed makes the part go on from its new end.
import type { ElementRef, RetimeConfig, SceneTracks, TScene, TimelineElement, TimelineTrack } from "@/timeline";
import type { CurveHandle, ScalarAnimationKey, ScalarChannel } from "@/animation/types";
import { scaleAnimationTimes } from "@/animation/keyframes";
import { shownSpan } from "@/multicam/angles";
import { hasMotionBlur } from "@/rendering/motion-blur";
import { clipSourceEnd, clipSpeed, hasSpeedRamp, sameSpeed, speedCurve } from "@/retime";
import { MIN_RETIME_RATE } from "@/retime/rate";
import { resolveAnimationPathValueAtTime } from "@/animation/resolve";
import { type Attachment, attachmentOfCopy } from "@/attach/follow";
import { getNormalizedCubicBezierForScalarSegment } from "@/animation/curve-bridge";
import { applyElementUpdates, type ElementUpdate } from "@/timeline/update-pipeline";
import { isElementSilent } from "@/timeline/audio-state";
import { slideArrives, slideMadeShorter, slideOnCanvas, withoutSlideIn, withSlideInKept } from "@/timeline/slide-in";
import { looksChanged, looksFollowed } from "@/timeline/transition-looks";
import { isTrackSilent } from "@/timeline/track-capabilities";
import { trackHasEffects } from "@/media/track-sound";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";
import {
	isContinuationType, isMixType, MIX_CURVE_PARAM, type MixSettings, PART_TYPE_SUFFIX, readMixCurve, readMixSettings, SLIDE_IN,
	TRANSITION_TYPES, type TransitionType,
} from "@/timeline/transition-types";

const LEGACY_PART = new RegExp(`^(.+)~(?:${TRANSITION_TYPES.join("|")})$`);
/** How far from the cut the clip before may end, to be found for a part made before the link. */
const CUT_SLACK = TICKS_PER_SECOND / 10;

type Located = { element: TimelineElement; track: TimelineTrack };

const tracksOf = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];

const isPart = (element: TimelineElement) =>
	element.transitionOf !== undefined || (!!element.agentId && LEGACY_PART.test(element.agentId));

/** Whether the element is a transition part (linked to its clip, or named by an agent before the link). */
export const isTransitionPart = isPart;

/** The kind of a transition part, from its agentId (`<clip>~<type>`); undefined when it does not say. */
export function transitionPartType(element: TimelineElement): TransitionType | undefined {
	return element.agentId?.match(PART_TYPE_SUFFIX)?.[1] as TransitionType | undefined;
}

function indexById(tracks: SceneTracks): Map<string, Located> {
	const found = new Map<string, Located>();
	for (const track of tracksOf(tracks)) for (const element of track.elements) found.set(element.id, { element, track });
	return found;
}

/** The clip `part` leads into, among `byId`: its stored link, else its agentId's `<clip>~<type>`. */
function sourceOf({ part, byId }: { part: TimelineElement; byId: Map<string, Located> }): Located | undefined {
	if (part.transitionOf !== undefined) return byId.get(part.transitionOf);
	const name = part.agentId?.match(LEGACY_PART)?.[1];
	if (!name) return undefined;
	let byIdHit: Located | undefined;
	for (const entry of byId.values()) {
		if (entry.element.id === part.id) continue;
		if (entry.element.agentId === name) return entry;
		if (entry.element.id === name) byIdHit = entry;
	}
	return byIdHit;
}

/** The id of the clip the transition part `part` leads into, among `tracks`; undefined for another element. */
export function transitionSourceId({ tracks, part }: { tracks: SceneTracks; part: TimelineElement }): string | undefined {
	return isPart(part) ? sourceOf({ part, byId: indexById(tracks) })?.element.id : undefined;
}

/** Whether the part goes on showing the clip before the cut (a crossfade, slide, ...), not a flash or dip. */
export const isContinuationPart = (part: TimelineElement) =>
	part.transitionFrom !== undefined || isContinuationType(transitionPartType(part));

/**
 * The clip before the cut whose footage the continuation `part` goes on showing, among `byId` (`into` is
 * the clip the part leads into): its stored link, else, for a part made before the link, the clip on
 * the track of `into` that shows the same thing, ends at the cut and plays up to the footage the part
 * starts with. Undefined for a flash or dip.
 */
function outgoingOf({ part, into, byId }: { part: TimelineElement; into: Located; byId: Map<string, Located> }): Located | undefined {
	if (part.transitionFrom !== undefined) return byId.get(part.transitionFrom);
	if (!isContinuationPart(part)) return undefined;
	const cut = into.element.startTime;
	const atCut = part.trimStart + clipSpeed(part).sourceAt(cut - part.startTime);
	const element = into.track.elements.find((candidate) => candidate.id !== part.id && candidate.id !== into.element.id
		&& showsSameContent(candidate, part) && Math.abs(endOf(candidate) - cut) <= CUT_SLACK
		&& Math.abs(clipSourceEnd(candidate) - atCut) <= 2);
	return element && { element, track: into.track };
}

/**
 * The links of the transition parts in `tracks`, for a copy: the clip a part leads into and, for a
 * crossfade or slide, the clip before the cut, also for parts made before the links were stored.
 * Empty for other elements, and for a part whose clip is not there.
 */
export function transitionLinksIn(tracks: SceneTracks) {
	let byId: Map<string, Located> | undefined;
	return (part: TimelineElement): { transitionOf?: string; transitionFrom?: string } => {
		if (!isPart(part)) return {};
		byId ??= indexById(tracks);
		const into = sourceOf({ part, byId });
		if (!into) return {};
		const from = outgoingOf({ part, into, byId });
		return { transitionOf: into.element.id, ...(from && { transitionFrom: from.element.id }) };
	};
}

/**
 * The transition parts that go with the `selected` clips when they are copied or duplicated, beside
 * those selected themselves: the parts of each selected clip, and a crossfade or slide only when the
 * clip before the cut is selected too, as it shows that clip's footage.
 */
export function partsCarriedWith({ tracks, selected }: { tracks: SceneTracks; selected: readonly ElementRef[] }): ElementRef[] {
	const ids = new Set(selected.map(({ elementId }) => elementId));
	let byId: Map<string, Located> | undefined;
	const carried: ElementRef[] = [];
	for (const track of tracksOf(tracks)) {
		for (const element of track.elements) {
			if (ids.has(element.id) || !isPart(element)) continue;
			byId ??= indexById(tracks);
			const into = sourceOf({ part: element, byId });
			if (!into || into.element.id === element.id || !ids.has(into.element.id)) continue;
			if (isContinuationPart(element) && !ids.has(outgoingOf({ part: element, into, byId })?.element.id ?? "")) continue;
			carried.push({ trackId: track.id, elementId: element.id });
		}
	}
	return carried;
}

/**
 * For elements of `tracks` being copied: the links a copy keeps to the copies of the clips it belongs
 * to (`copyOf` gives a copy's id, or undefined when that clip is not copied). That is the clip a
 * transition part leads into and the clip before the cut a crossfade or slide goes on showing (also
 * for a part named before the links existed), and the voice clip a caption follows; a link to a clip
 * that is not copied is left out, so the copy is a plain element. Only what a clip is attached to stays
 * the same clip then.
 */
export function linksBetweenCopies(tracks: SceneTracks) {
	let byId: Map<string, Located> | undefined;
	return ({ element, copyOf }: { element: TimelineElement; copyOf: (id: string) => string | undefined }): {
		transitionOf?: string;
		transitionFrom?: string;
		captionOf?: string;
		attachedTo?: Attachment;
	} => {
		const into = isPart(element) ? sourceOf({ part: element, byId: (byId ??= indexById(tracks)) }) : undefined;
		const transitionOf = into !== undefined ? copyOf(into.element.id) : undefined;
		const from = into !== undefined ? outgoingOf({ part: element, into, byId: byId! })?.element.id : undefined;
		const transitionFrom = from !== undefined ? copyOf(from) : undefined;
		const captionOf = element.captionOf !== undefined ? copyOf(element.captionOf) : undefined;
		return {
			...(transitionOf !== undefined && { transitionOf }),
			...(transitionFrom !== undefined && { transitionFrom }),
			...(captionOf !== undefined && { captionOf }),
			...attachmentOfCopy(element, copyOf),
		};
	};
}

/** The transition parts that lead into the clip `elementId`, with their tracks. */
export function transitionPartsOf({ tracks, elementId }: { tracks: SceneTracks; elementId: string }): Located[] {
	let byId: Map<string, Located> | undefined;
	const parts: Located[] = [];
	for (const track of tracksOf(tracks)) {
		for (const element of track.elements) {
			if (element.id === elementId || !isPart(element)) continue;
			byId ??= indexById(tracks);
			if (sourceOf({ part: element, byId })?.element.id === elementId) parts.push({ element, track });
		}
	}
	return parts;
}

const retimeOf = (element: TimelineElement) => ("retime" in element ? element.retime : undefined);
const endOf = (element: TimelineElement) => element.startTime + element.duration;
/** Whether an edit left the element's place, length, trim and speed as they were. */
const sameSpan = (a: TimelineElement, b: TimelineElement) => a.startTime === b.startTime && a.duration === b.duration
	&& a.trimStart === b.trimStart && a.trimEnd === b.trimEnd && sameSpeed(retimeOf(a), retimeOf(b));

/**
 * How a transition moves: evenly, slow at both ends (the editor's Even and Smooth), or another curve
 * an agent gave it, as [x1, y1, x2, y2].
 */
export type TransitionCurve = "linear" | "ease-in-out" | [number, number, number, number];

/** The transition op's longest transition, in seconds. */
export const MAX_TRANSITION_SECONDS = 5;

const EASE_IN_OUT = [0.42, 0, 0.58, 1];

/** The values a transition op's part (or a slide-in) moves: every move of one part takes the same curve. */
const MOVED = ["opacity", "transform.positionX", "transform.positionY", "transform.scaleX", "transform.rotate"];

/** A curve read back: Smooth when it is that one, else rounded so applying it again keeps it. */
function namedCurve(curve: readonly number[]): TransitionCurve {
	if (curve.every((value, index) => Math.abs(value - EASE_IN_OUT[index]) < 0.01)) return "ease-in-out";
	return curve.map((value) => Math.round(value * 10_000) / 10_000) as [number, number, number, number];
}

/**
 * How a part's own fade, slide or other move goes: the segment from its first key of a value it moves.
 * A mixed part (a wipe, ...) keeps its curve in a param instead.
 */
function curveOf(part: TimelineElement): TransitionCurve | null {
	const mixed = part.params?.[MIX_CURVE_PARAM];
	if (mixed !== undefined) {
		const curve = readMixCurve(mixed);
		return curve ? namedCurve(curve) : "linear";
	}
	const animations = part.animations as Record<string, { keys?: ScalarAnimationKey[] }> | undefined;
	// A blur's intensity counts too, for a part whose other moves were taken off.
	const effectPaths = Object.keys(animations ?? {}).filter((path) => path.startsWith("effects."));
	for (const path of [...MOVED, ...effectPaths]) {
		const keys = animations?.[path]?.keys;
		if (!Array.isArray(keys) || keys.length < 2) continue;
		const [left, right] = [...keys].sort((a, b) => a.time - b.time);
		const curve = left.segmentToNext === "bezier" && getNormalizedCubicBezierForScalarSegment({ leftKey: left, rightKey: right });
		if (!curve) return "linear";
		return namedCurve(curve);
	}
	return null;
}

/**
 * What the transition op was given for the parts of a transition at `cut`: its length (ticks) and
 * curve. A flash or dip is centred on the cut; at the timeline's start only the half after the cut is
 * left, so its length is twice that half, not the shorter part. There an odd number of frames (or a
 * cut between frames) reads up to a frame and a half short: the op leaves the same part for both
 * lengths, so applying the shorter one again changes nothing and the reading holds from then on.
 */
function settingsOfParts({ type, cut, parts }: { type: string | undefined; cut: number; parts: TimelineElement[] }): { duration: number; easing: TransitionCurve } {
	const start = Math.min(...parts.map((part) => part.startTime));
	const end = Math.max(...parts.map(endOf));
	const centred = type === "flash" || type === "dip";
	const duration = centred && cut - start < end - cut ? 2 * (end - cut) : Math.max(...parts.map((part) => part.duration));
	return { duration, easing: parts.map(curveOf).find((curve): curve is TransitionCurve => curve !== null) ?? "linear" };
}

/** What the transition op is given for a transition beside its kind, length and curve. */
export type TransitionExtras = {
	/** A mixed kind's settings (a wipe's direction, ...). */
	params?: MixSettings;
	/** A flash's or dip's colour. */
	color?: string;
};

/**
 * The transition into the clip `elementId` as the op would set it again: its kind, length (in seconds),
 * curve and, for a mixed kind, its settings, or for a flash or dip, a colour other than its own (white,
 * black); null when the clip has none. A kind the parts do not say is read as a flash.
 */
export function clipTransitionOf({ tracks, elementId }: { tracks: SceneTracks; elementId: string }): ({ type: TransitionType; duration: number; easing: TransitionCurve } & TransitionExtras) | null {
	const parts = transitionPartsOf({ tracks, elementId });
	if (parts.length === 0) return null;
	const clip = tracksOf(tracks).flatMap<TimelineElement>((track) => track.elements).find((element) => element.id === elementId);
	const type = parts.map(({ element }) => transitionPartType(element)).find(Boolean) ?? "flash";
	const { duration, easing } = settingsOfParts({ type, cut: clip?.startTime ?? 0, parts: parts.map(({ element }) => element) });
	const part = parts.find(({ element }) => transitionPartType(element) === type)?.element;
	const fill = part?.params?.fill;
	const ownColor = type === "flash" ? "#ffffff" : "#000000";
	const color = (type === "flash" || type === "dip") && typeof fill === "string" && /^#[0-9a-fA-F]{6}$/.test(fill)
		&& fill.toLowerCase() !== ownColor ? fill : undefined;
	return {
		type, duration: duration / TICKS_PER_SECOND, easing,
		...(isMixType(type) && { params: readMixSettings(type, part?.params) }),
		...(color && { color }),
	};
}

/**
 * The length (seconds) and curve a pick in the clip's Transition in menu applies: a transition the
 * clip has keeps its own (`own`), apart from the one picked; a new one takes the last chosen. Never
 * longer than the op allows.
 */
export function nextTransition({ own, last, pick = {} }: {
	own: { duration: number; easing: TransitionCurve } | null;
	last: { duration: number; easing: TransitionCurve };
	pick?: { duration?: number; easing?: TransitionCurve };
}): { duration: number; easing: TransitionCurve } {
	const duration = pick.duration ?? own?.duration ?? last.duration;
	return { duration: Math.min(MAX_TRANSITION_SECONDS, duration), easing: pick.easing ?? own?.easing ?? last.easing };
}

/**
 * The clip a transition into `element` continues: the one on `track` that ends where it starts (within
 * half a frame) and is shown; of several, the last to start (the one drawn on top).
 */
export function clipBeforeCut({ track, element, frameTicks }: { track: TimelineTrack; element: TimelineElement; frameTicks: number }): TimelineElement | undefined {
	return (track.elements as TimelineElement[])
		.filter((other) => other.id !== element.id && !("hidden" in other && other.hidden) && Math.abs(other.startTime + other.duration - element.startTime) <= frameTicks / 2)
		.sort((a, b) => a.startTime - b.startTime || a.id.localeCompare(b.id))
		.at(-1);
}

/** The footage a clip has past its end, in timeline ticks at its speed. A picture or a shape never runs out. */
export function footageAfterEnd(element: TimelineElement, scenes?: readonly TScene[]): number {
	const end = clipSourceEnd(element);
	const after = element.sourceDuration !== undefined
		? (shownSpan(element, scenes)?.to ?? element.sourceDuration) - end
		: element.type === "video" || element.type === "audio" ? element.trimEnd : Number.POSITIVE_INFINITY;
	return speedCurve({ retime: retimeOf(element), trimStart: end }).clipAt(Math.max(0, after));
}

/** A video holds its last picture by playing its last moment this slowly: 5 s of it take 0.05 s of footage. */
const HOLD_RATE = MIN_RETIME_RATE;
const isHeldPicture = (element: TimelineElement) => {
	const retime = retimeOf(element);
	return !hasSpeedRamp(retime) && retime?.rate === HOLD_RATE;
};
/** Whether the transition into the clip `elementId` holds the last picture of the clip before, for all of it or its end. */
export const holdsLastPicture = ({ tracks, elementId }: { tracks: SceneTracks; elementId: string }) =>
	transitionPartsOf({ tracks, elementId }).some(({ element }) => isContinuationPart(element) && (isHeldPicture(element) || retimeOf(element)?.points?.at(-1)?.rate === HOLD_RATE));
/** Whether a clip whose footage ran out can go on with its last picture. */
export const canHoldLastPicture = (element: TimelineElement) => element.type === "video";

/**
 * The end of a video from `from` (media ticks) as a part of `duration` that is longer than the footage left
 * until `to`: what is left at the clip's speed, then the last picture held.
 */
export function heldFootage({ clip, from, to, duration }: { clip: TimelineElement; from: number; to: number; duration: number }): Pick<TimelineElement, "trimStart" | "trimEnd"> & { retime: RetimeConfig } {
	const ticks = (value: number) => mediaTime({ ticks: Math.round(value) });
	const rate = clipSpeed(clip).rateAt(clip.duration);
	const plays = rate > HOLD_RATE ? (to - from - HOLD_RATE * duration) / (rate - HOLD_RATE) : 0;
	if (plays < LAST_FRAME) return { trimStart: ticks(Math.max(0, to - HOLD_RATE * duration)), trimEnd: ticks(0), retime: { rate: HOLD_RATE } };
	return { trimStart: ticks(from), trimEnd: ticks(0), retime: { rate, points: [{ time: ticks(from), rate, easing: "hold" }, { time: ticks(from + plays * rate), rate: HOLD_RATE }] } };
}

/**
 * How long a transition into the clip `elementId` can be, in seconds on whole frames, as the transition op
 * would make it. `any`: at most the op's longest and the clip's own length. `continuation`: for a kind that
 * continues the clip before (all but a flash or dip), also no longer than that clip's footage past its end
 * (a video holds its last picture instead); null with no clip before. Either is 0 when it is under two frames (no transition fits). Null for a clip
 * not in `tracks`.
 */
export function transitionRoom({ tracks, scenes, elementId, fps }: {
	tracks: SceneTracks;
	/** All scenes of the project, for how much recording a multicam clip's angle has left. */
	scenes?: readonly TScene[];
	elementId: string;
	fps: { numerator: number; denominator: number };
}): { any: number; continuation: number | null } | null {
	const frameTicks = (TICKS_PER_SECOND * fps.denominator) / fps.numerator;
	const wholeFrames = (ticks: number) => Math.floor(ticks / frameTicks + 1e-9) * frameTicks;
	const seconds = (ticks: number) => (ticks < 2 * frameTicks ? 0 : ticks / TICKS_PER_SECOND);
	for (const track of tracksOf(tracks)) {
		const element = (track.elements as TimelineElement[]).find(({ id }) => id === elementId);
		if (!element) continue;
		const any = Math.min(wholeFrames(MAX_TRANSITION_SECONDS * TICKS_PER_SECOND), wholeFrames(element.duration));
		const before = clipBeforeCut({ track, element, frameTicks });
		return { any: seconds(any), continuation: !before ? null : canHoldLastPicture(before) ? seconds(any) : seconds(Math.min(any, wholeFrames(footageAfterEnd(before, scenes)))) };
	}
	return null;
}


/** What a clip shows (its kind, and its file, shape, sticker or nested scene); split pieces share it. */
const shownBy = (element: TimelineElement) => [
	element.type,
	"mediaId" in element ? element.mediaId : undefined,
	"definitionId" in element ? element.definitionId : undefined,
	"stickerId" in element ? element.stickerId : undefined,
	"sceneId" in element ? element.sceneId : undefined,
	"effectType" in element ? element.effectType : undefined,
].join("|");

/** The angle a piece of a multicam clip shows: a transition goes on showing that of the clip before. */
const angleIdOf = (element: TimelineElement) => (element.type === "compound" ? element.angle : undefined);

/** Whether two elements show the same thing (a clip and a copy or piece of it). */
export const showsSameContent = (a: TimelineElement, b: TimelineElement) => shownBy(a) === shownBy(b);

/** Whether `piece` is a part of `source` cut off by this edit (a split, or a trim to the playhead). */
export function continues({ source, piece }: { source: TimelineElement; piece: TimelineElement }): boolean {
	if (shownBy(source) !== shownBy(piece)) return false;
	const from = source.trimStart;
	const to = clipSourceEnd(source);
	// Splits round the source point to a tick.
	return piece.trimStart >= from - 2 && piece.trimStart < to;
}

/**
 * The parts after an edit: `before` and `after` are one scene's tracks before and after it. A part
 * whose clip was deleted goes too. A clip that moved (or whose start was trimmed) takes its parts
 * along by as much, unless the edit moved the part itself. A part never runs past the end of its
 * clip: a clip trimmed or moved shorter cuts its parts there (pieces split off the clip in the same
 * edit count as the clip). A clip that only a piece of is left (trimmed to the playhead) passes its
 * parts to that piece, and a clip a draft replaced (a new element with its agentId) to the new one.
 * A slide that goes takes its slide-in off the clip it led into, and one that got shorter arrives as its
 * part ends. Locked parts are left alone. `after` comes back as it is when nothing follows.
 */
export function followTransitionSources({ before, after }: { before: SceneTracks; after: SceneTracks }): SceneTracks {
	if (before === after) return after;
	const follow = (now: SceneTracks) => {
		const followed = followParts({ before, after: now });
		return { followed, slid: withSlidesInPlace({ before, edited: after, after: followed }) };
	};
	const { followed, slid } = follow(after);
	if (slid === followed) return slid;
	// The transition out of a clip starts from how the clip looks as it ends: with its slide in its place.
	const was = indexById(followed);
	const out = new Set(tracksOf(slid).flatMap((track) => (track.elements as TimelineElement[]).flatMap((part) => (isPart(part) && part.transitionFrom ? [part.transitionFrom] : []))));
	const clips = new Map(slid.main.elements.filter((clip) => out.has(clip.id) && was.get(clip.id)?.element !== clip).map((clip) => [clip.id, clip]));
	if (clips.size === 0) return slid;
	return follow({ ...after, main: { ...after.main, elements: after.main.elements.map((clip) => clips.get(clip.id) ?? clip) } }).slid;
}

/**
 * `after` with the clips that lost a slide into them (`before` still had it) in their own place from the start,
 * and those that still have it coming in at their start, whatever was trimmed off it and at whatever speed. A slide
 * whose part got shorter with its clips (it is longer in `edited`, the tracks as the edit left them) is that much quicker.
 */
function withSlidesInPlace({ before, edited, after }: { before: SceneTracks; edited: SceneTracks; after: SceneTracks }): SceneTracks {
	const slides = (tracks: SceneTracks) => tracksOf(tracks).flatMap((track) => (track.elements as TimelineElement[]).flatMap((part) => {
		const type = isPart(part) ? transitionPartType(part) : undefined;
		const slide = type && SLIDE_IN[type];
		return slide ? [{ part, type, path: slide.path }] : [];
	}));
	const had = slides(before);
	if (had.length === 0) return after;
	const left = slides(after);
	const kept = new Map(left.map(({ part }) => [part.id, part]));
	const lengths = new Map(slides(edited).map(({ part }) => [part.id, part.duration]));
	const was = indexById(before);
	const now = indexById(after);
	const cleared = new Map<string, TimelineElement>();
	for (const { part, type } of had) {
		const partNow = kept.get(part.id);
		const from = partNow && sourceOf({ part, byId: was })?.element;
		const clip = partNow && sourceOf({ part: partNow, byId: now });
		if (!from || !clip || clip.element.locked || clip.track.locked) continue;
		// Its slide is right as it is: an edit whose steps were followed one by one.
		if (slideArrives({ element: clip.element, part: partNow, type })) continue;
		// Where its footage plays from where it did, at its speed, its keys are where they were.
		const inPlace = clip.element.id === from.id && clip.element.trimStart === from.trimStart && sameSpeed(retimeOf(clip.element), retimeOf(from));
		const slid = inPlace ? clip.element : withSlideInKept({ element: from, part, type, now: clip.element });
		const shorter = partNow.duration < (lengths.get(part.id) ?? 0) ? slideMadeShorter({ element: from, part, type, now: slid, partNow }) : undefined;
		if (shorter && shorter.part !== partNow) cleared.set(partNow.id, shorter.part);
		if ((shorter?.element ?? slid) !== clip.element) cleared.set(clip.element.id, shorter?.element ?? slid);
	}
	const gone = had.filter(({ part }) => !kept.has(part.id));
	for (const { part, type, path } of gone) {
		const into = sourceOf({ part, byId: was });
		const clip = into && (cleared.get(into.element.id) ?? now.get(into.element.id)?.element);
		if (!clip || clip.locked || now.get(clip.id)?.track.locked) continue;
		// Another slide took its place (another kind, another length): the keys are that one's.
		if (left.some((other) => other.path === path && sourceOf({ part: other.part, byId: now })?.element.id === clip.id)) continue;
		const without = withoutSlideIn({ element: clip, part, type });
		if (without !== clip) cleared.set(clip.id, without);
	}
	if (cleared.size === 0) return after;
	const swap = <TTrack extends TimelineTrack>(track: TTrack): TTrack => track.elements.some(({ id }) => cleared.has(id))
		? { ...track, elements: track.elements.map((element) => cleared.get(element.id) ?? element) } as TTrack : track;
	return { ...after, main: swap(after.main), overlay: after.overlay.map(swap) };
}

/**
 * The tracks with their slides as far as this canvas is wide or high, to draw them: a slide keeps the distance of
 * the canvas it was made on, which may have got another size since, or be that of another Mix.
 */
export function slidesOnCanvas(tracks: SceneTracks, canvas: { width: number; height: number }): SceneTracks {
	const parts = tracksOf(tracks).flatMap((track) => (track.elements as TimelineElement[]).filter((element) => isPart(element) && SLIDE_IN[transitionPartType(element)!]));
	if (parts.length === 0) return tracks;
	const byId = indexById(tracks), changed = new Map<string, TimelineElement>();
	for (const part of parts) {
		const into = sourceOf({ part, byId });
		const slid = into && slideOnCanvas({ element: changed.get(into.element.id) ?? into.element, part, type: transitionPartType(part), canvas });
		if (slid) for (const element of [slid.part, slid.element]) changed.set(element.id, element);
	}
	if (changed.size === 0) return tracks;
	const swap = <TTrack extends TimelineTrack>(track: TTrack): TTrack => track.elements.some(({ id }) => changed.has(id))
		? { ...track, elements: track.elements.map((element) => changed.get(element.id) ?? element) } as TTrack : track;
	return { ...tracks, main: swap(tracks.main), overlay: tracks.overlay.map(swap) };
}

function followParts({ before, after }: { before: SceneTracks; after: SceneTracks }): SceneTracks {
	const parts = tracksOf(after).flatMap((track) => track.elements.filter(isPart).map((element) => ({ element, track })));
	if (parts.length === 0) return after;
	const was = indexById(before);
	const now = indexById(after);
	// The elements this edit added, per track. An edit usually adds a few, so each linked part looks only
	// at those instead of at every clip again (a part at each cut of a long track made that quadratic).
	const addedTracks = tracksOf(after).map((track) => ({ id: track.id, elements: track.elements.filter((element) => !was.has(element.id)) }));
	// Pieces this edit made from a clip: new elements, on the clip's track.
	const newPieces = (source: Located) =>
		(addedTracks.find((track) => track.id === source.track.id)?.elements ?? []).filter((piece) => continues({ source: source.element, piece }));
	// A clip an agent draft replaced: the new element keeps its agentId.
	const replacementOf = (source: Located) => source.element.agentId === undefined ? undefined : addedTracks
		.flatMap((track) => track.elements)
		.find((element) => element.agentId === source.element.agentId);
	const updates: ElementUpdate[] = [];
	const removed = new Set<string>();
	const goOn = new Map<string, GoOn>();
	// Parts the edit moved itself whose clip before the cut is now another piece: that piece's id.
	const relink = new Map<string, string>();
	for (const { element: part, track } of parts) {
		const partBefore = was.get(part.id)?.element;
		if (!partBefore || part.locked || track.locked) continue;
		const source = sourceOf({ part: partBefore, byId: was });
		if (!source || source.element.id === part.id) continue;
		const pieces = newPieces(source).sort((a, b) => a.startTime - b.startTime);
		const clip = now.get(source.element.id)?.element ?? pieces[0] ?? replacementOf(source);
		if (!clip) {
			removed.add(part.id);
			continue;
		}
		const moved = clip.startTime - source.element.startTime;
		// The edit left the part as it was, or moved it along with its clip (a ripple edit), and did not
		// link it to another clip before the cut (a range cut does when another clip comes to end there).
		const untouched = sameSpan({ ...part, startTime: partBefore.startTime }, partBefore)
			&& (part.startTime === partBefore.startTime || part.startTime - partBefore.startTime === moved)
			&& part.transitionFrom === partBefore.transitionFrom;
		// A crossfade or slide, and the clip before the cut whose footage it shows. When this edit changed
		// that clip: gone (or showing another file), or no longer ending at the cut, the part goes; else
		// the part goes on from where the clip now ends, and from how it looks there (`continueFrom`).
		// When the edit moved or trimmed the part itself, the part stays as the edit left it and only its
		// link follows the clip (or the piece of it) still ending at the cut.
		const from = outgoingOf({ part: partBefore, into: source, byId: was });
		const offset = (element: TimelineElement, into: TimelineElement) => endOf(element) - into.startTime;
		// The clip, a piece of it this edit made (a split, a trim to the playhead, a freeze frame), or what
		// a draft replaced it with; the one still ending at the cut first, so a copy pasted elsewhere is
		// passed over while the clip is still there.
		const candidates = from ? [
			now.get(from.element.id)?.element,
			...newPieces(from),
			replacementOf(from),
		].filter((element): element is TimelineElement => element !== undefined) : [];
		const atCut = (candidate: TimelineElement) => from !== undefined
			&& Math.abs(offset(candidate, clip) - offset(from.element, source.element)) <= 1;
		const fromNow = from && (candidates.find(atCut) ?? candidates[0]);
		const sameClip = fromNow !== undefined && from !== undefined && fromNow.id === from.element.id
			&& sameSpan(fromNow, from.element) && showsSameContent(fromNow, part) && angleIdOf(fromNow) === angleIdOf(part);
		if (from && !sameClip) {
			// The clip (or piece) the part now goes on from, when there is one.
			const next = fromNow !== undefined && showsSameContent(fromNow, part) && atCut(fromNow) ? fromNow : undefined;
			if (untouched) {
				if (!next) {
					removed.add(part.id);
					continue;
				}
				goOn.set(part.id, { clip: next, before: from.element, partBefore });
			} else if (next && partBefore.transitionFrom !== undefined && next.id !== partBefore.transitionFrom) {
				relink.set(part.id, next.id);
			}
		} else if (from && fromNow && untouched && atCut(fromNow) && endLooksChanged({ before: from.element, clip: fromNow })) {
			// The clip kept its place (still ending at the cut) but its values at its end changed (a
			// keyframe, its opacity or size, an effect or a mask).
			goOn.set(part.id, { clip: fromNow, before: from.element, partBefore });
		}
		if (moved === 0 && endOf(clip) === endOf(source.element) && clip.id === source.element.id) continue;
		const shift = part.startTime === partBefore.startTime ? moved : 0;
		// The clip's end, and past it the pieces split off it right there.
		let boundary = endOf(clip);
		for (const piece of pieces) {
			if (Math.abs(piece.startTime - boundary) <= 1) boundary = endOf(piece);
		}
		const speed = clipSpeed(part);
		// Moved before the start of the timeline: the part loses what would be before it.
		const cut = Math.max(0, -(part.startTime + shift));
		const start = part.startTime + cut + shift;
		const end = Math.min(endOf(part) + shift, boundary);
		if (end - start <= 0) {
			removed.add(part.id);
			continue;
		}
		const ref = { trackId: track.id, elementId: part.id };
		const ticks = (value: number) => mediaTime({ ticks: Math.round(value) });
		if (cut > 0) {
			updates.push({ ...ref, patch: {
				startTime: ticks(part.startTime + cut), duration: ticks(part.duration - cut), trimStart: ticks(part.trimStart + speed.sourceAt(cut)),
			} });
		}
		if (shift !== 0) updates.push({ ...ref, patch: { startTime: ticks(start) } });
		const duration = end - start;
		const length = part.duration - cut;
		updates.push({ ...ref, patch: {
			...(duration < length ? { duration: ticks(duration), trimEnd: ticks(part.trimEnd + speed.sourceAt(part.duration) - speed.sourceAt(cut + duration)) } : {}),
			transitionOf: clip.id,
		} });
	}
	if (updates.length === 0 && removed.size === 0 && goOn.size === 0 && relink.size === 0) return after;
	let updated = updates.length > 0 ? applyElementUpdates({ tracks: after, updates, boundaryIdPrefix: "transition-follow" }) : after;
	if (goOn.size > 0 || relink.size > 0) updated = continueFrom({ tracks: updated, goOn, relink, removed });
	if (removed.size === 0) return updated;
	const without = <TTrack extends TimelineTrack>(track: TTrack): TTrack =>
		track.elements.some((element) => removed.has(element.id))
			? { ...track, elements: track.elements.filter((element) => !removed.has(element.id)) }
			: track;
	return { main: without(updated.main), overlay: updated.overlay.map(without), audio: updated.audio.map(without) };
}

/** A continuation whose clip before the cut changed: `clip` is that clip now, `before` as it was. */
type GoOn = { clip: TimelineElement; before: TimelineElement; partBefore: TimelineElement };

/** About a frame: a continuation starts from how its clip looked this long before its end. */
const LAST_FRAME = TICKS_PER_SECOND / 30;
/** What a continuation takes from its clip's last frame, and the value when the clip sets none. */
const ENDED: Record<string, { fallback: number; added: boolean }> = {
	opacity: { fallback: 1, added: false },
	"transform.positionX": { fallback: 0, added: true },
	"transform.positionY": { fallback: 0, added: true },
	"transform.scaleX": { fallback: 1, added: false },
	"transform.scaleY": { fallback: 1, added: false },
	"transform.rotate": { fallback: 0, added: true },
	volume: { fallback: 0, added: true },
};

/** The moment of a clip that counts as its last frame. */
const lastFrameOf = (element: TimelineElement) => Math.max(0, element.duration - LAST_FRAME);

/** The value `path` of the element on about its last frame. */
function valueAtEnd(element: TimelineElement, path: string): number {
	const param = element.params?.[path];
	return resolveAnimationPathValueAtTime({
		animations: element.animations,
		propertyPath: path,
		localTime: lastFrameOf(element),
		fallbackValue: typeof param === "number" ? param : ENDED[path].fallback,
	});
}

/** Whether the clip's values on its last frame differ from those of `before` (the same clip before an edit). */
function endLooksChanged({ before, clip }: { before: TimelineElement; clip: TimelineElement }): boolean {
	if (looksChanged({ before, clip, at: lastFrameOf })) return true;
	if (clip.params === before.params && clip.animations === before.animations && clip.duration === before.duration) return false;
	if (hasMotionBlur(clip.params) !== hasMotionBlur(before.params)) return true;
	return Object.keys(ENDED).some((path) => Math.abs(valueAtEnd(clip, path) - valueAtEnd(before, path)) >= 1e-9);
}

const sameChannel = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * The part's values and keys started from how the clip before the cut looked as it ended (`before`)
 * moved on to how it looks as it ends now (`clip`): an added value (a place, a turn, a volume) by as
 * much as the clip's changed, a scaled one (opacity, size) by as many times. A clip's animation
 * presets look the same at its end whatever its length, so only its own values and keys count. Effects and
 * masks the clip got, lost or changed go along (`looksFollowed`). A value
 * the same edit changed on the part itself (`partBefore` is the part before it) stays as the edit set it.
 */
function startedFromClipEnd({ part, clip, before, partBefore }: {
	part: TimelineElement; clip: TimelineElement; before: TimelineElement; partBefore: TimelineElement;
}): { params: TimelineElement["params"]; animations: TimelineElement["animations"]; looks: ReturnType<typeof looksFollowed> } {
	let params = part.params;
	let animations = part.animations;
	const blur = hasMotionBlur(clip.params);
	if (blur !== hasMotionBlur(before.params) && part.params?.motionBlur === partBefore.params?.motionBlur) params = { ...params, motionBlur: blur };
	for (const [path, { added }] of Object.entries(ENDED)) {
		if (part.params?.[path] !== partBefore.params?.[path] || !sameChannel(part.animations?.[path], partBefore.animations?.[path])) continue;
		const was = valueAtEnd(before, path);
		const now = valueAtEnd(clip, path);
		if (Math.abs(now - was) < 1e-9) continue;
		// From 0 no number of times gets anywhere: the part starts from the clip's value as it is.
		const fromZero = !added && was === 0;
		const value = (v: number) => (added ? v + now - was : (v * now) / was);
		const handle = (h: CurveHandle | undefined) => (h && !added ? { ...h, dv: (h.dv * now) / was } : h);
		const param = params?.[path];
		if (typeof param === "number") params = { ...params, [path]: fromZero ? now : value(param) };
		const channel = animations?.[path] as ScalarChannel | undefined;
		if (Array.isArray(channel?.keys)) {
			const first = Math.min(...channel.keys.map((key) => key.time));
			animations = { ...animations, [path]: { ...channel, keys: channel.keys.map((key) => fromZero
				? (key.time === first ? { ...key, value: now } : key)
				: { ...key, value: value(key.value), leftHandle: handle(key.leftHandle), rightHandle: handle(key.rightHandle) }) } };
		}
	}
	const { animations: left, ...looks } = looksFollowed({ part, partBefore, before, clip, animations, at: lastFrameOf });
	return { params, animations: left ?? animations, looks };
}

/**
 * `part` going on from the new end of the clip before the cut: from the footage the clip now ends on,
 * at its speed, for as long as that footage lasts, and a video's last picture after that; null when none is
 * left of another clip. The part keeps its place
 * (where `followTransitionSources` put it) and, as far as the footage allows, its length; when it gets
 * shorter its keys and sound fade-out shrink with it, so it still fades or slides all the way. It
 * starts from how the clip now looks as it ends (`startedFromClipEnd`).
 */
function continued({ part, clip, before, partBefore }: GoOn & { part: TimelineElement }): TimelineElement | null {
	// How much later on the timeline the part started than a continuation from the clip's end would
	// (none for a part the op made at an exact cut, or that holds a picture), kept as it was.
	const lead = isHeldPicture(partBefore) ? 0 : partBefore.startTime - before.startTime - clipSpeed(before).clipAt(partBefore.trimStart - before.trimStart);
	const from = Math.round(clip.trimStart + clipSpeed(clip).sourceAt(part.startTime - clip.startTime - lead));
	const speed = speedCurve({ retime: retimeOf(clip), trimStart: from });
	const total = clip.sourceDuration ?? (clip.type === "video" || clip.type === "audio" ? clipSourceEnd(clip) + clip.trimEnd : undefined);
	const lasts = total === undefined ? part.duration : Math.min(part.duration, Math.floor(speed.clipAt(total - from)));
	const held = total !== undefined && lasts < part.duration && canHoldLastPicture(clip) ? heldFootage({ clip, from, to: total, duration: part.duration }) : undefined;
	const duration = held ? part.duration : lasts;
	if (duration <= 0) return null;
	const retime = held ? held.retime : retimeOf(clip);
	const trimStart = held ? held.trimStart : from;
	const trimEnd = held ? held.trimEnd : total === undefined ? part.trimEnd : Math.max(0, Math.round(total - from - speed.sourceAt(duration)));
	const started = startedFromClipEnd({ part, clip, before, partBefore });
	if (trimStart === part.trimStart && duration === part.duration && trimEnd === part.trimEnd && sameSpeed(retime, retimeOf(part))
		&& part.transitionFrom === clip.id && angleIdOf(part) === angleIdOf(clip) && started.params === part.params && started.animations === part.animations && Object.keys(started.looks).length === 0) return part;
	const { retime: _retime, angle: _angle, ...rest } = part as TimelineElement & { retime?: RetimeConfig; angle?: string };
	const angle = angleIdOf(clip);
	const factor = duration / part.duration;
	const fadeOut = started.params?.fadeOut;
	return {
		...rest,
		...started.looks,
		...(retime && { retime }),
		...(angle && { angle }),
		params: factor < 1 && typeof fadeOut === "number" && fadeOut > 0 ? { ...started.params, fadeOut: fadeOut * factor } : started.params,
		animations: factor < 1 ? scaleAnimationTimes({ animations: started.animations, factor }) : started.animations,
		trimStart: mediaTime({ ticks: trimStart }),
		duration: mediaTime({ ticks: duration }),
		trimEnd: mediaTime({ ticks: trimEnd }),
		transitionFrom: clip.id,
		// A held picture has no sound of its own.
		...(held && { isSourceAudioEnabled: false }),
	} as TimelineElement;
}

/**
 * `tracks` with the continuations in `goOn` going on from their clips' new ends (parts with nothing
 * left go to `removed`), and those in `relink` linked to the clip they now go on showing.
 */
function continueFrom({ tracks, goOn, relink, removed }: {
	tracks: SceneTracks; goOn: Map<string, GoOn>; relink: Map<string, string>; removed: Set<string>;
}): SceneTracks {
	const follow = <TTrack extends TimelineTrack>(track: TTrack): TTrack => {
		let changed = false;
		const elements = track.elements.map((part) => {
			if (removed.has(part.id)) return part;
			const entry = goOn.get(part.id);
			const linked = relink.get(part.id);
			const next = entry ? continued({ part, ...entry })
				: linked !== undefined && linked !== part.transitionFrom ? ({ ...part, transitionFrom: linked } as TimelineElement) : part;
			if (next === null) removed.add(part.id);
			if (next === null || next === part) return part;
			changed = true;
			return next;
		});
		return changed ? ({ ...track, elements } as TTrack) : track;
	};
	const main = follow(tracks.main);
	const overlay = tracks.overlay.map(follow);
	const audio = tracks.audio.map(follow);
	const same = (a: TimelineTrack[], b: TimelineTrack[]) => a.every((track, index) => track === b[index]);
	if (main === tracks.main && same(overlay, tracks.overlay) && same(audio, tracks.audio)) return tracks;
	return { ...tracks, main, overlay, audio };
}

/**
 * The crossfade or slide `part` (as it is in `tracks`) going on from the end of `clip` in place of the
 * clip before the cut it showed: from the footage `clip` ends on, at its speed, and from how `clip`
 * looks there, as other edits make it go on (`continueFrom`). For a range cut that keeps the part while
 * another clip comes to end at the cut. Null when `clip` has no footage left for it; undefined when the
 * clip it showed is not found in `tracks`.
 */
export function continuedFrom({ tracks, part, clip }: { tracks: SceneTracks; part: TimelineElement; clip: TimelineElement }): TimelineElement | null | undefined {
	const byId = indexById(tracks);
	const into = sourceOf({ part, byId });
	const was = into && outgoingOf({ part, into, byId })?.element;
	if (!was) return undefined;
	// Where the part will be once its clip after the cut moves to the end of `clip`.
	const placed = { ...part, startTime: mediaTime({ ticks: Math.round(endOf(clip) + part.startTime - endOf(was)) }) } as TimelineElement;
	const next = continued({ part: placed, clip, before: was, partBefore: part });
	if (next === null) return null;
	return next === placed ? part : ({ ...next, startTime: part.startTime } as TimelineElement);
}

const hiddenPartsCache = new WeakMap<SceneTracks, ReadonlySet<string>>();
const NONE: ReadonlySet<string> = new Set();

const isHidden = (found: Located | undefined): boolean => !!found
	&& (("hidden" in found.element && found.element.hidden === true) || ("hidden" in found.track && found.track.hidden === true));

/**
 * The parts in `tracks` whose clip, or the clip they go on showing, is hidden or on a hidden track: they
 * are not drawn either.
 */
export function partsHiddenWithTheirClip(tracks: SceneTracks): ReadonlySet<string> {
	const cached = hiddenPartsCache.get(tracks);
	if (cached) return cached;
	let hidden: Set<string> | undefined;
	let byId: Map<string, Located> | undefined;
	for (const track of tracksOf(tracks)) {
		for (const element of track.elements) {
			if (!isPart(element)) continue;
			byId ??= indexById(tracks);
			const source = sourceOf({ part: element, byId });
			if (!source || source.element.id === element.id) continue;
			if (isHidden(source) || isHidden(outgoingOf({ part: element, into: source, byId }))) (hidden ??= new Set()).add(element.id);
		}
	}
	const result = hidden ?? NONE;
	hiddenPartsCache.set(tracks, result);
	return result;
}

const soundsCache = new WeakMap<SceneTracks, SceneTracks>();

/**
 * `tracks` as the mixers hear them: a part that plays on the sound of the video before the cut is heard as
 * that video is, on its track (through that track's effects, silent when it is) and not at all once the
 * video is muted, hidden or has its sound off. Drawn, the part stays on its own track above. A part that
 * is not drawn, as one of its clips is hidden, is not heard either.
 */
export function partsHeardWithTheirClip(tracks: SceneTracks): SceneTracks {
	const cached = soundsCache.get(tracks);
	if (cached) return cached;
	const moved = new Map<string, TimelineElement[]>();
	const gone = new Set<string>();
	let byId: Map<string, Located> | undefined;
	for (const track of tracksOf(tracks)) {
		// A track of parts somebody silenced or gave effects of its own keeps what it has.
		if (isTrackSilent(track)) continue;
		for (const part of track.elements) {
			if (isPart(part) && partsHiddenWithTheirClip(tracks).has(part.id)) {
				gone.add(part.id);
				continue;
			}
			if (part.type !== "video" || !isPart(part) || part.isSourceAudioEnabled === false) continue;
			byId ??= indexById(tracks);
			const into = sourceOf({ part, byId });
			const from = into && into.element.id !== part.id ? outgoingOf({ part, into, byId }) : undefined;
			if (!from || from.element.type !== "video") continue;
			const silent = isTrackSilent(from.track) || isElementSilent({ element: from.element }) || from.element.isSourceAudioEnabled === false;
			if (!silent && (from.track.id === track.id || trackHasEffects(track))) continue;
			gone.add(part.id);
			if (!silent) moved.set(from.track.id, [...(moved.get(from.track.id) ?? []), part]);
		}
	}
	const heard = <T extends TimelineTrack>(track: T): T => {
		const added = moved.get(track.id);
		if (!added && !track.elements.some(({ id }) => gone.has(id))) return track;
		return { ...track, elements: [...track.elements.filter(({ id }) => !gone.has(id)), ...(added ?? [])] } as T;
	};
	const result = gone.size === 0 ? tracks : { overlay: tracks.overlay.map(heard), main: heard(tracks.main), audio: tracks.audio.map(heard) };
	soundsCache.set(tracks, result);
	return result;
}

/** The transition into a clip, as the timeline shows it on the clip's row. Times are in ticks. */
export interface TransitionSpan {
	clipId: string;
	trackId: string;
	type: TransitionType;
	/** Where the clip starts: a flash or dip is centred on it, a continuation (crossfade, slide, ...) starts at it. */
	cut: number;
	/** The span the parts cover. */
	start: number;
	end: number;
	/** The transition's length, as the op was given it (see `settingsOfParts`). */
	duration: number;
	/** How its fade or slide moves. */
	easing: TransitionCurve;
}

const spansCache = new WeakMap<SceneTracks, ReadonlyMap<string, TransitionSpan[]>>();
const NO_SPANS: ReadonlyMap<string, TransitionSpan[]> = new Map();

/**
 * The transitions in `tracks` with a kind the transition op can set again, by the track of the clip
 * they lead into. Parts of hidden clips are left out, like the parts themselves.
 */
export function transitionSpansByTrack(tracks: SceneTracks): ReadonlyMap<string, TransitionSpan[]> {
	const cached = spansCache.get(tracks);
	if (cached) return cached;
	const hidden = partsHiddenWithTheirClip(tracks);
	let byId: Map<string, Located> | undefined;
	const parts = new Map<string, { source: Located; parts: TimelineElement[] }>();
	for (const track of tracksOf(tracks)) {
		for (const element of track.elements) {
			if (!isPart(element) || hidden.has(element.id)) continue;
			byId ??= indexById(tracks);
			const source = sourceOf({ part: element, byId });
			if (!source || source.element.id === element.id || isPart(source.element)) continue;
			const entry = parts.get(source.element.id) ?? { source, parts: [] };
			entry.parts.push(element);
			parts.set(source.element.id, entry);
		}
	}
	if (parts.size === 0) {
		spansCache.set(tracks, NO_SPANS);
		return NO_SPANS;
	}
	const spans = new Map<string, TransitionSpan[]>();
	for (const { source, parts: list } of parts.values()) {
		const type = list.map(transitionPartType).find(Boolean);
		if (!type) continue;
		const cut = source.element.startTime;
		const span: TransitionSpan = {
			clipId: source.element.id,
			trackId: source.track.id,
			type,
			cut,
			start: Math.min(...list.map((part) => part.startTime)),
			end: Math.max(...list.map(endOf)),
			...settingsOfParts({ type, cut, parts: list }),
		};
		spans.set(span.trackId, [...(spans.get(span.trackId) ?? []), span]);
	}
	spansCache.set(tracks, spans);
	return spans;
}
