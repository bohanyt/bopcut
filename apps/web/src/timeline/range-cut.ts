// Cutting a time range out of a timeline: every track loses what plays in it and everything after it
// moves up to close the gap (pure).
import type { Bookmark, SceneTracks, TimelineElement } from "@/timeline";
import { isContinuationType } from "./transition-types";
import { clipSourceEnd } from "@/retime/curve";
import type { MediaTime } from "@/wasm";
import { isLinkedCaption, shareOutCutCaptions } from "@/timeline/caption-link";
import { splitElementAt } from "@/timeline/split";
import { isLockedElement } from "@/timeline/lock";
import { continuedFrom, showsSameContent, transitionPartsOf, transitionPartType } from "@/timeline/transition-link";

export type RangeCut = {
	tracks: SceneTracks;
	/** Elements wholly inside the range, now gone. */
	removed: TimelineElement[];
	/** Elements partly inside the range, as they were (their kept parts are in `kept`). */
	trimmed: TimelineElement[];
	/** The parts of trimmed elements that stay (a clip across the whole range keeps two). */
	kept: TimelineElement[];
	/** The new parts' ids, each with the id of the clip it was split off. */
	splitFrom: Map<string, string>;
	/** Elements after the range, as they were (now earlier by its length). */
	shifted: TimelineElement[];
};

/**
 * Cuts [start, end) out of the tracks. A clip across a boundary is split there (the same split as the
 * editor's), a part inside the range is dropped, and everything after `end` moves `end - start`
 * earlier. A clip that starts inside the range and goes on keeps its id; a clip across the whole range
 * keeps its id on the part before and gives `newId()` to the part after, with an agentId of its own
 * (`<agentId>~after`, numbered when that one is taken here or in `takenAgentIds`). The parts keep the
 * clip's name: they show the same source. With `trackIds`, only those tracks are cut; the others stay as
 * they are. A caption cut with its voice keeps the words that stay, and what comes after the range belongs
 * to the voice's part there.
 */
export function cutRange({ tracks, start, end, newId, trackIds, takenAgentIds }: {
	tracks: SceneTracks; start: MediaTime; end: MediaTime; newId: () => string; trackIds?: ReadonlySet<string>;
	/** AgentIds in use elsewhere (inside compound clips), besides those on `tracks`. */
	takenAgentIds?: Iterable<string>;
}): RangeCut {
	const taken = agentIdsOf([tracks], new Set(takenAgentIds));
	const length = (end - start) as MediaTime;
	const removed: TimelineElement[] = [];
	const trimmed: TimelineElement[] = [];
	const kept: TimelineElement[] = [];
	const splitFrom = new Map<string, string>();
	const shifted: TimelineElement[] = [];
	const held = heldTransitionParts({ tracks, start, end, trackIds });
	const cutTrack = <T extends { id: string; elements: TimelineElement[] }>(track: T): T => {
		if (trackIds && !trackIds.has(track.id)) return track;
		const elements = track.elements.flatMap((element): TimelineElement[] => {
			if (held.has(element.id)) return [element];
			const elementEnd = element.startTime + element.duration;
			if (elementEnd <= start) return [element];
			if (element.startTime >= end) {
				shifted.push(element);
				return [{ ...element, startTime: (element.startTime - length) as MediaTime }];
			}
			if (element.startTime >= start && elementEnd <= end) {
				removed.push(element);
				return [];
			}
			trimmed.push(element);
			const parts: TimelineElement[] = [];
			let rest: TimelineElement = element;
			if (element.startTime < start) {
				const split = splitElementAt({ element, splitTime: start, rightId: newId() });
				if (split) {
					parts.push({ ...split.left, name: element.name });
					rest = split.right;
				}
			}
			if (rest.startTime + rest.duration > end) {
				const split = splitElementAt({ element: rest, splitTime: end, rightId: rest.id });
				if (split) {
					// The part after the range: the original's id when the clip started inside the range. When
					// the part before kept the original, this one gets its own agentId, so later ops can tell them apart.
					const tailId = rest === element ? element.id : rest.id;
					const tail = { ...split.right, id: tailId, startTime: start, name: element.name };
					if (tailId !== element.id) splitFrom.set(tailId, element.id);
					parts.push(rest !== element && element.agentId ? { ...tail, agentId: freeAgentId(`${element.agentId}~after`, taken) } : tail);
				}
			}
			kept.push(...parts);
			return parts;
		});
		return { ...track, elements };
	};
	let cut: SceneTracks = { ...tracks, overlay: tracks.overlay.map(cutTrack), main: cutTrack(tracks.main), audio: tracks.audio.map(cutTrack) };
	const captions = [...trimmed, ...shifted].filter(isLinkedCaption);
	if (captions.length > 0) {
		cut = shareOutCutCaptions({
			tracks: cut,
			voices: new Set([...trimmed, ...shifted].map(({ id }) => id)),
			after: new Map([...splitFrom].map(([piece, clip]) => [clip, piece])),
			cut: new Set(kept.map(({ id }) => id)),
			later: new Set([...shifted, ...kept.filter(({ startTime }) => startTime >= start)].map(({ id }) => id)),
		});
	}
	const now = captions.length > 0 ? new Map([cut.main, ...cut.overlay, ...cut.audio].flatMap(({ elements }) => elements.map((element: TimelineElement) => [element.id, element] as const))) : undefined;
	return {
		tracks: held.size ? continueHeldParts({ tracks: cut, original: tracks, held, start, removed }) : cut,
		removed,
		trimmed,
		kept: now ? kept.flatMap(({ id }) => now.get(id) ?? []) : kept,
		splitFrom,
		shifted,
	};
}

/** The agentIds of every clip on these tracks, added to `into`. */
export function agentIdsOf(scenes: Iterable<SceneTracks>, into = new Set<string>()): Set<string> {
	for (const tracks of scenes) {
		for (const track of [tracks.main, ...tracks.overlay, ...tracks.audio]) {
			for (const element of track.elements) if (element.agentId) into.add(element.agentId);
		}
	}
	return into;
}

/** The agentId a clip had before cuts split it: `talk` for `talk~after2`. */
export const uncutAgentId = (agentId: string): string => agentId.replace(/(?:~after\d*)+$/, "");

/** The clip and the other clips of its track that cuts split off it: none when it is such a piece itself. */
export function piecesOf<T extends TimelineElement>(track: { elements: readonly TimelineElement[] }, clip: T): T[] {
	const name = clip.agentId;
	if (!name || uncutAgentId(name) !== name) return [clip];
	const mediaId = "mediaId" in clip ? clip.mediaId : undefined;
	return [clip, ...track.elements.filter((element): element is T => element.type === clip.type && element.id !== clip.id && !!element.agentId && element.agentId !== name
		&& uncutAgentId(element.agentId) === name && ("mediaId" in element ? element.mediaId : undefined) === mediaId)];
}

/**
 * `wanted`, or the first of `wanted2`, `wanted3`, … not in `taken`; noted as taken, so the parts of one
 * clip cut several times can each be addressed (#1160).
 */
export function freeAgentId(wanted: string, taken: Set<string>): string {
	let id = wanted;
	for (let n = 2; taken.has(id); n++) id = `${wanted}${n}`;
	taken.add(id);
	return id;
}

/**
 * The transition parts into clips that start inside [start, end) and go on past it, with their clip's
 * track. Such a clip stays, moved to `start`, so its parts are not cut with the range: they follow it
 * there (followTransitionSources). A locked part is cut like any clip, so a cut that would change it
 * is refused.
 */
function heldTransitionParts({ tracks, start, end, trackIds }: {
	tracks: SceneTracks; start: MediaTime; end: MediaTime; trackIds?: ReadonlySet<string>;
}): Map<string, string> {
	const held = new Map<string, string>();
	for (const track of [tracks.main, ...tracks.overlay]) {
		if (trackIds && !trackIds.has(track.id)) continue;
		for (const clip of track.elements) {
			if (clip.startTime < start || clip.startTime >= end || clip.startTime + clip.duration <= end) continue;
			for (const { element: part, track: partTrack } of transitionPartsOf({ tracks, elementId: clip.id })) {
				if (isLockedElement(partTrack, part)) continue;
				if (part.startTime < end && part.startTime + part.duration > start) held.set(part.id, track.id);
			}
		}
	}
	return held;
}

/**
 * A held crossfade or slide continues the clip before the cut: it now carries on from where the clip
 * of its file that ends at `start` ends, at that clip's speed and from how it looks there, linked to it
 * (`original` are the tracks before the cut). When no clip of its file ends there (the range took it
 * away), or none of its footage is left after it, the part goes too.
 */
function continueHeldParts({ tracks, original, held, start, removed }: {
	tracks: SceneTracks; original: SceneTracks; held: Map<string, string>; start: MediaTime; removed: TimelineElement[];
}): SceneTracks {
	const lanes = [tracks.main, ...tracks.overlay];
	const follow = <T extends { elements: TimelineElement[] }>(track: T): T => {
		if (!track.elements.some(({ id }) => held.has(id))) return track;
		const elements = track.elements.flatMap((part): TimelineElement[] => {
			const type = held.has(part.id) ? transitionPartType(part) : undefined;
			if (!isContinuationType(type)) return [part];
			const lane = lanes.find(({ id }) => id === held.get(part.id));
			const before = lane?.elements
				.filter((element) => element.id !== part.id && Math.abs(element.startTime + element.duration - start) <= 1 && showsSameContent(element, part))
				.at(-1);
			const next = before && continuedFrom({ tracks: original, part, clip: before });
			if (!before || next === null) {
				removed.push(part);
				return [];
			}
			if (next) return [next];
			const from = Math.round(clipSourceEnd(before));
			const back = part.trimStart - from;
			if (back === 0 && part.transitionFrom === before.id) return [part];
			return [{ ...part, trimStart: from as MediaTime, trimEnd: Math.max(0, part.trimEnd + back) as MediaTime, transitionFrom: before.id }];
		});
		return { ...track, elements };
	};
	return { ...tracks, main: follow(tracks.main), overlay: tracks.overlay.map(follow) };
}

/**
 * Notes after the range move up with the timeline; notes inside it move to where it was cut, one frame
 * apart (two notes never share a time: the timeline tells notes apart by their time). A note's span
 * follows the timeline too: its end moves like a time does.
 */
export function cutRangeBookmarks(bookmarks: Bookmark[], start: MediaTime, end: MediaTime, frame: MediaTime): Bookmark[] {
	const length = end - start;
	const map = (time: number) => (time < start ? time : time >= end ? time - length : start);
	const taken = new Set<number>();
	for (const bookmark of bookmarks) if (bookmark.time < start || bookmark.time >= end) taken.add(map(bookmark.time));
	return bookmarks.map((bookmark) => {
		let time = map(bookmark.time);
		if (bookmark.time >= start && bookmark.time < end) {
			while (taken.has(time)) time += frame;
			taken.add(time);
		}
		const span = bookmark.duration ? Math.max(0, map(bookmark.time + bookmark.duration) - time) : 0;
		const { duration: _duration, ...rest } = bookmark;
		return { ...rest, time: time as MediaTime, ...(span > 0 ? { duration: span as MediaTime } : {}) } as Bookmark;
	});
}
