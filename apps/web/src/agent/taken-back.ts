// Taking back an edit an agent staged for review, when the person rejects it: only what that edit did, on the
// timeline as it is now, so what the same draft did elsewhere and what came after it stays. Where that is not
// certain nothing is taken back, and the note waits for the agent to undo the edit (pure).
import { applyOps, diffScenes, invertOps, sameValue, type TimelineOp } from "@/sync/ops";
import { type ReviewHold, reviewHolds } from "@/timeline/bookmarks/review";
import { lockedElementIds } from "@/timeline/lock";
import { scenesUpToDate } from "@/timeline/property-follow";
import type { Bookmark, TimelineElement, TimelineTrack, TScene } from "@/timeline/types";
import { cutScene, type DraftCut, type Splice } from "./draft-cuts";

/**
 * Why an edit is not taken back: it is not known here what it was (`unknown`), what it made was changed since
 * (`changed`), other edits of the same draft hang on it (`linked`), or it would change locked clips (`locked`).
 */
export type Waits = "unknown" | "changed" | "linked" | "locked";
export type TakenBack = { scenes: TScene[] } | { waits: Waits };

/**
 * A draft as it was applied: the scenes before and after, its cuts in the scene it was for, whether clips moved up
 * behind what it made shorter (`ripple`), and whether it did one thing beside its note.
 */
export type DraftRecord = { before: TScene[]; after: TScene[]; rootSceneId: string; cuts: readonly DraftCut[]; ripple: boolean; isOnlyEdit: boolean };

type Clip = { sceneId: string; trackId: string; element: TimelineElement };
type Clips = ReadonlyMap<string, Clip>;
type ClipOp = Extract<TimelineOp, { op: "element.add" | "element.remove" | "element.set" | "element.move" }>;

const tracksOf = ({ tracks }: TScene): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];
const clipsOf = (scenes: readonly TScene[]): Map<string, Clip> => new Map(scenes.flatMap((scene) => tracksOf(scene).flatMap((track) =>
	(track.elements as TimelineElement[]).map((element): [string, Clip] => [element.id, { sceneId: scene.id, trackId: track.id, element }]))));
const overlaps = (one: TimelineElement, other: TimelineElement): boolean => one.startTime < other.startTime + other.duration && other.startTime < one.startTime + one.duration;

const isClipOp = (op: TimelineOp): op is ClipOp => op.op === "element.add" || op.op === "element.remove" || op.op === "element.set" || op.op === "element.move";
const idOf = (op: ClipOp): string => (op.op === "element.add" ? op.element.id : op.elementId);
const TIMES: ReadonlySet<string> = new Set(["startTime", "duration", "trimStart", "trimEnd"]);
/** Changes which clips there are or where they are, not how they look. */
const isTiming = (op: ClipOp): boolean => op.op !== "element.set" || TIMES.has(op.field);
const isStart = (op: TimelineOp): op is Extract<TimelineOp, { op: "element.set" }> => op.op === "element.set" && op.field === "startTime";
const distanceOf = (op: Extract<TimelineOp, { op: "element.set" }>): number => Number(op.to) - Number(op.from);

/** A whole track that came or went as its clips, one by one. */
const clipByClip = (ops: readonly TimelineOp[]): TimelineOp[] => ops.flatMap((op): TimelineOp[] => {
	if (op.op !== "track.add" && op.op !== "track.remove") return [op];
	const { sceneId, track } = op, elements = track.elements as TimelineElement[];
	const alone = { ...op, track: { ...track, elements: [] } as TimelineTrack };
	return op.op === "track.add"
		? [alone, ...elements.map((element): TimelineOp => ({ op: "element.add", sceneId, trackId: track.id, element }))]
		: [...elements.map((element): TimelineOp => ({ op: "element.remove", sceneId, trackId: track.id, elementId: element.id, element, index: 0 })), alone];
});
/** Notes go their own way, and when a scene was changed is no edit. */
const isEdit = (op: TimelineOp): boolean => op.op !== "scene.set" || (op.field !== "bookmarks" && op.field !== "updatedAt");

/** How an edit goes back: the ops, for the timeline as the draft left it, where that opens, and the notes before and after. */
type Back = { ops: TimelineOp[]; opens: readonly Splice[]; /** The clips of which `ops` says where they go when that opens. */ placed: ReadonlySet<string>; notes: [from: readonly Bookmark[], to: readonly Bookmark[]] };

/**
 * What the edit did when the draft did more than cut: what it did to the clips its note holds, and to others because
 * of that. Nothing when it cannot be told from the draft's other edits. `ops`: all the draft did but its cuts.
 * `cutFrom`: the clip a piece was cut from.
 */
function opsOfEdit({ ops, hold, others, was, made, cutFrom, ripple }: { ops: readonly TimelineOp[]; hold: ReviewHold; others: ReadonlySet<string>; was: Clips; made: Clips; cutFrom: (id: string) => string; ripple: boolean }): TimelineOp[] | undefined {
	// A compound clip came or went with its content, or tracks changed as a whole.
	if (ops.some(({ op }) => op === "scene.add" || op === "scene.remove" || op === "scene.set")) return undefined;
	const held = new Set(hold.elementIds), clipOps = ops.filter(isClipOp);
	const own = new Set(clipOps.filter((op) => held.has(idOf(op))));
	if ([...own].some((op) => others.has(idOf(op)))) return undefined;
	// A clip it put in and then cut, with its other pieces (timeline/range-cut.ts names them).
	const isPiece = (op: ClipOp) => op.op === "element.add" && clipOps.some((each) => each.op === "element.add" && held.has(each.element.id) && !!each.element.agentId && each.trackId === op.trackId && op.element.agentId?.startsWith(`${each.element.agentId}~after`));
	for (const op of clipOps) if (!others.has(idOf(op)) && isPiece(op)) own.add(op);
	const around = clipOps.filter((op) => !own.has(op) && isTiming(op));
	if (around.length > 0 && [...own].some(isTiming)) {
		const added = [...own].flatMap((op) => (op.op === "element.add" ? [op] : []));
		if (added.length === own.size) {
			// New clips: with those they replace, unless another edit made room for them.
			const replaced = around.filter((op) => op.op === "element.remove" && op.element.agentId !== undefined && added.some(({ element }) => element.agentId === op.element.agentId));
			const isRoom = (op: ClipOp) => {
				const old = was.get(idOf(op));
				return (isStart(op) && distanceOf(op) > 0) || (!!old && added.some(({ trackId, element }) => trackId === old.trackId && overlaps(element, old.element)));
			};
			if (around.some((op) => !replaced.includes(op) && isRoom(op))) return undefined;
			for (const op of replaced) own.add(op);
		} else {
			// A clip made shorter, with what moved up behind it by as much.
			const [id, ...more] = new Set([...own].filter(isTiming).map(idOf));
			const lost = (was.get(id)?.element.duration ?? 0) - (made.get(id)?.element.duration ?? 0), from = made.get(id)?.element.startTime ?? 0;
			if (!ripple || more.length > 0 || lost <= 0 || !around.every((op) => isStart(op) && distanceOf(op) === -lost && Number(op.to) >= from)) return undefined;
			for (const op of around) own.add(op);
		}
	}
	// A clip it changed and then cut: its other pieces got the same change.
	const looks = [...own].flatMap((op) => (op.op === "element.set" && !isTiming(op) ? [{ ...op, clip: cutFrom(op.elementId) }] : []));
	for (const op of clipOps) {
		if (op.op === "element.set" && !own.has(op) && !others.has(op.elementId) && looks.some(({ field, from, to, clip }) => field === op.field && clip === cutFrom(op.elementId) && sameValue(from, op.from) && sameValue(to, op.to))) own.add(op);
	}
	const isWithTrack = (op: TimelineOp) => (op.op === "track.add" && [...own].some((each) => (each.op === "element.add" && each.trackId === op.track.id) || (each.op === "element.move" && each.toTrackId === op.track.id)))
		|| (op.op === "track.remove" && [...own].some((each) => (each.op === "element.remove" && each.trackId === op.trackId) || (each.op === "element.move" && each.fromTrackId === op.trackId)));
	return ops.filter((op) => (isClipOp(op) ? own.has(op) : isWithTrack(op)));
}

/** How to take back the edit that a note of the draft holds. */
function backOf({ before, after, rootSceneId, cuts, ripple, isOnlyEdit }: DraftRecord, holds: readonly ReviewHold[], hold: ReviewHold, frame: number): Back | Waits {
	const [old, made] = [before, after].map((scenes) => scenes.find(({ id }) => id === rootSceneId));
	const cut = old && made && cuts.length > 0 ? cutScene({ before: old, after: made, cuts, frame }) : undefined;
	const open = (opens: readonly Splice[]): Back | Waits => {
		const opened = cut?.opened(opens);
		if (!cut || !opened) return "linked";
		// A clip that the draft also took away or put elsewhere goes by where it is; one it changed as well is not told apart.
		const then = clipsOf(after), placed = new Set([...clipsOf([cut.scene])].flatMap(([id, { element }]) => (element.startTime === then.get(id)?.element.startTime ? [id] : [])));
		const ops = clipByClip(opened.ops).filter((op) => !isStart(op) || placed.has(op.elementId));
		return applyOps(after, ops).conflicts.length === 0 ? { ops, opens, placed, notes: opened.notes } : "linked";
	};
	const inverse = (ops: readonly TimelineOp[]): Back => ({ ops: invertOps([...ops]), opens: [], placed: new Set(), notes: [[], []] });
	if (isOnlyEdit) {
		if (cut) return open(cut.splices);
		const ops = clipByClip(diffScenes(before, after)).filter(isEdit);
		const notesOf = (scenes: readonly TScene[]) => scenes.find(({ id }) => id === hold.sceneId)?.bookmarks ?? [];
		return ops.length > 0 ? { ...inverse(ops), notes: [notesOf(after), notesOf(before)] } : "unknown";
	}
	const base = cut ? before.map((scene) => (scene === old ? cut.scene : scene)) : before;
	const isNaming = (op: TimelineOp) => op.op === "element.set" && op.field === "agentId";
	const ops = clipByClip(diffScenes(base, after)).filter((op) => isEdit(op) && !isNaming(op));
	const held = new Set(hold.elementIds), isHeld = ops.some((op) => isClipOp(op) && held.has(idOf(op)));
	// Where it cut under the note: inside its span, or else at an end of it.
	const { time: from, duration = 0 } = hold.note, splices = hold.sceneId === rootSceneId ? (cut?.splices ?? []) : [];
	const inside = splices.filter(({ at }) => at > from && at < from + duration), touching = splices.filter(({ at }) => at >= from && at <= from + duration);
	if (!isHeld) {
		const opens = inside.length > 0 ? inside : touching;
		return opens.length === 0 ? "unknown" : inside.length === 0 && touching.length > 1 ? "linked" : open(opens);
	}
	if (inside.length > 0 || (touching.length > 0 && !hold.note.elementIds?.length)) return "linked";
	const own = opsOfEdit({ ops, hold, others: new Set(holds.flatMap((each) => (each === hold ? [] : each.elementIds))), was: clipsOf(base), made: clipsOf(after), cutFrom: cut?.cutFrom ?? ((id) => id), ripple });
	return own ? inverse(own) : "linked";
}

/** The scene with its clips changed; the same one when none is. */
const changeClips = (scene: TScene, change: (element: TimelineElement) => TimelineElement): TScene => {
	const changed = <T extends TimelineTrack>(track: T): T => {
		const elements = (track.elements as TimelineElement[]).map(change);
		return elements.some((element, index) => element !== track.elements[index]) ? { ...track, elements } : track;
	};
	const { overlay, main, audio } = scene.tracks;
	const next = { ...scene, tracks: { overlay: overlay.map(changed), main: changed(main), audio: audio.map(changed) } };
	return tracksOf(next).every((track, index) => track === tracksOf(scene)[index]) ? scene : next;
};

/** Whether a track of `scenes` has clips over each other that were not so in `is`. */
const hasNewOverlap = (scenes: readonly TScene[], is: Clips): boolean => scenes.some((scene) => tracksOf(scene).some(({ elements }) => {
	const clips = (elements as TimelineElement[]).toSorted((one, other) => one.startTime - other.startTime);
	return clips.some((clip, index) => {
		const next = clips[index + 1];
		if (!next || !overlaps(clip, next)) return false;
		const [one, other] = [is.get(clip.id), is.get(next.id)];
		return !one || !other || one.trackId !== other.trackId || !overlaps(one.element, other.element);
	});
}));

/**
 * The scenes of `now` without the edit that the note `noteId` in the scene `sceneId` is about, made by `draft`. Where
 * the edit cut, the timeline opens again, also for the clips and notes that came behind it since. `frame`: the length
 * of one (ticks).
 */
export function takenBack({ draft, now, noteId, sceneId, frame }: { draft: DraftRecord; now: TScene[]; noteId: string; sceneId: string; frame: number }): TakenBack {
	// A copy of the scene has the same notes, about clips the draft did not touch.
	const holds = reviewHolds(draft.after), hold = holds.find((each) => each.noteId === noteId && each.sceneId === sceneId);
	const scene = now.find(({ id }) => id === sceneId), note = scene?.bookmarks.find(({ id }) => id === noteId);
	if (!hold || !scene || !note) return { waits: "unknown" };
	const back = backOf(draft, holds, hold, frame);
	if (typeof back === "string") return { waits: back };
	const { opens } = back;
	const [made, is] = [clipsOf(draft.after), clipsOf(now)];

	// Earlier edits can have moved the edit itself, with its note: the clips it changed have to be where that puts them.
	const along = note.time - hold.note.time;
	const isWhereItWas = (id: string): boolean => {
		const [then, clip] = [made.get(id), is.get(id)];
		return !!then && !!clip && clip.element.startTime === then.element.startTime + (clip.sceneId === sceneId ? along : 0);
	};
	const clipOps = back.ops.filter(isClipOp);
	// A note can also have been dragged by itself, or left where it was: some clip behind it went as far.
	const stayed = [...made].flatMap(([id, { sceneId: at, element }]) => { const clip = is.get(id); return at === sceneId && clip?.sceneId === sceneId ? [[element.startTime, clip.element.startTime]] : []; });
	const behind = stayed.filter(([then]) => then >= hold.note.time), isMoved = stayed.length > 0 ? !(behind.length > 0 ? behind : stayed).some(([then, time]) => time === then + along) : along !== 0;
	if (isMoved && (opens.length > 0 || clipOps.some(isTiming))) return { waits: "changed" };
	// Someone split a clip it changed: taking the change back from one half would be half of it.
	const isHalf = ({ element }: Clip) => !made.has(element.id) && clipOps.some((op) => {
		const [then, clip] = isStart(op) ? [] : [made.get(idOf(op))?.element, is.get(idOf(op))?.element];
		return !!then && !!clip && clip.duration < then.duration && element.type === then.type && element.name === then.name && element.agentId === then.agentId;
	});
	if ([...is.values()].some(isHalf)) return { waits: "changed" };
	if (clipOps.some((op) => op.op !== "element.add" && isTiming(op) && (opens.length === 0 || !isStart(op)) && !isWhereItWas(idOf(op)))) return { waits: "changed" };
	const leaving = new Set(clipOps.flatMap((op) => (op.op === "element.remove" || op.op === "element.move" ? [op.elementId] : [])));
	const ops = back.ops.flatMap((op): TimelineOp[] => {
		if (isStart(op)) return [];
		// A track it added stays for the clips put there since.
		if (op.op === "track.remove") return now.flatMap(tracksOf).find(({ id }) => id === op.trackId)?.elements.some(({ id }) => !leaving.has(id)) ? [] : [op];
		return op.op === "element.add" && op.sceneId === sceneId ? [{ ...op, element: { ...op.element, startTime: op.element.startTime + along } as TimelineElement }] : [op];
	});
	const { scenes: changed, conflicts } = applyOps(now, ops);
	const isChanged = ({ sceneId: id, scene: content }: Extract<TimelineOp, { op: "scene.remove" }>) => !sameValue(now.find((each) => each.id === id)?.tracks, content.tracks);
	if (conflicts.length > 0 || ops.some((op) => op.op === "scene.remove" && isChanged(op))) return { waits: "changed" };

	const distances = new Map(clipOps.flatMap((op) => (isStart(op) ? [[op.elementId, distanceOf(op)] as const] : [])));
	/** How far what is at this time goes back: by all that opens before it. */
	const opening = (time: number): number => opens.reduce((distance, { at, start, end }) => distance + (time >= at + along ? end - start : 0), 0);
	/** Without a cut: from when on clips moved up, so that it is not known whether what came there since does too. */
	const movedFrom = opens.length > 0 ? Infinity : Math.min(...[...distances.keys()].flatMap((id) => (hold.elementIds.includes(id) ? [] : [(made.get(id)?.element.startTime ?? 0) + along])));
	const isUnsure = [...is.values()].some(({ sceneId: at, element }) => at === sceneId && !made.has(element.id) && element.startTime >= movedFrom)
		|| scene.bookmarks.some(({ id, time }) => id !== noteId && !back.notes[0].some((each) => each.id === id) && time >= movedFrom);
	if (isUnsure) return { waits: "changed" };
	const moved = changed.map((each) => changeClips(each, (element) => {
		if (!is.has(element.id)) return element;
		const distance = (opens.length === 0 || back.placed.has(element.id)) && isWhereItWas(element.id) ? distances.get(element.id) ?? 0 : each.id === sceneId ? opening(element.startTime) : 0;
		return distance === 0 ? element : { ...element, startTime: element.startTime + distance } as TimelineElement;
	}));

	// No locked clip changes (one behind a cut moves with the timeline, as when it was cut), nothing ends up over another
	// clip or before the start, and every compound clip keeps its content.
	const result = clipsOf(moved), contents = new Set(moved.map(({ id }) => id));
	const isKept = (id: string) => {
		const [old, next] = [is.get(id)?.element, result.get(id)?.element];
		return old === next || (opens.length > 0 && sameValue({ ...old, startTime: 0 }, { ...next, startTime: 0 }));
	};
	if (now.some(({ tracks }) => [...lockedElementIds(tracks)].some((id) => !isKept(id)))) return { waits: "locked" };
	const isBroken = [...result.values()].some(({ element }) => element.startTime < 0 || (element.type === "compound" && !contents.has(element.sceneId)));
	if (isBroken || hasNewOverlap(moved, is)) return { waits: "changed" };

	const [notesFrom, notesTo] = back.notes.map((notes) => new Map(notes.map((each) => [each.id, each])));
	const bookmarks = scene.bookmarks.map((each): Bookmark => {
		if (each.id === noteId) return { ...each, review: "rejected", resolved: true };
		const [from, to] = [notesFrom.get(each.id), notesTo.get(each.id)];
		const distance = from && to ? to.time - from.time : opening(each.time);
		const { duration, ...rest } = each, span = from && to && sameValue(from.duration, duration) ? to.duration : duration;
		return distance === 0 && span === duration ? each : { ...rest, time: each.time + distance, ...(span !== undefined && { duration: span }) } as Bookmark;
	}).toSorted((one, other) => one.time - other.time);
	if (new Set(bookmarks.map(({ time }) => time)).size !== bookmarks.length) return { waits: "changed" };
	return { scenes: scenesUpToDate(moved.map((each) => (each.id === sceneId ? { ...each, bookmarks } : each))) };
}
