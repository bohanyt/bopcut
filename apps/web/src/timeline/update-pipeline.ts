import { mapAnimationTimes, scaleAnimationTimes, shiftAnimationTimes } from "@/animation";
import {
	clampRetimeRate,
	getClipTimeAtSourceTime,
	getSourceSpanAtClipTime,
	getTimelineDurationForSourceSpan,
	normalizeRetime,
	sameRetime,
	speedCurve,
	withoutRamp,
	type SpeedCurve,
} from "@/retime";
import type { ElementRef, RetimeConfig, SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";
import { isRetimableElement } from "@/timeline";
import { isSeparatedAudioOf, isSourceAudioSeparated } from "@/timeline/audio-separation";
import { isLockedElement } from "@/timeline/lock";
import { followSeparatedAudio } from "@/timeline/separated-audio-follow";
import {
	findTrackInSceneTracks,
	updateElementInSceneTracks,
	updateTrackInSceneTracks,
} from "@/timeline/track-element-update";
import { rippleShiftElements, runsIntoLocked } from "@/ripple";
import { TICKS_PER_SECOND, ZERO_MEDIA_TIME, mediaTime, roundFrameTicks, roundMediaTime, subMediaTime } from "@/wasm";
import type { FrameRate } from "opencut-wasm";
import { reconcileCaptionEdit, wordsLater } from "@/text/caption";

type ElementUpdateField = keyof TimelineElement | string;

export interface ElementUpdate extends ElementRef {
	patch: Partial<TimelineElement>;
}

export function applyElementUpdates({
	tracks,
	updates,
	boundaryIdPrefix,
}: {
	tracks: SceneTracks;
	updates: readonly ElementUpdate[];
	boundaryIdPrefix: string;
}): SceneTracks {
	let updatedTracks = tracks;
	for (const [index, { trackId, elementId, patch }] of updates.entries()) {
		const track = findTrackInSceneTracks({ tracks: updatedTracks, trackId });
		if (!track?.elements.some((element) => element.id === elementId)) continue;
		const context = {
			tracks: updatedTracks,
			trackId,
			boundaryIdPrefix: `${boundaryIdPrefix}:${index}`,
		};
		updatedTracks = updateElementInSceneTracks({
			tracks: updatedTracks,
			trackId,
			elementId,
			update: (element) => applyElementUpdate({ element, patch, context }),
		});
	}
	return updatedTracks;
}

export function applyElementRetime({
	tracks,
	trackId,
	elementId,
	retime,
	rippleEnabled,
	boundaryIdPrefix,
	fps,
}: ElementRef & {
	tracks: SceneTracks;
	retime?: RetimeConfig;
	rippleEnabled: boolean;
	boundaryIdPrefix: string;
	/** The project's frame rate: the new duration lands on its frame grid. */
	fps?: FrameRate;
}): SceneTracks | null | "locked" {
	const track = findTrackInSceneTracks({ tracks, trackId });
	const element = track?.elements.find((candidate) => candidate.id === elementId);
	if (!track || !element || !isRetimableElement(element)) return tracks;
	// A locked clip (or one on a locked track) keeps its speed.
	if (isLockedElement(track, element)) return "locked";

	const next = applyElementUpdate({
		element,
		patch: { retime },
		context: { tracks, trackId, boundaryIdPrefix, fps },
	});
	if (!isRetimableElement(next)) return tracks;
	const delta = next.duration - element.duration;
	if (delta === 0 && sameRetime(next.retime, element.retime)) return tracks;

	const end = element.startTime + element.duration;
	let shiftFrom = end;
	let shiftBy = delta;
	if (delta > 0) {
		let nextStart = Infinity;
		for (const candidate of track.elements) {
			if (candidate.id !== elementId && candidate.startTime >= element.startTime) {
				nextStart = Math.min(nextStart, candidate.startTime);
			}
		}
		if (!rippleEnabled && end + delta > nextStart) return null;
		// Preserve gaps to later clips. If old clips already overlap, make room for the new span.
		shiftFrom = Math.min(end, nextStart);
		shiftBy = Math.max(delta, end + delta - nextStart);
	}

	// With ripple, later clips move, up to a locked one: they stay from there on, and a longer clip that
	// would push clips into it is refused ("locked").
	let blocked = false;
	const updated = updateTrackInSceneTracks({
		tracks,
		trackId,
		update: <TTrack extends TimelineTrack>(current: TTrack): TTrack => {
			const shifted = rippleEnabled && shiftBy !== 0
				? rippleShiftElements<TimelineElement>({
						track: current,
						elements: current.elements,
						afterTime: shiftFrom,
						shiftAmount: -shiftBy,
					})
				: { elements: current.elements, stop: Infinity };
			const elements = shifted.elements.map((candidate) => candidate.id === elementId ? next : candidate);
			if (shiftBy > 0) blocked = runsIntoLocked({ before: current.elements, after: elements, stop: shifted.stop });
			return { ...current, elements } as TTrack;
		},
	});
	if (blocked) return "locked";
	// A video whose sound was extracted: its separated audio keeps playing what the picture shows.
	const heard = element.type === "video" && next.type === "video" && isSourceAudioSeparated({ element })
		? retimeSeparatedAudio({ tracks: updated, video: element, next, rippleEnabled, boundaryIdPrefix, fps })
		: updated;
	if (heard === null || heard === "locked") return heard;
	// And that of the videos ripple moved goes with them.
	const before = new Map(track.elements.map((candidate) => [candidate.id, candidate]));
	const moved = findTrackInSceneTracks({ tracks: updated, trackId })!.elements
		.filter((candidate) => candidate.id !== elementId && candidate.startTime !== before.get(candidate.id)?.startTime);
	return followSeparatedAudio({ tracks: heard, before, moved, from: tracks }).tracks;
}

/**
 * Gives the separated audio of `video` (the clips Extract audio made, still in sync: see
 * isSeparatedAudioOf) the video's new speed: each piece starts where its source moment now plays in
 * the picture and lasts as long as its sound at that speed. A piece that grows into the next clip on
 * its track pushes the later clips back with ripple, and refuses the change (null) without it; with
 * ripple, pushing them into a locked clip is refused too ("locked").
 */
function retimeSeparatedAudio({ tracks, video, next, rippleEnabled, boundaryIdPrefix, fps }: {
	tracks: SceneTracks;
	video: TimelineElement & { type: "video" };
	next: TimelineElement & { type: "video" };
	rippleEnabled: boolean;
	boundaryIdPrefix: string;
	fps?: FrameRate;
}): SceneTracks | null | "locked" {
	let result = tracks;
	for (const track of tracks.audio) {
		const pieces = track.elements.filter((candidate) => isSeparatedAudioOf({ audio: candidate, video }));
		for (const piece of pieces) {
			const current = findTrackInSceneTracks({ tracks: result, trackId: track.id });
			const audio = current?.elements.find((candidate) => candidate.id === piece.id);
			if (!current || !audio || audio.type !== "audio") continue;
			// A locked piece (or one on a locked track) keeps its speed and place, so the video's cannot change.
			if (isLockedElement(current, audio)) return "locked";
			const retimed = applyElementUpdate({
				element: audio,
				patch: { retime: next.retime },
				context: { tracks: result, trackId: track.id, boundaryIdPrefix: `${boundaryIdPrefix}:audio:${audio.id}`, fps },
			});
			const startTime = mediaTime({ ticks: Math.round(next.startTime + getClipTimeAtSourceTime({
				sourceTime: Math.max(0, audio.trimStart - video.trimStart), trimStart: next.trimStart, retime: next.retime,
			})) });
			const moved = { ...retimed, startTime } as TimelineElement;
			const oldEnd = audio.startTime + audio.duration;
			const newEnd = moved.startTime + moved.duration;
			const others = current.elements.filter((candidate) => candidate.id !== audio.id);
			const overlaps = (candidate: TimelineElement, start: number, end: number) => candidate.startTime < end && candidate.startTime + candidate.duration > start;
			// Only a clip it newly runs into: one it already overlapped is no new problem.
			const blocked = others.some((candidate) => overlaps(candidate, moved.startTime, newEnd) && !overlaps(candidate, audio.startTime, oldEnd));
			if (blocked && !rippleEnabled) return null;
			// With ripple a locked clip it newly lands on cannot move out of its way, before or after it.
			if (others.some((candidate) => isLockedElement(current, candidate) && overlaps(candidate, moved.startTime, newEnd)
				&& !overlaps(candidate, audio.startTime, oldEnd))) return "locked";
			const shifted = rippleEnabled && newEnd !== oldEnd
				? rippleShiftElements<TimelineElement>({ track: current, elements: others, afterTime: oldEnd, shiftAmount: oldEnd - newEnd })
				: { elements: others, stop: Infinity };
			const { elements } = shifted;
			if (newEnd > oldEnd && runsIntoLocked({ before: [...others, audio], after: [...elements, moved], stop: shifted.stop })) return "locked";
			result = updateTrackInSceneTracks({
				tracks: result,
				trackId: track.id,
				update: <TTrack extends TimelineTrack>(currentTrack: TTrack): TTrack => ({
					...currentTrack,
					elements: [...elements, moved].sort((a, b) => a.startTime - b.startTime),
				} as TTrack),
			});
		}
	}
	return result;
}

export interface ElementUpdateContext {
	tracks: SceneTracks;
	trackId: string;
	boundaryIdPrefix?: string;
	/** Without it a retimed duration is only rounded to ticks. */
	fps?: FrameRate;
}

interface ElementUpdateRuleResult {
	element: TimelineElement;
	changedFields?: ElementUpdateField[];
}

interface ElementUpdateRuleParams {
	element: TimelineElement;
	originalElement: TimelineElement;
	patch: Partial<TimelineElement>;
	context: ElementUpdateContext;
}

interface ElementUpdateRule {
	triggers: ElementUpdateField[];
	apply: (params: ElementUpdateRuleParams) => ElementUpdateRuleResult;
}

const deriveRules: ElementUpdateRule[] = [
	{
		triggers: ["retime"],
		apply: ({ element, originalElement, patch, context }) => {
			if (!("retime" in patch) || !isRetimableElement(element)) {
				return { element };
			}

			let nextRetime = patch.retime ? normalizeRetime(patch.retime) : undefined;

			const sourceDuration = getSourceDuration({
				trimStart: originalElement.trimStart,
				trimEnd: originalElement.trimEnd,
				duration: originalElement.duration,
				sourceDuration: isRetimableElement(originalElement)
					? originalElement.sourceDuration
					: undefined,
				retime: isRetimableElement(originalElement)
					? originalElement.retime
					: undefined,
			});
			const visibleSourceSpan = Math.max(
				0,
				sourceDuration - element.trimStart - element.trimEnd,
			);
			let nextDuration = roundMediaTime({
				time: getTimelineDurationForSourceSpan({
					sourceSpan: visibleSourceSpan,
					trimStart: element.trimStart,
					retime: nextRetime,
				}),
			});
			let trimEnd = element.trimEnd;
			if (context.fps && visibleSourceSpan > 0) {
				const onGrid = speedOnFrameGrid({
					fps: context.fps,
					duration: nextDuration,
					speed: speedCurve({ retime: nextRetime, trimStart: element.trimStart }),
					// The source after the clip's start that it may show: its trimmed tail too.
					availableSource: sourceDuration - element.trimStart,
				});
				nextDuration = mediaTime({ ticks: onGrid.duration });
				trimEnd = mediaTime({ ticks: onGrid.trimEnd });
				if (onGrid.fittedRate !== undefined) {
					nextRetime = { ...withoutRamp(nextRetime ?? { rate: 1 }), rate: onGrid.fittedRate };
				}
			}

			const animations = Object.hasOwn(patch, "animations")
				? element.animations
				: animationsAtSpeed({
						animations: element.animations,
						from: speedCurve({ retime: isRetimableElement(originalElement) ? originalElement.retime : undefined, trimStart: element.trimStart }),
						to: speedCurve({ retime: nextRetime, trimStart: element.trimStart }),
					});

			return {
				element: {
					...element,
					retime: nextRetime,
					duration: nextDuration,
					trimEnd,
					animations,
				},
				changedFields: trimEnd === element.trimEnd
					? ["retime", "duration", "animations"]
					: ["retime", "duration", "trimEnd", "animations"],
			};
		},
	},
];

/** The clip's keys after its speed changed: they stay on the same footage. */
function animationsAtSpeed({ animations, from, to }: {
	animations: TimelineElement["animations"];
	from: SpeedCurve;
	to: SpeedCurve;
}): TimelineElement["animations"] {
	// From rate r1 to r2 each key time scales by r1 / r2.
	if (from.constant !== undefined && to.constant !== undefined) return scaleAnimationTimes({ animations, factor: from.constant / to.constant });
	return mapAnimationTimes({ animations, map: (time) => to.clipAt(from.sourceAt(time)) });
}

/**
 * Keys after a left-edge trim or extension (the patch keeps the right edge): they stay with the footage,
 * by the requested edge move. The main track can still move the clip to its start afterwards.
 */
function animationsAfterLeftTrim({
	element,
	patch,
}: {
	element: TimelineElement;
	patch: Partial<TimelineElement>;
}): TimelineElement["animations"] {
	if (!element.animations || patch.startTime === undefined || patch.startTime === element.startTime ||
		patch.trimStart === undefined || patch.duration === undefined ||
		patch.startTime + patch.duration !== element.startTime + element.duration) {
		return element.animations;
	}
	return shiftAnimationTimes({
		animations: element.animations,
		offset: subMediaTime({ a: element.startTime, b: patch.startTime }),
	});
}

const enforceRules: ElementUpdateRule[] = [
	{
		// A trim keeps every key, also those it puts out of sight before the start or after the end: they
		// are back when the clip is lengthened again (see shiftAnimationTimes).
		triggers: ["duration"],
		apply: ({ element, originalElement, patch }) => {
			const leftTrimmed = Object.hasOwn(patch, "animations") ? undefined : animationsAfterLeftTrim({
				element: originalElement,
				patch,
			});
			// Keys an earlier rule already moved (a speed change) are kept unless this is a left trim.
			const animations = leftTrimmed === undefined || leftTrimmed === originalElement.animations ? element.animations : leftTrimmed;
			return { element: { ...element, animations } };
		},
	},
	{
		triggers: ["startTime"],
		apply: ({ element, context }) => {
			const requestedStartTime =
				element.startTime < ZERO_MEDIA_TIME
					? ZERO_MEDIA_TIME
					: element.startTime;
			if (context.trackId !== context.tracks.main.id) {
				return {
					element: {
						...element,
						startTime: requestedStartTime,
					},
				};
			}

			const earliestElement = context.tracks.main.elements
				.filter((candidate) => candidate.id !== element.id)
				.reduce<TimelineElement | null>((earliest, candidate) => {
					if (!earliest || candidate.startTime < earliest.startTime) {
						return candidate;
					}
					return earliest;
				}, null);

			return {
				element: {
					...element,
					startTime:
						!earliestElement || requestedStartTime <= earliestElement.startTime
							? ZERO_MEDIA_TIME
							: requestedStartTime,
				},
			};
		},
	},
];

export function applyElementUpdate({
	element,
	patch,
	context,
}: {
	element: TimelineElement;
	patch: Partial<TimelineElement>;
	context: ElementUpdateContext;
}): TimelineElement {
	let nextElement = {
		...element,
		...patch,
		params: {
			...element.params,
			...(patch.params ?? {}),
		},
	} as TimelineElement;
	const changedFields = new Set(
		Object.keys(patch) as ElementUpdateField[],
	);

	for (const rule of deriveRules) {
		if (!shouldApplyRule({ rule, changedFields })) {
			continue;
		}

		const result = rule.apply({
			element: nextElement,
			originalElement: element,
			patch,
			context,
		});
		nextElement = result.element;
		for (const field of result.changedFields ?? []) {
			changedFields.add(field);
		}
	}

	for (const rule of enforceRules) {
		if (!shouldApplyRule({ rule, changedFields })) {
			continue;
		}

		nextElement = rule.apply({
			element: nextElement,
			originalElement: element,
			patch,
			context,
		}).element;
	}

	if (element.type !== "text" || nextElement.type !== "text") return nextElement;
	const early = startedEarlier({ element, patch });
	if (early <= 0 || !element.caption || nextElement.caption !== element.caption) return reconcileCaptionEdit(element, nextElement);
	const caption = wordsLater(element.caption, early / TICKS_PER_SECOND);
	return reconcileCaptionEdit(
		{ ...element, duration: mediaTime({ ticks: element.duration + early }), caption },
		{ ...nextElement, caption },
	);
}

/**
 * How much earlier than its own beginning a left-edge drag made a text start (ticks): its `trimStart` stops at 0,
 * so its word times, which count from there, move on by as much and stay on the speech.
 */
function startedEarlier({ element, patch }: { element: TimelineElement; patch: Partial<TimelineElement> }): number {
	if (patch.startTime === undefined || patch.trimStart === undefined || patch.duration === undefined
		|| patch.startTime + patch.duration !== element.startTime + element.duration) return 0;
	return (element.startTime - patch.startTime) - (element.trimStart - patch.trimStart);
}

function shouldApplyRule({
	rule,
	changedFields,
}: {
	rule: ElementUpdateRule;
	changedFields: Set<ElementUpdateField>;
}): boolean {
	return rule.triggers.some((trigger) => changedFields.has(trigger));
}

/**
 * A speed change keeps the clip on the project's frame grid and at least one frame long. The rate
 * stays as asked: the duration goes to the nearest frame the source can fill, and the source left
 * over after it (a part of a frame) goes into the end trim. When even one frame needs more source
 * than there is, the clip plays that frame at the one speed that fits (`fittedRate`).
 */
export function speedOnFrameGrid({ fps, duration, speed, availableSource }: {
	fps: FrameRate;
	/** The exact duration at the speed, in ticks. */
	duration: number;
	speed: SpeedCurve;
	/** The source after the clip's trimmed start, in ticks. */
	availableSource: number;
}): { duration: number; fittedRate?: number; trimEnd: number } {
	const frame = (TICKS_PER_SECOND * fps.denominator) / fps.numerator;
	const maxFrames = Math.floor(speed.clipAt(availableSource) / frame + 1e-9);
	if (maxFrames < 1) {
		const oneFrame = roundFrameTicks({ ticks: frame, fps });
		const fitted = clampRetimeRate({ rate: availableSource / oneFrame });
		return { duration: oneFrame, fittedRate: fitted, trimEnd: Math.max(0, Math.round(availableSource - oneFrame * fitted)) };
	}
	const frames = Math.min(maxFrames, Math.max(1, Math.round(duration / frame)));
	const onGrid = roundFrameTicks({ ticks: frames * frame, fps });
	return { duration: onGrid, trimEnd: Math.max(0, Math.round(availableSource - speed.sourceAt(onGrid))) };
}

function getSourceDuration({
	trimStart,
	trimEnd,
	duration,
	sourceDuration,
	retime,
}: {
	trimStart: number;
	trimEnd: number;
	duration: number;
	sourceDuration?: number;
	retime?: RetimeConfig;
}): number {
	if (typeof sourceDuration === "number") {
		return sourceDuration;
	}

	return (
		trimStart +
		getSourceSpanAtClipTime({
			clipTime: duration,
			trimStart,
			retime,
		}) +
		trimEnd
	);
}
