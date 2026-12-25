// Roll, slip and slide: three edits that fine-tune a cut and never change how long the timeline is (pure).
//
// - roll: the cut between two clips that touch moves; the one before gets longer as the one after gets shorter.
// - slip: a clip keeps its place and length and shows another part of its recording.
// - slide: a clip moves between the two clips it touches; the one before gets longer, the one after shorter.
//
// Each moves by whole frames and stops where a recording, a clip or a transition runs out. Sound separated
// from a video (Extract audio) goes with it while it is in sync, and captions and transitions follow.
import type { FrameRate } from "opencut-wasm";
import { shiftAnimationTimes } from "@/animation/keyframes";
import type { ScalarAnimationKey, ScalarChannel } from "@/animation/types";
import { clipSpeed, clipSourceEnd, speedCurve } from "@/retime/curve";
import type { ElementRef, SceneTracks, TScene, TimelineElement, TimelineTrack } from "@/timeline";
import { shownSpan } from "@/multicam/angles";
import { isSeparatedAudioOf, isSourceAudioSeparated } from "@/timeline/audio-separation";
import { followClipLinks } from "@/timeline/caption-link";
import { isLockedElement } from "@/timeline/lock";
import { footageAfterEnd, isContinuationPart, isTransitionPart, transitionPartType, transitionPartsOf } from "@/timeline/transition-link";
import { SLIDE_IN } from "@/timeline/transition-types";
import { sameWord, type WordRef } from "@/timeline/word-cuts";
import type { SourceWord } from "@/media/words";
import { wordsLater } from "@/text/caption";
import { mediaTime, type MediaTime, TICKS_PER_SECOND } from "@/wasm";

export type FineTrimKind = "roll" | "slip" | "slide";

/**
 * Why an edit goes no further: the clip's recording ends there, another clip is in the way, the clip
 * would be shorter than a frame, or a transition needs what is left.
 */
export type FineTrimLimit = { reason: "recording" | "clip" | "length" | "transition"; elementId: string };

/**
 * Why an edit cannot start: the clip is not there, it (or a clip that would change with it) is locked, no
 * clip touches it where the edit needs one, or it has no recording to show another part of.
 */
export type FineTrimRefusal = { refused: "missing" | "locked" | "no-neighbour" | "no-recording"; elementId: string };

export interface FineTrimResult {
	/** The whole frames it moved, after its limits: later on the timeline, or for a slip later in the recording. */
	frames: number;
	tracks: SceneTracks;
	/** What stopped it short of the frames asked for. */
	limit: FineTrimLimit | null;
}

/** An edit ready to be dragged, nudged or applied: everything it needs was read when it started. */
export interface FineTrim {
	kind: FineTrimKind;
	/** The tracks it started from: it is no longer good once they changed. */
	from: SceneTracks;
	/** The clip it was started on: for a roll, the one after the cut. */
	ref: ElementRef;
	/** The clip before the cut (roll), or before and after the clip (slide). */
	before?: ElementRef;
	after?: ElementRef;
	/** The clips it changes, with their separated sound. */
	elementIds: ReadonlySet<string>;
	/** Of those, the ones whose recording moves on the timeline: the clip of a slip or slide, with its sound. */
	movingIds: ReadonlySet<string>;
	/** The furthest it goes each way, in whole frames (`min` is 0 or less), and what stops it there. */
	min: number;
	max: number;
	minLimit: FineTrimLimit | null;
	maxLimit: FineTrimLimit | null;
	at: (frames: number) => FineTrimResult;
}

type Placed = { element: TimelineElement; track: TimelineTrack };
/** How a clip takes part: its start or its end moves over its recording, it moves whole, or its recording moves under it. */
type Part = Placed & { role: "start" | "end" | "move" | "slip" };
type Bound = { ticks: number; limit: FineTrimLimit };

const tracksOf = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];
const endOf = (element: TimelineElement) => element.startTime + element.duration;
const retimeOf = (element: TimelineElement) => ("retime" in element ? element.retime : undefined);
const ticks = (value: number): MediaTime => mediaTime({ ticks: Math.round(value) });
const frameTicksOf = (fps: FrameRate) => (TICKS_PER_SECOND * fps.denominator) / fps.numerator;

/** How long the clip's recording is, in ticks of it; undefined for a clip that never runs out (a picture, a text). */
function recordingLength(element: TimelineElement): number | undefined {
	if (element.sourceDuration !== undefined) return element.sourceDuration;
	return element.type === "video" || element.type === "audio" ? clipSourceEnd(element) + element.trimEnd : undefined;
}

/** The clip on `track` that ends where `element` starts, or starts where it ends (within half a frame). */
function neighbour({ track, element, side, frameTicks }: Placed & { side: "before" | "after"; frameTicks: number }): Placed | undefined {
	const found = (track.elements as TimelineElement[]).find((other) => other.id !== element.id && !isTransitionPart(other)
		&& Math.abs(side === "before" ? endOf(other) - element.startTime : other.startTime - endOf(element)) <= frameTicks / 2);
	return found && { element: found, track };
}

/** The separated sound of a video clip, still in sync with it: all of it, or only what starts or ends where the clip does. */
function soundOf({ tracks, clip, at, frameTicks }: { tracks: SceneTracks; clip: TimelineElement; at?: "start" | "end"; frameTicks: number }): Placed[] {
	if (clip.type !== "video" || !isSourceAudioSeparated({ element: clip })) return [];
	return tracks.audio.flatMap((track) => (track.elements as TimelineElement[])
		.filter((audio) => isSeparatedAudioOf({ audio, video: clip }))
		.filter((audio) => !at || Math.abs(at === "start" ? audio.startTime - clip.startTime : endOf(audio) - endOf(clip)) <= frameTicks / 2)
		.map((element) => ({ element, track })));
}

/**
 * How long the transitions on the clip need it to stay, from its start: those into it play over its
 * beginning. `after`: how long those into the next clip go on showing its recording past its end.
 */
function transitionNeeds({ tracks, placed, frameTicks }: { tracks: SceneTracks; placed: Placed; frameTicks: number }): { length: number; after: number } {
	const { element } = placed;
	const into = transitionPartsOf({ tracks, elementId: element.id }).map((part) => endOf(part.element) - element.startTime);
	const next = neighbour({ ...placed, side: "after", frameTicks });
	const on = next ? transitionPartsOf({ tracks, elementId: next.element.id }).filter((part) => isContinuationPart(part.element)).map((part) => endOf(part.element) - endOf(element)) : [];
	return { length: Math.max(0, ...into), after: Math.max(0, ...on) };
}

/** How far a clip's part in the edit can go each way, in ticks of the timeline. */
function boundsOf({ tracks, scenes, part, parts, frameTicks }: { tracks: SceneTracks; scenes?: readonly TScene[]; part: Part; parts: readonly Part[]; frameTicks: number }): { min: Bound[]; max: Bound[] } {
	const { element, track, role } = part;
	const min: Bound[] = [];
	const max: Bound[] = [];
	const because = (reason: FineTrimLimit["reason"], elementId = element.id): FineTrimLimit => ({ reason, elementId });
	const needs = transitionNeeds({ tracks, placed: part, frameTicks });
	const recording = recordingLength(element);
	// A piece of a multicam clip has as much recording as the angle it shows.
	const recordingBefore = recording === undefined ? undefined : Math.min(0, clipSpeed(element).clipAt((shownSpan(element, scenes)?.from ?? 0) - element.trimStart));
	const spare = footageAfterEnd(element, scenes);
	// A recording with less left than the transition shows already keeps what it has.
	const recordingAfter: Bound = { ticks: Math.max(0, spare - needs.after), limit: because(needs.after > 0 ? "transition" : "recording") };
	// The clip's least length: a frame, or what its transition plays over.
	const shortest: Bound = { ticks: Math.max(0, element.duration - Math.max(frameTicks, needs.length)), limit: because(needs.length > frameTicks ? "transition" : "length") };
	if (role === "end") {
		min.push({ ticks: -shortest.ticks, limit: shortest.limit });
		max.push(recordingAfter);
	} else if (role === "start") {
		max.push(shortest);
		if (recordingBefore !== undefined) min.push({ ticks: recordingBefore, limit: because("recording") });
	} else if (role === "slip") {
		min.push({ ticks: recordingBefore ?? 0, limit: because("recording") });
		max.push(recordingAfter);
	}
	// A clip on the same track that takes no part stays where it is.
	const others = (track.elements as TimelineElement[]).filter((other) => !parts.some((member) => member.element.id === other.id));
	if (role === "end" || role === "move") {
		const next = others.filter((other) => other.startTime >= endOf(element) - frameTicks / 2).sort((a, b) => a.startTime - b.startTime)[0];
		if (next) max.push({ ticks: Math.max(0, next.startTime - endOf(element)), limit: because("clip", next.id) });
	}
	if (role === "start" || role === "move") {
		const last = others.filter((other) => endOf(other) <= element.startTime + frameTicks / 2).sort((a, b) => endOf(b) - endOf(a))[0];
		min.push({ ticks: Math.min(0, (last ? endOf(last) : 0) - element.startTime), limit: because("clip", last?.id) });
	}
	return { min, max };
}

/**
 * The clip's keys after its recording moved under it by `offset`: they stay with the footage, as in a trim.
 * The keys a slide transition gave the clip to come in with stay at its start, with the transition.
 */
function movedKeys({ tracks, element, offset }: { tracks: SceneTracks; element: TimelineElement; offset: number }): TimelineElement["animations"] {
	const moved = shiftAnimationTimes({ animations: element.animations, offset: ticks(offset) });
	if (!moved || offset === 0) return moved;
	for (const { element: part } of transitionPartsOf({ tracks, elementId: element.id })) {
		const type = transitionPartType(part);
		const path = type && SLIDE_IN[type]?.path;
		const keys = path && (element.animations?.[path] as ScalarChannel | undefined)?.keys;
		if (!path || !keys) continue;
		const inOrder = [...keys].sort((a, b) => a.time - b.time);
		const slideIn = [inOrder[0], inOrder.find((key) => Math.abs(key.time - part.duration) <= 1) ?? inOrder[1]];
		if (!slideIn[1] || slideIn[0] === slideIn[1] || slideIn[0].time !== 0) continue;
		const channel = moved[path] as ScalarChannel;
		const rest = channel.keys.filter((key) => !slideIn.some(({ id }) => id === key.id) && !slideIn.some(({ time }) => time === key.time));
		const all: ScalarAnimationKey[] = [...slideIn, ...rest].sort((a, b) => a.time - b.time);
		return { ...moved, [path]: { ...channel, keys: all } };
	}
	return moved;
}

/** The clip after its part in an edit of `delta` ticks of the timeline. */
function changed({ tracks, part: { element, role }, delta }: { tracks: SceneTracks; part: Part; delta: number }): TimelineElement {
	if (role === "move") return { ...element, startTime: ticks(element.startTime + delta) };
	const recording = recordingLength(element);
	if (role === "end") {
		const duration = element.duration + delta;
		const played = clipSpeed(element).sourceAt(duration);
		return {
			...element,
			duration: ticks(duration),
			trimEnd: ticks(Math.max(0, recording === undefined ? element.trimEnd - delta : recording - element.trimStart - played)),
		};
	}
	const trimStart = Math.max(0, Math.round(element.trimStart + clipSpeed(element).sourceAt(delta)));
	const animations = movedKeys({ tracks, element, offset: -delta });
	if (role === "start") {
		const next = { ...element, startTime: ticks(element.startTime + delta), duration: ticks(element.duration - delta), trimStart: ticks(trimStart), animations } as TimelineElement;
		// A caption that now starts before its own beginning: its words, which count from there, stay on the speech.
		const early = trimStart - element.trimStart - delta;
		return next.type === "text" && next.caption && early > 0 ? { ...next, caption: wordsLater(next.caption, early / TICKS_PER_SECOND) } : next;
	}
	const played = speedCurve({ retime: retimeOf(element), trimStart }).sourceAt(element.duration);
	return { ...element, trimStart: ticks(trimStart), trimEnd: ticks(Math.max(0, (recording ?? trimStart + played) - trimStart - played)), animations } as TimelineElement;
}

function withElements(tracks: SceneTracks, next: ReadonlyMap<string, TimelineElement>): SceneTracks {
	const swap = <TTrack extends TimelineTrack>(track: TTrack): TTrack => track.elements.some(({ id }) => next.has(id))
		? { ...track, elements: track.elements.map((element) => next.get(element.id) ?? element) } as TTrack : track;
	return { main: swap(tracks.main), overlay: tracks.overlay.map(swap), audio: tracks.audio.map(swap) };
}

/**
 * Starts a roll, slip or slide. A roll moves the cut at the clip's start, or with `edge: "end"` the one at
 * its end. `sound: false` leaves the video's separated sound where it is.
 */
export function startFineTrim({ tracks, scenes, kind, ref, edge = "start", sound = true, fps }: {
	tracks: SceneTracks;
	/** All scenes of the project, for how much recording a multicam clip's angle has. */
	scenes?: readonly TScene[];
	kind: FineTrimKind;
	ref: ElementRef;
	edge?: "start" | "end";
	sound?: boolean;
	fps: FrameRate;
}): FineTrim | FineTrimRefusal {
	const frameTicks = frameTicksOf(fps);
	const track = tracksOf(tracks).find(({ id }) => id === ref.trackId);
	const element = (track?.elements as TimelineElement[] | undefined)?.find(({ id }) => id === ref.elementId);
	if (!track || !element) return { refused: "missing", elementId: ref.elementId };
	const refOf = (placed: Placed): ElementRef => ({ trackId: placed.track.id, elementId: placed.element.id });
	const clip: Placed = { element, track };
	const heard = (placed: Placed, role: Part["role"]): Part[] => sound
		? soundOf({ tracks, clip: placed.element, at: role === "start" || role === "end" ? role : undefined, frameTicks }).map((audio) => ({ ...audio, role })) : [];
	const part = (placed: Placed, role: Part["role"]): Part[] => [{ ...placed, role }, ...heard(placed, role)];

	let parts: Part[];
	let start = clip;
	let before: Placed | undefined;
	let after: Placed | undefined;
	if (kind === "slip") {
		if (recordingLength(element) === undefined) return { refused: "no-recording", elementId: element.id };
		parts = part(clip, "slip");
	} else if (kind === "roll") {
		const other = neighbour({ ...clip, side: edge === "start" ? "before" : "after", frameTicks });
		if (!other) return { refused: "no-neighbour", elementId: element.id };
		[before, start] = edge === "start" ? [other, clip] : [clip, other];
		parts = [...part(before, "end"), ...part(start, "start")];
	} else {
		before = neighbour({ ...clip, side: "before", frameTicks });
		after = neighbour({ ...clip, side: "after", frameTicks });
		if (!before || !after) return { refused: "no-neighbour", elementId: element.id };
		parts = [...part(before, "end"), ...part(clip, "move"), ...part(after, "start")];
	}
	const locked = parts.find((member) => isLockedElement(member.track, member.element));
	if (locked) return { refused: "locked", elementId: locked.element.id };

	// The nearest limit each way, in whole frames: the cut stays on the frames it was on.
	const bounds = parts.map((member) => boundsOf({ tracks, scenes, part: member, parts, frameTicks }));
	const nearest = (list: Bound[], sign: 1 | -1): { frames: number; limit: FineTrimLimit | null } => list.reduce<{ frames: number; limit: FineTrimLimit | null }>((found, bound) => {
		// Splits and speeds round a recording's end to a tick: that much short of a frame still fits it.
		const frames = Math.max(0, Math.floor((bound.ticks * sign + 1) / frameTicks));
		return frames < found.frames ? { frames, limit: bound.limit } : found;
	}, { frames: Infinity, limit: null });
	const back = nearest(bounds.flatMap(({ min }) => min), -1);
	const on = nearest(bounds.flatMap(({ max }) => max), 1);
	const min = back.frames === 0 ? 0 : -back.frames;
	const max = on.frames;

	return {
		kind,
		from: tracks,
		ref: refOf(start),
		...(before && { before: refOf(before) }),
		...(after && { after: refOf(after) }),
		elementIds: new Set(parts.map((member) => member.element.id)),
		movingIds: new Set(parts.filter(({ role }) => role === "move" || role === "slip").map((member) => member.element.id)),
		min, max, minLimit: back.limit, maxLimit: on.limit,
		at: (asked) => {
			const wanted = Math.round(asked);
			const frames = Math.min(max, Math.max(min, wanted));
			const limit = wanted < min ? back.limit : wanted > max ? on.limit : null;
			if (frames === 0) return { frames: 0, tracks, limit };
			const delta = Math.round(frames * frameTicks);
			const next = new Map(parts.map((member) => [member.element.id, changed({ tracks, part: member, delta })] as const));
			return { frames, tracks: followClipLinks({ before: tracks, after: withElements(tracks, next) }), limit };
		},
	};
}

/**
 * The whole frames that bring an edit to a spoken word: `starts` puts the cut (or the clip's start) where
 * the word starts, `ends` puts the cut (or the clip's end) where it ends, on the frame that leaves the word
 * whole. `words` are those of the clip `of`, which stays where it is on the timeline (for a slip, the clip
 * itself). Of several words with this text the nearest within reach, or with an `occurrence` that one of
 * them, in order. An error message when none is within reach.
 */
export function framesToWord({ trim, of, words, word, at, fps }: {
	trim: FineTrim;
	of: TimelineElement;
	words: readonly SourceWord[];
	word: WordRef;
	at: "starts" | "ends";
	fps: FrameRate;
}): { frames: number; word: SourceWord } | string {
	const text = typeof word === "string" ? word : word?.text;
	const occurrence = typeof word === "string" ? undefined : word?.occurrence;
	if (typeof text !== "string" || !text.trim()) return "a word reference needs text";
	if (occurrence !== undefined && (!Number.isInteger(occurrence) || occurrence < 1)) return "occurrence must be 1 or more";
	const clip = tracksOf(trim.from).flatMap((track): TimelineElement[] => track.elements).find(({ id }) => id === trim.ref.elementId);
	if (!clip) return "the clip is gone";
	const frameTicks = frameTicksOf(fps);
	const speed = clipSpeed(of);
	const now = at === "starts" || trim.kind === "roll" ? clip.startTime : endOf(clip);
	// A clip that stays as it is has only the words it plays.
	const [from, until] = trim.elementIds.has(of.id) ? [-Infinity, Infinity] : [of.trimStart, clipSourceEnd(of)];
	const played = words.filter((candidate) => {
		const moment = (at === "starts" ? candidate.start : candidate.end) * TICKS_PER_SECOND;
		return moment >= from - 1 && moment <= until + 1;
	});
	const same = played.filter((candidate) => sameWord(candidate.text, text)).map((candidate) => {
		const moment = of.startTime + speed.clipAt((at === "starts" ? candidate.start : candidate.end) * TICKS_PER_SECOND - of.trimStart);
		const steps = (moment - now) / frameTicks;
		return { word: candidate, frames: (at === "starts" ? Math.floor(steps + 1e-6) : Math.ceil(steps - 1e-6)) + 0 };
	});
	if (same.length === 0) return `no "${text}" in the clip's words`;
	const reach = same.filter(({ frames }) => frames >= trim.min && frames <= trim.max);
	const found = occurrence === undefined ? reach.reduce<(typeof reach)[number] | undefined>((best, one) => (best && Math.abs(best.frames) <= Math.abs(one.frames) ? best : one), undefined) : reach[occurrence - 1];
	if (found) return found;
	return reach.length > 0 ? `only ${reach.length} of "${text}" within reach` : `"${text}" is out of reach`;
}
