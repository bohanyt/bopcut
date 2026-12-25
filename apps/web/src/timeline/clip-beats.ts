// The beats of the music a clip plays, on the timeline: where they are marked, what edits snap to, and
// cutting clips on them (pure). The beats are kept with the media in seconds of the file (media/beats.ts), so
// they stay on the beat when the clip is trimmed, moved or its speed changes.
import type { FrameRate } from "opencut-wasm";
import { type MediaBeats, shownBeats } from "@/media/beats";
import { clipSpeed } from "@/retime/curve";
import type { ElementRef, SceneTracks, TimelineElement, TimelineTrack, TScene } from "@/timeline";
import { stretchedContent, wholeTemplatePatch } from "@/templates/stretch";
import { isSeparatedAudioOf, isSourceAudioEnabled, isSourceAudioSeparated } from "@/timeline/audio-separation";
import { followClipLinks } from "@/timeline/caption-link";
import { isLockedElement } from "@/timeline/lock";
import type { SnapPoint } from "@/timeline/snapping";
import { followSeparatedAudio } from "@/timeline/separated-audio-follow";
import { closeTrackGaps } from "@/timeline/track-gaps";
import { isTransitionPart } from "@/timeline/transition-link";
import { applyElementUpdates, type ElementUpdate } from "@/timeline/update-pipeline";
import { type MediaTime, mediaTime, roundFrameTicks, TICKS_PER_SECOND } from "@/wasm";

/** How many beats one clip runs for: each beat, every other one, a bar, two bars. */
export const BEAT_STEPS = [1, 2, 4, 8] as const;
export type BeatStep = (typeof BEAT_STEPS)[number];

/** A beat a clip plays. `index` counts from the first beat of a bar: 0, 4, 8, … start one. */
export type ClipBeat = { time: MediaTime; index: number };

type BeatMedia = { id: string; beats?: MediaBeats };

/** The media whose sound the clip plays, or null: a video whose sound is taken out or off plays none. */
export function heardMediaId(element: TimelineElement): string | null {
	if (element.type === "audio") return element.sourceType === "upload" ? element.mediaId : null;
	return element.type === "video" && isSourceAudioEnabled({ element }) ? element.mediaId : null;
}

type Placed = { element: TimelineElement; fps: FrameRate; beats: ClipBeat[] };
/** By the media's beats, then by clip: a clip that did not change is not worked out again. */
const placed = new WeakMap<MediaBeats, Map<string, Placed>>();

/** The beats inside the part of its media the clip plays, on the timeline, on whole frames. */
export function beatsOnClip(element: TimelineElement, beats: MediaBeats, fps: FrameRate): ClipBeat[] {
	let clips = placed.get(beats);
	if (!clips) placed.set(beats, (clips = new Map()));
	const kept = clips.get(element.id);
	if (kept?.element === element && kept.fps.numerator === fps.numerator && kept.fps.denominator === fps.denominator) return kept.beats;

	const speed = clipSpeed(element, TICKS_PER_SECOND);
	const from = element.trimStart / TICKS_PER_SECOND, to = from + speed.sourceAt(element.duration / TICKS_PER_SECOND);
	const found: ClipBeat[] = [];
	for (let index = 0; index < beats.at.length; index++) {
		const at = beats.at[index];
		if (at < from) continue;
		if (at >= to) break;
		const time = roundFrameTicks({ ticks: element.startTime + Math.round(speed.clipAt(at - from) * TICKS_PER_SECOND), fps });
		found.push({ time: mediaTime({ ticks: time }), index: index - beats.bar });
	}
	clips.set(element.id, { element, fps, beats: found });
	return found;
}

const tracksOf = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];

type BeatsInput = { tracks: SceneTracks; media: readonly BeatMedia[]; fps: FrameRate; excludeElementIds?: ReadonlySet<string> };

/** Each clip whose beats are shown, with them. */
function clipsWithBeats({ tracks, media, fps, excludeElementIds }: BeatsInput): { track: TimelineTrack; element: TimelineElement; beats: ClipBeat[] }[] {
	const shown = new Map(media.flatMap((asset) => {
		const beats = shownBeats(asset);
		return beats ? [[asset.id, beats] as const] : [];
	}));
	if (shown.size === 0) return [];
	return tracksOf(tracks).flatMap((track) => (track.elements as TimelineElement[]).flatMap((element) => {
		const mediaId = excludeElementIds?.has(element.id) ? null : heardMediaId(element);
		const beats = mediaId === null ? undefined : shown.get(mediaId);
		return beats ? [{ track, element, beats: beatsOnClip(element, beats, fps) }] : [];
	}));
}

/** The beats that are shown, for edits to snap to; those of the clips in `excludeElementIds` move with the edit. */
export function getBeatSnapPoints(input: BeatsInput): SnapPoint[] {
	return clipsWithBeats(input).flatMap(({ track, element, beats }) =>
		beats.map(({ time }): SnapPoint => ({ time, type: "beat", elementId: element.id, trackId: track.id })));
}

const endOf = (element: TimelineElement) => element.startTime + element.duration;

/**
 * The clips Cut on the beats works on, in order, or null: two or more that follow each other on one track
 * with a picture, none of them locked.
 */
function clipsToCut(tracks: SceneTracks, refs: readonly ElementRef[]): { track: TimelineTrack; clips: TimelineElement[] } | null {
	const track = refs.length > 1 && refs.every(({ trackId }) => trackId === refs[0].trackId) ? [tracks.main, ...tracks.overlay].find(({ id }) => id === refs[0].trackId) : undefined;
	if (!track) return null;
	const ids = new Set(refs.map(({ elementId }) => elementId));
	// The part a transition shows of a clip before the cut follows that clip.
	const inOrder = (track.elements as TimelineElement[]).filter((element) => !isTransitionPart(element)).sort((a, b) => a.startTime - b.startTime);
	const first = inOrder.findIndex(({ id }) => ids.has(id));
	const clips = first < 0 ? [] : inOrder.slice(first, first + inOrder.filter(({ id }) => ids.has(id)).length);
	return clips.length > 1 && clips.every((clip) => ids.has(clip.id) && !isLockedElement(track, clip)) ? { track, clips } : null;
}

/** The most ticks a clip can last from its start with the material it has; a picture or a text has no end. */
function longest(clip: TimelineElement): number {
	if (clip.type !== "video" && clip.type !== "compound") return Infinity;
	const speed = clipSpeed(clip);
	const end = clip.sourceDuration ?? clip.trimStart + speed.sourceAt(clip.duration) + clip.trimEnd;
	return speed.clipAt(end - clip.trimStart);
}

/** What makes the clip last `duration` ticks: what it shows starts where it did, and the rest is trimmed off its end. */
function lastingPatch(clip: TimelineElement, duration: MediaTime, stretches: boolean): Partial<TimelineElement> {
	if (stretches) return { duration, ...wholeTemplatePatch(duration) };
	const speed = clipSpeed(clip);
	const trimEnd = Math.max(0, Math.round(clip.trimEnd + speed.sourceAt(clip.duration) - speed.sourceAt(duration)));
	return { duration, trimEnd: mediaTime({ ticks: trimEnd }) };
}

/** The sound taken out of a video that still starts and ends with it: it goes on doing so. */
function soundOf(tracks: SceneTracks, clip: TimelineElement): { trackId: string; element: TimelineElement }[] {
	if (clip.type !== "video" || !isSourceAudioSeparated({ element: clip })) return [];
	return tracks.audio.flatMap((track) => track.elements
		.filter((element) => element.startTime === clip.startTime && element.duration === clip.duration && !isLockedElement(track, element) && isSeparatedAudioOf({ audio: element, video: clip }))
		.map((element) => ({ trackId: track.id, element })));
}

/** The changes of the audio tracks on which they leave no two clips over each other. */
function withRoom(tracks: SceneTracks, updates: readonly ElementUpdate[]): ElementUpdate[] {
	return tracks.audio.flatMap((track) => {
		const own = updates.filter(({ trackId }) => trackId === track.id);
		if (own.length === 0) return [];
		const spans = track.elements.map((element) => ({ ...element, ...own.find(({ elementId }) => elementId === element.id)?.patch }))
			.sort((a, b) => a.startTime - b.startTime);
		return spans.every((span, index) => index === 0 || span.startTime >= spans[index - 1].startTime + spans[index - 1].duration) ? own : [];
	});
}

/** The beats after `from`, of every clip that shows its beats but these. */
function beatsAfter(input: BeatsInput, from: number): ClipBeat[] {
	return clipsWithBeats(input).flatMap(({ beats }) => beats).filter(({ time }) => time > from).sort((a, b) => a.time - b.time);
}

/** Whether these clips can be cut on beats that are shown. */
export function canCutOnBeats({ refs, ...input }: BeatsInput & { refs: readonly ElementRef[] }): boolean {
	const cut = clipsToCut(input.tracks, refs);
	return !!cut && beatsAfter({ ...input, excludeElementIds: new Set(cut.clips.map(({ id }) => id)) }, cut.clips[0].startTime).length > 0;
}

export type CutOnBeats = {
	tracks: SceneTracks;
	/** Clips that now end on a beat, and those that do not: too short to reach one, or the music was over. */
	onBeat: number;
	offBeat: number;
};

/**
 * Lays the clips end to end from where the first one starts, each running to the next beat that counts
 * (`every` one). A clip with too little material for that ends on the last beat it reaches, whichever that
 * is; when it reaches none, or no music is left, it keeps the length it can have. The clips after them stay
 * where they are, or move on when there is no room; with `ripples` they also close up.
 */
export function cutOnBeats({ refs, every, ripples, scenes, newId, ...input }: Omit<BeatsInput, "excludeElementIds"> & {
	refs: readonly ElementRef[]; every: BeatStep; ripples: boolean; scenes: readonly TScene[]; newId: () => string;
}): CutOnBeats | null {
	const { tracks, fps } = input;
	const cut = clipsToCut(tracks, refs);
	if (!cut) return null;
	const { track, clips } = cut;
	const all = beatsAfter({ ...input, excludeElementIds: new Set(clips.map(({ id }) => id)) }, clips[0].startTime);
	const grid = all.filter(({ index }) => index % every === 0).map(({ time }) => time);
	if (grid.length === 0) return null;
	const gaps = grid.slice(1).map((time, index) => time - grid[index]).sort((a, b) => a - b);
	/** The usual time between two of them. */
	const step = gaps.length ? gaps[gaps.length >> 1] : grid[0] - clips[0].startTime;

	const updates: ElementUpdate[] = [], sounds: ElementUpdate[] = [];
	let at = clips[0].startTime as number, onBeat = 0;
	for (const clip of clips) {
		const stretches = stretchedContent(scenes, clip) !== null;
		const reach = at + (stretches ? Infinity : longest(clip));
		// Not one right after the start: that would leave a flash of the first clip.
		const next = grid.find((time) => time >= at + step / 2);
		// Music that starts much later does not stretch the clip up to it.
		const wanted = next !== undefined && next - at <= Math.max(step * 1.5, clip.duration) ? next : null;
		const beat = wanted === null || wanted <= reach ? wanted : (all.findLast(({ time }) => time > at && time <= reach)?.time ?? null);
		if (beat !== null) onBeat++;
		const end = beat ?? (wanted === null ? at + clip.duration : Math.floor(reach));
		const lasting = (element: TimelineElement) => ({ ...(at !== clip.startTime && { startTime: mediaTime({ ticks: at }) }), ...lastingPatch(element, mediaTime({ ticks: end - at }), stretches) }) as Partial<TimelineElement>;
		updates.push({ trackId: track.id, elementId: clip.id, patch: lasting(clip) });
		sounds.push(...soundOf(tracks, clip).map(({ trackId, element }) => ({ trackId, elementId: element.id, patch: lasting(element) })));
		at = end;
	}

	// The clips after them make room when the last one now ends later.
	const oldEnd = Math.max(...clips.map(endOf));
	const after = (track.elements as TimelineElement[]).filter((element) => element.startTime >= oldEnd && !isTransitionPart(element));
	const push = after.length ? at - Math.min(...after.map(({ startTime }) => startTime as number)) : 0;
	if (push > 0) {
		if (after.some((element) => isLockedElement(track, element))) return null;
		updates.push(...after.map((element) => ({ trackId: track.id, elementId: element.id, patch: { startTime: mediaTime({ ticks: element.startTime + push }) } })));
	}
	const roomy = push > 0 ? followSeparatedAudio({
		tracks, before: new Map(after.map((element) => [element.id, element])),
		moved: after.map((element) => ({ ...element, startTime: mediaTime({ ticks: element.startTime + push }) })),
	}).tracks : tracks;
	updates.push(...withRoom(roomy, sounds));
	const placedClips = followClipLinks({ before: tracks, after: applyElementUpdates({ tracks: roomy, updates, boundaryIdPrefix: newId() }) });
	const closed = ripples && at < oldEnd ? closeTrackGaps({ tracks: placedClips, gaps: [{ trackId: track.id, from: at, to: oldEnd }] }).tracks : placedClips;
	return { tracks: closed, onBeat, offBeat: clips.length - onBeat };
}
