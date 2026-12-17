// Notes an agent staged for review ("Needs review"): an edit it was unsure of, or a spot it flagged,
// waiting for the person to Keep or Reject it. Until they do, what the note covers is theirs to decide:
// agent drafts and apply_ops may not change, move or remove those clips, nor change, resolve or delete
// the note. Replies stay open, and a cut earlier on the timeline may move a clip together with its note.
import { sameValue, type TimelineOp } from "@/sync/ops";
import type { Bookmark, TScene, TimelineElement } from "@/timeline/types";

export type ReviewState = "open" | "kept" | "rejected";
export const reviewStates: readonly ReviewState[] = ["open", "kept", "rejected"];

/** Staged for review and not yet answered: Keep resolves it; Reject takes the edit back, or leaves the note open for the agent to undo it. */
export const awaitingReview = (bookmark: Bookmark) => bookmark.review === "open" && !bookmark.resolved;

/**
 * Rejected and not yet undone (agent/reject-review.ts could not do it): the agent undoes the edit in its next draft and then resolves the note.
 * Resolving it by hand would hide the rejection from the agent and leave the edit in place.
 */
export const awaitingUndo = (bookmark: Bookmark) => bookmark.review === "rejected" && !bookmark.resolved;

/** Waits for the person's answer or the agent's undo: removing it by hand would lose that, so it stays. */
export const awaitingAnswer = (bookmark: Bookmark) => awaitingReview(bookmark) || awaitingUndo(bookmark);

/** The person's answers: what Keep stores, and what Reject does while the edit waits to be undone. */
export const keepReview = { review: "kept", resolved: true } as const satisfies Partial<Bookmark>;
export const rejectReview = { review: "rejected" } as const satisfies Partial<Bookmark>;

/** What Reopen (or Resolve) changes: a reopened rejected note is an ordinary note again, not a new rejection. */
export const resolvedToggle = (bookmark: Bookmark): Partial<Bookmark> =>
	bookmark.resolved && bookmark.review === "rejected" ? { resolved: false, review: undefined } : { resolved: !bookmark.resolved };

export type ReviewHold = { noteId: string; sceneId: string; note: Bookmark; elementIds: string[] };

const placed = (scene: TScene) => [...scene.tracks.overlay, scene.tracks.main, ...scene.tracks.audio]
	.flatMap((track) => (track.elements as TimelineElement[]).map((element) => ({ element, trackId: track.id })));

/**
 * What each open review holds: the clips it names (`elementIds`, in any scene), else the clips of its
 * scene across its span; a note without a span holds the clips at its frame, both sides of a splice.
 */
export function reviewHolds(scenes: readonly TScene[]): ReviewHold[] {
	const holds: ReviewHold[] = [];
	for (const scene of scenes) {
		for (const note of scene.bookmarks) {
			if (!awaitingReview(note) || !note.id) continue;
			const start = note.time, end = note.time + (note.duration ?? 0);
			const elementIds = note.elementIds?.length ? note.elementIds : placed(scene).filter(({ element }) => {
				const from = element.startTime, to = element.startTime + element.duration;
				return end > start ? from < end && to > start : from <= start && to >= start;
			}).map(({ element }) => element.id);
			holds.push({ noteId: note.id, sceneId: scene.id, note, elementIds });
		}
	}
	return holds;
}

/** The clips open reviews hold, and the compound clips with a held clip inside (at any depth). */
export type ReviewHeld = { clips: ReadonlySet<string>; compounds: ReadonlySet<string> };

// Keyed by the scenes array: every change of scenes or their notes makes a new one (scenes-manager).
const heldCache = new WeakMap<readonly TScene[], ReviewHeld>();

/**
 * What open reviews hold (reviewHolds), worked out once per change of the scenes and shared by all the
 * clips that ask. A compound clip is listed when a clip inside it is held, so the root timeline shows it.
 */
export function reviewHeldIds(scenes: readonly TScene[]): ReviewHeld {
	let held = heldCache.get(scenes);
	if (!held) {
		held = findHeld(scenes);
		heldCache.set(scenes, held);
	}
	return held;
}

function findHeld(scenes: readonly TScene[]): ReviewHeld {
	const clips = new Set(reviewHolds(scenes).flatMap(({ elementIds }) => elementIds));
	const compounds = new Set<string>();
	if (!clips.size) return { clips, compounds };
	const byId = new Map(scenes.map((scene) => [scene.id, scene]));
	const holding = new Map<string, boolean>();
	// Whether a scene has a held clip at any depth; a scene met again on the way holds nothing more.
	const sceneHolds = (sceneId: string): boolean => {
		const known = holding.get(sceneId);
		if (known !== undefined) return known;
		holding.set(sceneId, false);
		const scene = byId.get(sceneId);
		const result = !!scene && placed(scene).some(({ element }) => clips.has(element.id) || (element.type === "compound" && sceneHolds(element.sceneId)));
		holding.set(sceneId, result);
		return result;
	};
	for (const scene of scenes) {
		for (const { element } of placed(scene)) if (element.type === "compound" && sceneHolds(element.sceneId)) compounds.add(element.id);
	}
	return { clips, compounds };
}

/** The toolbar's note counts: reviews waiting for the person's answer, and the other open notes. */
export function reviewCounts(notes: readonly Bookmark[]): { review: number; others: number } {
	const review = notes.filter(awaitingReview).length;
	return { review, others: notes.length - review };
}

// The note itself, apart from where it is and the replies under it.
const sameNote = (a: Bookmark, b: Bookmark) => sameValue({ ...a, time: 0, replies: undefined }, { ...b, time: 0, replies: undefined });
const nameOf = (element: TimelineElement) => element.name || element.id;
const heldBy = (noteId: string) => `it is staged for the person's review (note ${noteId}) until they Keep or Reject it`;

/**
 * Why going from `before` to `after` changes what an open review of `before` holds, or null. A held clip
 * may move only together with its note (a cut earlier on the timeline moves both by the same time).
 */
export function reviewConflict(before: readonly TScene[], after: readonly TScene[]): string | null {
	const holds = reviewHolds(before);
	if (!holds.length) return null;
	const locate = (scenes: readonly TScene[]) => {
		const found = new Map<string, { sceneId: string; trackId: string; element: TimelineElement }>();
		for (const scene of scenes) for (const { element, trackId } of placed(scene)) found.set(element.id, { sceneId: scene.id, trackId, element });
		return found;
	};
	const was = locate(before), now = locate(after);
	for (const hold of holds) {
		const note = after.find((scene) => scene.id === hold.sceneId)?.bookmarks.find((bookmark) => bookmark.id === hold.noteId);
		if (!note || !sameNote(hold.note, note)) return `the note would change, but ${heldBy(hold.noteId)}; reply to it instead`;
		const shift = note.time - hold.note.time;
		for (const id of hold.elementIds) {
			const old = was.get(id);
			if (!old) continue;
			const current = now.get(id);
			if (!current) return `${nameOf(old.element)} would be removed, but ${heldBy(hold.noteId)}`;
			const moved = current.sceneId !== old.sceneId || current.trackId !== old.trackId ||
				current.element.startTime - old.element.startTime !== (old.sceneId === hold.sceneId ? shift : 0);
			if (moved) return `${nameOf(old.element)} would move, but ${heldBy(hold.noteId)}`;
			if (!sameValue({ ...old.element, startTime: 0 }, { ...current.element, startTime: 0 })) {
				return `${nameOf(old.element)} would change, but ${heldBy(hold.noteId)}`;
			}
		}
	}
	return null;
}

/**
 * apply_ops of an agent, op by op: nothing an open review holds is set, moved or removed (with its track
 * or scene), and the review note stays as it is apart from replies.
 */
export function reviewGuard(scenes: readonly TScene[], op: TimelineOp): string | null {
	const holds = reviewHolds(scenes);
	if (!holds.length) return null;
	const holder = (id: string) => holds.find((hold) => hold.elementIds.includes(id));
	const refuse = (hold: ReviewHold | undefined) => hold ? heldBy(hold.noteId) : null;
	switch (op.op) {
		case "element.set":
		case "element.move":
		case "element.remove":
			return refuse(holder(op.elementId));
		case "track.remove":
			return refuse(op.track.elements.map((element) => holder(element.id)).find(Boolean));
		case "scene.remove":
			return refuse(holds.find((hold) => hold.sceneId === op.sceneId) ?? placed(op.scene).map(({ element }) => holder(element.id)).find(Boolean));
		case "scene.set": {
			const own = holds.filter((hold) => hold.sceneId === op.sceneId);
			if (op.field === "bookmarks") {
				const next = Array.isArray(op.to) ? op.to as Bookmark[] : [];
				return refuse(own.find((hold) => {
					const note = next.find((bookmark) => bookmark?.id === hold.noteId);
					return !note || note.time !== hold.note.time || !sameNote(hold.note, note);
				}));
			}
			return op.field === "tracks" ? refuse(own[0]) : null;
		}
		default:
			return null;
	}
}
