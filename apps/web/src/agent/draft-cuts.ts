// The cuts a draft made, as ranges of the timeline before it, so that one of them can be taken out again: the same
// cuts are made once more without it (pure).
import { diffScenes, type TimelineOp } from "@/sync/ops";
import { followClipLinks } from "@/timeline/caption-link";
import { followersUpToDate } from "@/timeline/property-follow";
import { cutRange, cutRangeBookmarks } from "@/timeline/range-cut";
import type { TimelineElement, TimelineTrack, TScene } from "@/timeline/types";
import { generateUUID } from "@/utils/id";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

export type Range = { start: number; end: number };
/** A cut as the draft made it (ticks of the timeline as it was then), and how many clips it took away and shortened. */
export type DraftCut = Range & { removed: number; trimmed: number };
/** The cuts among a draft's results. */
export const cutsIn = (results: readonly { op?: unknown; ok?: unknown; start?: number; end?: number; removed?: number; trimmed?: number }[]): DraftCut[] => results.flatMap(({ op, ok, start = 0, end = 0, removed = 0, trimmed = 0 }) =>
	(op === "cut" && ok ? [{ start: Math.round(start * TICKS_PER_SECOND), end: Math.round(end * TICKS_PER_SECOND), removed, trimmed }] : []));
/** Where the timeline after the draft was cut, and how much it lost there. */
export type Splice = Range & { at: number };

/** The same ranges in order, those that touch as one. */
const merged = (ranges: readonly Range[]): Range[] => ranges.toSorted((one, other) => one.start - other.start).reduce<Range[]>((found, range) => {
	const last = found.at(-1);
	return last && range.start <= last.end ? [...found.slice(0, -1), { start: last.start, end: Math.max(last.end, range.end) }] : [...found, range];
}, []);
/** How much of these ranges lies before a time. */
const lengthBefore = (time: number, ranges: readonly Range[]): number => merged(ranges).reduce((length, { start, end }) => length + Math.max(0, Math.min(time, end) - start), 0);
/** A time after these ranges were cut as it was before; where it was cut that is the end of the range, or its start for an `isEnd`. */
const timeBefore = (time: number, ranges: readonly Range[], isEnd = false): number =>
	merged(ranges).reduce((at, { start, end }) => ((isEnd ? at > start : at >= start) ? at + end - start : at), time);

const rangesOf = (cuts: readonly Range[]): Range[] => cuts.reduce<Range[]>((found, { start, end }) => [...found, { start: timeBefore(start, found), end: timeBefore(end, found, true) }], []);

/** Where the draft cut, each place once; several cuts can have met there. */
export const splicesOf = (cuts: readonly Range[]): Splice[] => {
	const ranges = rangesOf(cuts);
	return merged(ranges).map((range) => ({ ...range, at: range.start - lengthBefore(range.start, ranges) }));
};

type Cut = { scene: TScene; /** The clip each new piece came from. */ from: Map<string, string>; counts: { removed: number; trimmed: number }[]; ranges: Range[] };
/** The scene with these ranges of it cut, one after another. `frame`: how far apart notes end up where it is cut (ticks). */
function cutAll(scene: TScene, ranges: readonly Range[], frame: number): Cut {
	return ranges.reduce<Cut>(({ scene, from, counts, ranges: done }, range) => {
		const [start, end] = [range.start, range.end].map((time) => (time - lengthBefore(time, done)) as MediaTime);
		const out = cutRange({ tracks: scene.tracks, start, end, newId: generateUUID });
		for (const [piece, clip] of out.splitFrom) from.set(piece, from.get(clip) ?? clip);
		return {
			scene: { ...scene, tracks: followClipLinks({ before: scene.tracks, after: out.tracks, space: scene.space === "3d" }), bookmarks: cutRangeBookmarks(scene.bookmarks, start, end, frame as MediaTime) },
			from, counts: [...counts, { removed: out.removed.length, trimmed: out.trimmed.length }], ranges: [...done, range],
		};
	}, { scene, from: new Map(), counts: [], ranges: [] });
}

const tracksOf = ({ tracks }: TScene): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];
const placed = (scene: TScene) => tracksOf(scene).flatMap((track) => (track.elements as TimelineElement[]).map((element) => ({ trackId: track.id, element })));
const withIds = (scene: TScene, ids: ReadonlyMap<string, string>): TScene => {
	const named = <T extends TimelineTrack>(track: T): T => ({ ...track, elements: (track.elements as TimelineElement[]).map((element) => ({ ...element, id: ids.get(element.id) ?? element.id })) });
	const { overlay, main, audio } = scene.tracks;
	return { ...scene, tracks: followersUpToDate({ overlay: overlay.map(named), main: named(main), audio: audio.map(named) }) };
};
/** What a cut gives a piece beside its times: numbered in the order they were made. */
const isNaming = (op: TimelineOp): boolean => op.op === "element.set" && (op.field === "agentId" || op.field === "name");

export type CutScene = {
	/** The scene before the draft with nothing but its cuts. */
	scene: TScene;
	splices: Splice[];
	/** The clip a piece was cut from; any other clip is its own. */
	cutFrom: (id: string) => string;
	/** The ops that open these splices again, and the notes before and after that. Nothing when they also cut what the draft itself put there. */
	opened: (splices: readonly Splice[]) => { ops: TimelineOp[]; notes: [from: TScene["bookmarks"], to: TScene["bookmarks"]] } | undefined;
};

/** The cuts of a draft in its scene. `before` and `after`: that scene before and after the draft. */
export function cutScene({ before, after, cuts, frame }: { before: TScene; after: TScene; cuts: readonly DraftCut[]; frame: number }): CutScene {
	const ranges = rangesOf(cuts), all = cutAll(before, ranges, frame);
	/** A piece by the clip it came from and where that clip had it. */
	const keyOf = ({ from, ranges: done }: Cut, { trackId, element }: { trackId: string; element: TimelineElement }) => `${trackId} ${from.get(element.id)} ${timeBefore(element.startTime, done)}`;
	// A new piece has another id each time it is made: here it gets the one it has in the draft.
	const made = placed(after), ids = new Map<string, string>(), byKey = new Map<string, string>(), origins = new Map<string, string>();
	for (const piece of placed(all.scene)) {
		const origin = all.from.get(piece.element.id);
		if (origin === undefined) continue;
		const same = made.find(({ trackId, element }) => trackId === piece.trackId && element.startTime === piece.element.startTime && element.duration === piece.element.duration && element.type === piece.element.type && element.trimStart === piece.element.trimStart);
		if (same) ids.set(piece.element.id, same.element.id);
		origins.set(same?.element.id ?? piece.element.id, origin);
		byKey.set(keyOf(all, piece), same?.element.id ?? piece.element.id);
	}
	const scene = withIds(all.scene, ids);
	return {
		scene,
		splices: splicesOf(cuts),
		cutFrom: (id) => origins.get(id) ?? id,
		opened: (splices) => {
			const isOpened = (range: Range) => splices.some(({ start, end }) => range.start >= start && range.end <= end);
			if (ranges.some((range, index) => isOpened(range) && (cuts[index].removed !== all.counts[index].removed || cuts[index].trimmed !== all.counts[index].trimmed))) return undefined;
			const open = cutAll(before, ranges.filter((range) => !isOpened(range)), frame);
			const again = new Map(placed(open.scene).flatMap((piece) => { const id = open.from.has(piece.element.id) && byKey.get(keyOf(open, piece)); return id ? [[piece.element.id, id] as const] : []; }));
			const ops = diffScenes([scene], [withIds(open.scene, again)]).filter((op) => op.op !== "scene.set" && !isNaming(op));
			return { ops, notes: [all.scene.bookmarks, open.scene.bookmarks] };
		},
	};
}
