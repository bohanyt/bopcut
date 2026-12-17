// What Reject needs of a draft that staged edits for review once no tab has it any more (a reload, or the draft
// was applied while no tab was open): its changes and cuts, kept beside the version of the project from just
// before it (services/storage/server/versions.ts). The two together are the timelines before and after it (pure).
import { applyOps, decodeSyncJson, diffScenes, encodeSyncJson, type TimelineOp } from "@/sync/ops";
import type { TScene } from "@/timeline/types";
import type { DraftCut } from "./draft-cuts";

/** A draft as it was applied. `ripple`: whether clips moved up behind what it made shorter; `applied`: how many of its ops were. */
export type ReviewableDraft = { before: TScene[]; after: TScene[]; rootSceneId: string; cuts: readonly DraftCut[]; ripple: boolean; applied: number };
/** As it is kept: the ids of the notes it staged, and the rest as text only this file reads. */
export type StagedDraft = { notes: string[]; changes: string };
type Changes = Pick<ReviewableDraft, "rootSceneId" | "cuts" | "ripple" | "applied"> & { ops: TimelineOp[] };

const notesOf = (scenes: readonly TScene[]) => scenes.flatMap(({ bookmarks }) => bookmarks.filter(({ id }) => id));
/** The notes a draft made. */
export function notesMadeBy({ before, after }: Pick<ReviewableDraft, "before" | "after">) {
	const old = new Set(notesOf(before).map(({ id }) => id));
	return notesOf(after).filter(({ id }) => !old.has(id));
}

/** What to keep of a draft; nothing when it staged no edit for review. */
export function stagedDraft(draft: ReviewableDraft): StagedDraft | undefined {
	const notes = notesMadeBy(draft).flatMap(({ id, review }) => (id && review ? [id] : []));
	if (!notes.length) return undefined;
	const { before, after, rootSceneId, cuts, ripple, applied } = draft;
	return { notes, changes: encodeSyncJson({ ops: diffScenes(before, after), rootSceneId, cuts, ripple, applied } satisfies Changes) };
}

/** The draft again, from the timeline before it; nothing when its changes do not go on that one. */
export function reviewableDraft({ scenes, changes }: { scenes: TScene[]; changes: string }): ReviewableDraft | undefined {
	const { ops, ...rest } = decodeSyncJson<Changes>(changes);
	const { scenes: after, conflicts } = applyOps(scenes, ops);
	return conflicts.length ? undefined : { before: scenes, after, ...rest };
}
