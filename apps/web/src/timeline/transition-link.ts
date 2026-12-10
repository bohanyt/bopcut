// Transition parts (a crossfade or slide continuation, a flash or dip shape) belong to the clip they
// lead into. A part stores that clip's id (`transitionOf`); parts made before the link existed are
// found by their agentId, `<the clip's agentId or id>~<type>`. Deleting, trimming or moving the
// clip carries over to its parts, and a hidden clip (or one on a hidden track) hides them (pure).
import type { SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";
import type { ScalarAnimationKey } from "@/animation/types";
import { getNormalizedCubicBezierForScalarSegment } from "@/animation/curve-bridge";
import { applyElementUpdates, type ElementUpdate } from "@/timeline/update-pipeline";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";

const LEGACY_PART = /^(.+)~(?:crossfade|slide-left|flash|dip)$/;
const PART_TYPE = /~(crossfade|slide-left|flash|dip)$/;

type Located = { element: TimelineElement; track: TimelineTrack };

const tracksOf = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];

const isPart = (element: TimelineElement) =>
	element.transitionOf !== undefined || (!!element.agentId && LEGACY_PART.test(element.agentId));

/** Whether the element is a transition part (linked to its clip, or named by an agent before the link). */
export const isTransitionPart = isPart;

/** The kind of a transition part, from its agentId (`<clip>~<type>`); undefined when it does not say. */
export function transitionPartType(element: TimelineElement): "crossfade" | "slide-left" | "flash" | "dip" | undefined {
	return element.agentId?.match(PART_TYPE)?.[1] as "crossfade" | "slide-left" | "flash" | "dip" | undefined;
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

/**
 * For elements of `tracks` being copied: the links a copy keeps to the copies of the clips it belongs
 * to (`copyOf` gives a copy's id, or undefined when that clip is not copied). That is the clip a
 * transition part leads into (also a part named before the link existed) and the voice clip a
 * caption follows; a link to a clip that is not copied is left out, so the copy is a plain element.
 */
export function linksBetweenCopies(tracks: SceneTracks) {
	let byId: Map<string, Located> | undefined;
	return ({ element, copyOf }: { element: TimelineElement; copyOf: (id: string) => string | undefined }): {
		transitionOf?: string;
		captionOf?: string;
	} => {
		const clip = isPart(element) ? sourceOf({ part: element, byId: (byId ??= indexById(tracks)) })?.element.id : undefined;
		const transitionOf = clip !== undefined ? copyOf(clip) : undefined;
		const captionOf = element.captionOf !== undefined ? copyOf(element.captionOf) : undefined;
		return { ...(transitionOf !== undefined && { transitionOf }), ...(captionOf !== undefined && { captionOf }) };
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

const rateOf = (element: TimelineElement) => ("retime" in element && element.retime?.rate) || 1;
const endOf = (element: TimelineElement) => element.startTime + element.duration;

/**
 * How a transition moves: evenly, slow at both ends (the editor's Even and Smooth), or another curve
 * an agent gave it, as [x1, y1, x2, y2].
 */
export type TransitionCurve = "linear" | "ease-in-out" | [number, number, number, number];

/** The transition op's longest transition, in seconds. */
export const MAX_TRANSITION_SECONDS = 5;

const EASE_IN_OUT = [0.42, 0, 0.58, 1];

/** How a part's own fade or slide moves: the segment from its first opacity or position key. */
function curveOf(part: TimelineElement): TransitionCurve | null {
	const animations = part.animations as Record<string, { keys?: ScalarAnimationKey[] }> | undefined;
	for (const path of ["opacity", "transform.positionX"]) {
		const keys = animations?.[path]?.keys;
		if (!Array.isArray(keys) || keys.length < 2) continue;
		const [left, right] = [...keys].sort((a, b) => a.time - b.time);
		const curve = left.segmentToNext === "bezier" && getNormalizedCubicBezierForScalarSegment({ leftKey: left, rightKey: right });
		if (!curve) return "linear";
		if (curve.every((value, index) => Math.abs(value - EASE_IN_OUT[index]) < 0.01)) return "ease-in-out";
		// Rounded, so a curve read back and applied again stays the same.
		return curve.map((value) => Math.round(value * 10_000) / 10_000) as [number, number, number, number];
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

/**
 * The transition into the clip `elementId` as the op would set it again: its kind, length (in seconds)
 * and curve; null when the clip has none. A kind the parts do not say is read as a flash.
 */
export function clipTransitionOf({ tracks, elementId }: { tracks: SceneTracks; elementId: string }): { type: "crossfade" | "slide-left" | "flash" | "dip"; duration: number; easing: TransitionCurve } | null {
	const parts = transitionPartsOf({ tracks, elementId });
	if (parts.length === 0) return null;
	const clip = tracksOf(tracks).flatMap<TimelineElement>((track) => track.elements).find((element) => element.id === elementId);
	const type = parts.map(({ element }) => transitionPartType(element)).find(Boolean) ?? "flash";
	const { duration, easing } = settingsOfParts({ type, cut: clip?.startTime ?? 0, parts: parts.map(({ element }) => element) });
	return { type, duration: duration / TICKS_PER_SECOND, easing };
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


/** What a clip shows (its kind, and its file, shape, sticker or nested scene); split pieces share it. */
const shownBy = (element: TimelineElement) => [
	element.type,
	"mediaId" in element ? element.mediaId : undefined,
	"definitionId" in element ? element.definitionId : undefined,
	"stickerId" in element ? element.stickerId : undefined,
	"sceneId" in element ? element.sceneId : undefined,
	"effectType" in element ? element.effectType : undefined,
].join("|");

/** Whether two elements show the same thing (a clip and a copy or piece of it). */
export const showsSameContent = (a: TimelineElement, b: TimelineElement) => shownBy(a) === shownBy(b);

/** Whether `piece` is a part of `source` cut off by this edit (a split, or a trim to the playhead). */
function continues({ source, piece }: { source: TimelineElement; piece: TimelineElement }): boolean {
	if (shownBy(source) !== shownBy(piece)) return false;
	const from = source.trimStart;
	const to = source.trimStart + source.duration * rateOf(source);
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
 * Locked parts are left alone. `after` comes back as it is when nothing follows.
 */
export function followTransitionSources({ before, after }: { before: SceneTracks; after: SceneTracks }): SceneTracks {
	if (before === after) return after;
	const parts = tracksOf(after).flatMap((track) => track.elements.filter(isPart).map((element) => ({ element, track })));
	if (parts.length === 0) return after;
	const was = indexById(before);
	const now = indexById(after);
	// Pieces this edit made from a clip: new elements, on the clip's track.
	const newPieces = (source: Located) => {
		const track = tracksOf(after).find((candidate) => candidate.id === source.track.id);
		return (track?.elements ?? []).filter((element) => !was.has(element.id) && continues({ source: source.element, piece: element }));
	};
	// A clip an agent draft replaced: the new element keeps its agentId.
	const replacementOf = (source: Located) => source.element.agentId === undefined ? undefined : tracksOf(after)
		.flatMap((track): TimelineElement[] => track.elements)
		.find((element) => !was.has(element.id) && element.agentId === source.element.agentId);
	const updates: ElementUpdate[] = [];
	const removed = new Set<string>();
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
		if (moved === 0 && endOf(clip) === endOf(source.element) && clip.id === source.element.id) continue;
		const shift = part.startTime === partBefore.startTime ? moved : 0;
		// The clip's end, and past it the pieces split off it right there.
		let boundary = endOf(clip);
		for (const piece of pieces) {
			if (Math.abs(piece.startTime - boundary) <= 1) boundary = endOf(piece);
		}
		const rate = rateOf(part);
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
				startTime: ticks(part.startTime + cut), duration: ticks(part.duration - cut), trimStart: ticks(part.trimStart + cut * rate),
			} });
		}
		if (shift !== 0) updates.push({ ...ref, patch: { startTime: ticks(start) } });
		const duration = end - start;
		const length = part.duration - cut;
		updates.push({ ...ref, patch: {
			...(duration < length ? { duration: ticks(duration), trimEnd: ticks(part.trimEnd + (length - duration) * rate) } : {}),
			transitionOf: clip.id,
		} });
	}
	if (updates.length === 0 && removed.size === 0) return after;
	const updated = applyElementUpdates({ tracks: after, updates, boundaryIdPrefix: "transition-follow" });
	if (removed.size === 0) return updated;
	const without = <TTrack extends TimelineTrack>(track: TTrack): TTrack =>
		track.elements.some((element) => removed.has(element.id))
			? { ...track, elements: track.elements.filter((element) => !removed.has(element.id)) }
			: track;
	return { main: without(updated.main), overlay: updated.overlay.map(without), audio: updated.audio.map(without) };
}

const hiddenPartsCache = new WeakMap<SceneTracks, ReadonlySet<string>>();
const NONE: ReadonlySet<string> = new Set();

/** The parts in `tracks` whose clip is hidden or on a hidden track: they are not drawn either. */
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
			if (("hidden" in source.element && source.element.hidden) || ("hidden" in source.track && source.track.hidden)) {
				(hidden ??= new Set()).add(element.id);
			}
		}
	}
	const result = hidden ?? NONE;
	hiddenPartsCache.set(tracks, result);
	return result;
}

/** The transition into a clip, as the timeline shows it on the clip's row. Times are in ticks. */
export interface TransitionSpan {
	clipId: string;
	trackId: string;
	type: "crossfade" | "slide-left" | "flash" | "dip";
	/** Where the clip starts: a flash or dip is centred on it, a crossfade or slide starts at it. */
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
