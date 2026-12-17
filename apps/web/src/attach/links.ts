// What becomes of an attached clip when the clips around it are edited (pure). A clip that was followed and is
// split goes on being followed in its pieces; once nothing of it is left, the clips that followed it keep
// going where it took them, with keyframes of their own.
import { clipSourceEnd, clipSpeed } from "@/retime";
import type { SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";
import { continues } from "@/timeline/transition-link";
import { type Attachment, elementsById, followOf, holdersAbove, poseAt } from "./follow";
import { canHold } from "./pose";
import type { MediaTime } from "@/wasm";
import { settled } from "./settle";

const tracksOf = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];
const clipsOf = (tracks: SceneTracks): TimelineElement[] => tracksOf(tracks).flatMap((track): TimelineElement[] => track.elements);

/** The tracks with each clip as `change` gives it back; the same object where that changes none. */
export function withClips(tracks: SceneTracks, change: (element: TimelineElement) => TimelineElement): SceneTracks {
	let changed = false;
	const through = <T extends TimelineTrack>(track: T): T => {
		const elements = (track.elements as TimelineElement[]).map(change);
		if (elements.every((element, i) => element === track.elements[i])) return track;
		changed = true;
		return { ...track, elements } as T;
	};
	const next = { overlay: tracks.overlay.map(through), main: through(tracks.main), audio: tracks.audio.map(through) };
	return changed ? next : tracks;
}

/** The part of its file (or of its own length) a clip plays, in ticks. */
const sourceSpan = (clip: TimelineElement) => ({ from: clip.trimStart as number, to: clipSourceEnd(clip) });

/** Whether `piece`, new after an edit, can be a part the edit split off `clip`, of which `current` is left. */
function isPiece(piece: TimelineElement, clip: TimelineElement, current: TimelineElement | undefined): boolean {
	if (!continues({ source: clip, piece })) return false;
	// Beside what the clip still plays, or it is a copy. Splits round to a tick.
	const { from, to } = sourceSpan(piece);
	const kept = current && sourceSpan(current);
	return to <= sourceSpan(clip).to + 2 && (!kept || to <= kept.from + 2 || from >= kept.to - 2);
}

/** Where on the timeline the clip was that a piece of it starts with. */
const startIn = (clip: TimelineElement, piece: TimelineElement): number =>
	clip.startTime + (piece.trimStart > clip.trimStart ? clipSpeed(clip).clipAt(piece.trimStart - clip.trimStart) : 0);

/**
 * The clip each piece is of, by the piece's id. Two shapes or texts cut in one edit can each be what either piece
 * comes from: it is the one on the same track, then of the same name and settings, then the nearest.
 */
function originsOf(before: SceneTracks, after: SceneTracks): Map<string, TimelineElement> {
	const was = elementsById(before), now = elementsById(after);
	const placedBefore = tracksOf(before).flatMap((track) => (track.elements as TimelineElement[]).map((clip) => ({ clip, trackId: track.id })));
	const origins = new Map<string, TimelineElement>();
	for (const track of tracksOf(after)) for (const piece of track.elements as TimelineElement[]) {
		if (was.has(piece.id)) continue;
		const settings = JSON.stringify(piece.params);
		const likely = placedBefore.filter(({ clip }) => isPiece(piece, clip, now.get(clip.id))).map(({ clip, trackId }) => ({
			clip, unlike: (trackId === track.id ? 0 : 4) + (clip.name === piece.name ? 0 : 2) + (JSON.stringify(clip.params) === settings ? 0 : 1), away: Math.abs(startIn(clip, piece) - piece.startTime),
		})).sort((one, other) => one.unlike - other.unlike || one.away - other.away);
		if (likely[0]) origins.set(piece.id, likely[0].clip);
	}
	return origins;
}

/** What `clip` is after an edit: itself, the pieces the edit split off it, or what a draft put in its place. */
function successors(clip: TimelineElement, now: ReadonlyMap<string, TimelineElement>, added: readonly TimelineElement[], origins: ReadonlyMap<string, TimelineElement>): string[] {
	const found = [...(now.has(clip.id) ? [clip.id] : []), ...added.filter(({ id }) => origins.get(id) === clip).map(({ id }) => id)];
	if (found.length > 0 || clip.agentId === undefined) return found;
	return added.filter(({ agentId }) => agentId === clip.agentId).map(({ id }) => id);
}

/** What each clip of `before` goes on as in `after`, two states of one scene: the ids of what is left of it, none where it is gone. */
export function wentOnAs({ before, after }: { before: SceneTracks; after: SceneTracks }): (id: string) => string[] {
	const was = elementsById(before), now = elementsById(after);
	const added = clipsOf(after).filter(({ id }) => !was.has(id));
	const origins = originsOf(before, after);
	return (id) => {
		const clip = was.get(id);
		return clip ? successors(clip, now, added, origins) : now.has(id) ? [id] : [];
	};
}

/** The attached clips after an edit: `before` and `after` are one scene's tracks before and after it. */
export function followAttached({ before, after, space = false }: { before: SceneTracks; after: SceneTracks; space?: boolean }): SceneTracks {
	if (before === after || !clipsOf(after).some(({ attachedTo }) => attachedTo)) return after;
	const was = elementsById(before), now = elementsById(after);
	const added = clipsOf(after).filter(({ id }) => !was.has(id));
	const origins = originsOf(before, after);
	return withClips(after, (element) => {
		if (!element.attachedTo) return element;
		const { to } = element.attachedTo;
		const next = [...new Set(to.flatMap((id) => { const clip = was.get(id); return clip ? successors(clip, now, added, origins) : now.has(id) ? [id] : []; }))].filter((id) => id !== element.id);
		if (next.length === to.length && next.every((id, i) => id === to[i])) return element;
		if (next.length > 0) return { ...element, attachedTo: { ...element.attachedTo, to: next } };
		// As it was carried before the edit, at each moment of the clip wherever the edit put that.
		const origin = was.get(element.id) ?? origins.get(element.id);
		const start = origin ? startIn(origin, element) : element.startTime;
		const free = settled({ ...element, startTime: Math.round(start) } as TimelineElement, { follow: followOf(element, was), space });
		return { ...free, startTime: element.startTime };
	});
}

/** The tracks with the clips let go that follow one which `staysWith` says will not be with them any more. */
export function letGo({ tracks, space = false, staysWith = () => false }: { tracks: SceneTracks; space?: boolean; staysWith?: (element: TimelineElement, holder: string) => boolean }): SceneTracks {
	return withClips(tracks, (element) => (element.attachedTo && !element.attachedTo.to.every((id) => staysWith(element, id))
		? settled(element, { follow: followOf(element, () => elementsById(tracks)), space }) : element));
}

/** Whether something can be attached to this clip, and this clip to something: it has a place in the picture. */
export const hasPlace = ({ type }: TimelineElement): boolean => type !== "audio" && type !== "effect";

/** The moment attaching counts from in the editor: the playhead while one of the clips shows there, else the start of the first one. */
export function attachMoment({ tracks, ids, playhead }: { tracks: SceneTracks; ids: readonly string[]; playhead: MediaTime }): MediaTime {
	const clips = ids.flatMap((id) => elementsById(tracks).get(id) ?? []);
	if (clips.length === 0 || clips.some(({ startTime, duration }) => playhead >= startTime && playhead < startTime + duration)) return playhead;
	return clips.reduce((first, clip) => (clip.startTime < first.startTime ? clip : first)).startTime;
}

/** Why clips cannot be attached: one would follow itself, or the other clip is shrunk to nothing at that moment. */
export type AttachFailure = "loop" | "tooSmall" | "noPlace";

/** Whether the clip `id` can be attached to `to`, and if not why, at a moment of the timeline. */
export function attachFailure({ tracks, id, to, time, space = false }: { tracks: SceneTracks; id: string; to: string; time: number; space?: boolean }): AttachFailure | null {
	const clips = elementsById(tracks);
	const clip = clips.get(id), holder = clips.get(to);
	if (!clip || !holder || !hasPlace(clip) || !hasPlace(holder)) return "noPlace";
	if (id === to || holdersAbove(to, clips).has(id)) return "loop";
	return canHold(poseAt(holder, tracks, time, space)) ? null : "tooSmall";
}

/** The clips with no link any more, each where it is seen at `time`; with a link to `to` from there on, if given. */
export function reattached({ tracks, ids, to, time, space = false }: { tracks: SceneTracks; ids: readonly string[]; to?: string; time: number; space?: boolean }): SceneTracks {
	const clips = elementsById(tracks);
	const holder = to === undefined ? undefined : clips.get(to);
	const pose = holder && poseAt(holder, tracks, time, space);
	// On a flat canvas a depth or a tilt left from a 3D scene counts for nothing, also once it is in one again.
	const attachedTo: Attachment | undefined = holder && pose && { to: [holder.id], rest: space ? pose : { ...pose, z: 0, rotateX: 0, rotateY: 0 } };
	const chosen = new Set(ids);
	return withClips(tracks, (element) => {
		// The end of a crossfade or slide shows the clip it goes on from: it stays with that.
		if (!chosen.has(element.id) && !(element.transitionFrom && chosen.has(element.transitionFrom))) return element;
		if (!element.attachedTo && !attachedTo) return element;
		const free = settled(element, { follow: followOf(element, clips), space, heldAt: time });
		return attachedTo ? { ...free, attachedTo } : free;
	});
}
