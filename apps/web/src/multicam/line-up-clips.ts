// Line up by sound on the timeline (#1816): which of the selected clips are recordings that can move, which
// one stays, and where the others go once their sound was compared (pure).
import type { FrameRate } from "opencut-wasm";
import { isRetimed } from "@/retime/curve";
import type { AudioElement, ElementRef, SceneTracks, TimelineElement, TimelineTrack, TrackType, VideoElement } from "@/timeline";
import { isSeparatedAudioOf } from "@/timeline/audio-separation";
import { followClipLinks } from "@/timeline/caption-link";
import { frameTicksOf } from "@/timeline/cuts";
import { isLockedElement } from "@/timeline/lock";
import { buildEmptyTrack } from "@/timeline/placement/track-factory";
import { canPlaceTimeSpansOnTrack } from "@/timeline/placement/overlap";
import { splitElementAt } from "@/timeline/split";
import { isTransitionPart } from "@/timeline/transition-link";
import { mediaTime, TICKS_PER_SECOND, ZERO_MEDIA_TIME } from "@/wasm";

/**
 * Why a recording stays where it is: its sound matches none clearly, it has none, its pieces no longer lie as
 * they were recorded, it plays at another speed, it is locked, or it would end before the timeline starts.
 */
export type StaysBecause = "weak" | "no-sound" | "cut" | "speed" | "locked" | "outside";

type RecordingClip = VideoElement | (AudioElement & { mediaId: string });
type Located = { clip: RecordingClip; track: TimelineTrack };
/** One file of the selection, with all the clips that play it. */
export type Recording = { mediaId: string; name: string; clips: Located[] };
type Placed = Recording & {
	/** Where the start of the file would be on the timeline (ticks). */
	origin: number;
};

export type LineUpChoice = {
	/** Stays where it is; the others are measured from it. Null: fewer than two recordings can be compared. */
	anchor: Placed | null;
	others: Placed[];
	/** Recordings that stay without being compared, and why. */
	left: (Recording & { why: StaysBecause })[];
};

const tracksOf = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];
const endOf = (element: TimelineElement) => element.startTime + element.duration;

/** A clip of a file with its own timing: a video, or a sound from Media. */
export const isRecordingClip = (element: TimelineElement): element is RecordingClip =>
	!isTransitionPart(element) && (element.type === "video" || (element.type === "audio" && element.sourceType === "upload"));

/** The files the selected clips play, with the separated sound of a selected video and the video of a selected sound. */
export function recordingsIn(tracks: SceneTracks, refs: readonly ElementRef[]): Recording[] {
	const all = tracksOf(tracks).flatMap((track) => track.elements.flatMap((clip) => (isRecordingClip(clip) ? [{ clip, track }] : [])));
	const selected = new Set(refs.map(({ elementId }) => elementId));
	const belongs = ({ clip }: Located) => selected.has(clip.id) || all.some(({ clip: other }) => selected.has(other.id) &&
		((other.type === "video" && isSeparatedAudioOf({ audio: clip, video: other })) || (clip.type === "video" && isSeparatedAudioOf({ audio: other, video: clip }))));
	const recordings = new Map<string, Recording>();
	for (const located of all.filter(belongs)) {
		const { mediaId, name } = located.clip;
		const known = recordings.get(mediaId);
		if (known) known.clips.push(located);
		else recordings.set(mediaId, { mediaId, name, clips: [located] });
	}
	return [...recordings.values()];
}

/**
 * Which recording stays: the one Main starts with (the first clip on Main is always at 0), else a locked one,
 * else one on Main, else the longest.
 */
export function chooseLineUp({ tracks, refs, fps, hasSound }: {
	tracks: SceneTracks; refs: readonly ElementRef[]; fps: FrameRate; hasSound: (mediaId: string) => boolean;
}): LineUpChoice {
	const first = tracks.main.elements.reduce<TimelineElement | null>((earliest, element) => (!earliest || element.startTime < earliest.startTime ? element : earliest), null);
	const frame = frameTicksOf(fps);
	const usable: (Placed & { holds: number })[] = [];
	const left: LineUpChoice["left"] = [];
	for (const recording of recordingsIn(tracks, refs)) {
		const { clips } = recording;
		const origins = clips.map(({ clip }) => clip.startTime - clip.trimStart);
		const why: StaysBecause | null = !hasSound(recording.mediaId) ? "no-sound" : clips.some(({ clip }) => isRetimed(clip.retime)) ? "speed"
			: Math.max(...origins) - Math.min(...origins) > frame / 2 ? "cut" : null;
		if (why) {
			left.push({ ...recording, why });
			continue;
		}
		usable.push({
			...recording, origin: origins[0],
			holds: clips.some(({ clip }) => clip.id === first?.id) ? 3 : clips.some(({ clip, track }) => isLockedElement(track, clip)) ? 2
				: clips.some(({ track }) => track.id === tracks.main.id) ? 1 : 0,
		});
	}
	const length = ({ clips }: Recording) => Math.max(...clips.map(({ clip }) => endOf(clip))) - Math.min(...clips.map(({ clip }) => clip.startTime));
	const anchor = usable.reduce<(typeof usable)[number] | null>((best, one) =>
		(!best || one.holds > best.holds || (one.holds === best.holds && length(one) > length(best)) ? one : best), null);
	if (!anchor || usable.length < 2) return { anchor: null, others: [], left };
	const others: Placed[] = [];
	for (const recording of usable) {
		if (recording === anchor) continue;
		if (recording.clips.some(({ clip, track }) => isLockedElement(track, clip))) left.push({ ...recording, why: "locked" });
		else others.push(recording);
	}
	return { anchor, others, left };
}

/** Where a recording starts next to the one that stays (seconds), as the server found it; null: not clearly. */
export type FoundPlace = { at: number; drift?: number; agreement?: number } | null;

export type LineUpRow = {
	mediaId: string;
	name: string;
	clips: ElementRef[];
	/** How far it moved, in seconds: 0 when it was in place already or stays. */
	by: number;
	why?: StaysBecause;
	/** It started before the timeline does: its start was trimmed. */
	trimmed?: boolean;
	drift?: number;
	agreement?: number;
};

export type LinedUp = { tracks: SceneTracks; anchor: LineUpRow; rows: LineUpRow[]; moved: number };

/**
 * Moves the recordings to where they were found. Clips keep to whole frames. One that started before 0 is
 * trimmed there, and one that no longer has room on its track goes to a new one beside it. Captions and
 * transitions follow their clips.
 */
export function placeLinedUp({ tracks, choice, places, fps, newId }: {
	tracks: SceneTracks; choice: LineUpChoice & { anchor: Placed }; places: ReadonlyMap<string, FoundPlace>; fps: FrameRate; newId: () => string;
}): LinedUp {
	const { anchor } = choice;
	const frame = frameTicksOf(fps);
	const rowOf = ({ mediaId, name, clips }: Recording, rest: Partial<LineUpRow> = {}): LineUpRow => ({
		mediaId, name, clips: clips.map(({ clip, track }) => ({ trackId: track.id, elementId: clip.id })), by: 0, ...rest,
	});
	const rows = choice.left.map(({ why, ...recording }) => rowOf(recording, { why }));
	const moves: { row: LineUpRow; clips: Located[] }[] = [];
	for (const recording of choice.others) {
		const place = places.get(recording.mediaId);
		if (!place) {
			rows.push(rowOf(recording, { why: "weak" }));
			continue;
		}
		const told = { ...(place.drift !== undefined && { drift: place.drift }), ...(place.agreement !== undefined && { agreement: place.agreement }) };
		const by = Math.round(Math.round((anchor.origin + place.at * TICKS_PER_SECOND - recording.origin) / frame) * frame);
		const clips = by === 0 ? [] : recording.clips.flatMap(({ clip, track }): Located[] => {
			const startTime = clip.startTime + by;
			if (startTime >= 0) return [{ clip: { ...clip, startTime: mediaTime({ ticks: startTime }) }, track }];
			// The part before 0 goes, as if its start were trimmed.
			const kept = splitElementAt({ element: clip, splitTime: mediaTime({ ticks: clip.startTime - startTime }), rightId: clip.id });
			return kept ? [{ clip: { ...kept.right, name: clip.name, startTime: ZERO_MEDIA_TIME } as RecordingClip, track }] : [];
		});
		if (by !== 0 && clips.length < recording.clips.length) {
			rows.push(rowOf(recording, { why: "outside", ...told }));
			continue;
		}
		const row = rowOf(recording, { by: by / TICKS_PER_SECOND, ...(recording.clips.some(({ clip }) => clip.startTime + by < 0) && { trimmed: true }), ...told });
		rows.push(row);
		if (by !== 0) moves.push({ row, clips });
	}
	if (moves.length === 0) return { tracks, anchor: rowOf(anchor), rows, moved: 0 };

	const moving = new Set(moves.flatMap(({ clips }) => clips.map(({ clip }) => clip.id)));
	const strip = <TTrack extends TimelineTrack>(track: TTrack): TTrack => (track.elements.some(({ id }) => moving.has(id))
		? { ...track, elements: track.elements.filter(({ id }) => !moving.has(id)) } as TTrack : track);
	let { overlay, main, audio } = { overlay: tracks.overlay.map(strip), main: strip(tracks.main), audio: tracks.audio.map(strip) };
	const put = <TTrack extends TimelineTrack>(track: TTrack, clips: readonly TimelineElement[]): TTrack =>
		({ ...track, elements: [...track.elements, ...clips].sort((a, b) => a.startTime - b.startTime) }) as TTrack;
	// New tracks for clips from Main go right above it, the first one lowest.
	let aboveMain = 0;
	for (const { row, clips } of moves) {
		for (const from of new Set(clips.map(({ track }) => track.id))) {
			const own = clips.filter(({ track }) => track.id === from).map(({ clip }) => clip);
			const track = [...overlay, main, ...audio].find(({ id }) => id === from)!;
			const fits = canPlaceTimeSpansOnTrack({ track, timeSpans: own.map(({ startTime, duration }) => ({ startTime, duration })) });
			// The first clip on Main is always put at 0: one that starts later cannot be it.
			const held = from === main.id && !main.elements.some((element) => element.startTime === 0);
			let target = from;
			if (!fits || held) {
				target = newId();
				const type: TrackType = track.type;
				const fresh = put(buildEmptyTrack({ id: target, type }), own);
				if (from === main.id) overlay = overlay.toSpliced(overlay.length - aboveMain++, 0, fresh as (typeof overlay)[number]);
				else if (type === "audio") audio = audio.flatMap((each) => (each.id === from ? [each, fresh as typeof each] : [each]));
				else overlay = overlay.flatMap((each) => (each.id === from ? [fresh as typeof each, each] : [each]));
			} else if (from === main.id) main = put(main, own);
			else {
				overlay = overlay.map((each) => (each.id === from ? put(each, own) : each));
				audio = audio.map((each) => (each.id === from ? put(each, own) : each));
			}
			row.clips = row.clips.map((ref) => (own.some(({ id }) => id === ref.elementId) ? { ...ref, trackId: target } : ref));
		}
	}
	return { tracks: followClipLinks({ before: tracks, after: { ...tracks, overlay, main, audio } }), anchor: rowOf(anchor), rows, moved: moves.length };
}
