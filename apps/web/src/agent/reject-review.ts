// Reject on an edit an agent staged for review: the edit is taken back right away (taken-back.ts) when this tab
// still has the draft that made it and nothing hangs on it. Otherwise the note waits for the agent to undo it.
import { toast } from "sonner";
import type { EditorCore } from "@/core";
import { DEFAULT_FPS } from "@/fps/defaults";
import { getBrowserTranslator } from "@/i18n/browser";
import { rejectReview } from "@/timeline/bookmarks/review";
import type { Bookmark, TScene } from "@/timeline/types";
import { TICKS_PER_SECOND } from "@/wasm";
import { type AppliedDraft, useAppliedDraft } from "./applied-draft";
import { AgentDraftCommand } from "./draft-command";
import { type TakenBack, takenBack } from "./taken-back";

/** One message at a time: the next answer replaces it. */
const TOAST_ID = "review-rejected";

const noteIds = (scenes: readonly TScene[]) => new Set(scenes.flatMap(({ bookmarks }) => bookmarks.flatMap(({ id }) => id ?? [])));

/** The draft of this session that made the note, and whether it did only one thing beside that. */
function draftOf(noteId: string, projectId: string): (AppliedDraft & { isOnlyEdit: boolean }) | undefined {
	for (const draft of useAppliedDraft.getState().session) {
		if (draft.projectId !== projectId) continue;
		const old = noteIds(draft.before), added = [...noteIds(draft.after)].filter((id) => !old.has(id));
		if (added.includes(noteId)) return { ...draft, isOnlyEdit: added.length === 1 && draft.applied === 2 };
	}
	return undefined;
}

/** The person's Reject. `sceneId`: the scene the note is in, when that is not the open one. */
export function rejectEdit(editor: EditorCore, bookmark: Bookmark, sceneId?: string): void {
	const t = getBrowserTranslator();
	const projectId = editor.project.getActiveOrNull()?.metadata.id, noteId = bookmark.id;
	const draft = projectId && noteId ? draftOf(noteId, projectId) : undefined;
	const before = editor.scenes.getScenes();
	const { numerator, denominator } = editor.project.getActiveOrNull()?.settings.fps ?? DEFAULT_FPS;
	const inScene = sceneId ?? editor.scenes.getActiveSceneOrNull()?.id;
	const result: TakenBack = draft && noteId && inScene ? takenBack({ draft, now: before, noteId, sceneId: inScene, frame: Math.round((TICKS_PER_SECOND * denominator) / numerator) }) : { waits: "unknown" };
	if ("waits" in result) {
		void editor.scenes.updateBookmark({ time: bookmark.time, bookmark, updates: rejectReview, sceneId });
		toast.info(t("review.notUndone"), { id: TOAST_ID, description: `${t(`review.waits.${result.waits}`)} ${t("review.sendNotes")}` });
		return;
	}
	const now = new Date(), after = result.scenes.map((scene) => (before.includes(scene) ? scene : { ...scene, updatedAt: now }));
	const open = editor.scenes.getActiveSceneOrNull()?.id ?? null;
	const openAfter = open && !after.some(({ id }) => id === open) ? (after.find(({ isMain }) => isMain)?.id ?? null) : open;
	editor.command.named("history.rejectReview", () => editor.command.execute({ command: new AgentDraftCommand({ before, after, selection: [], openBefore: open, openAfter }) }));
	toast.success(t("review.undone"), { id: TOAST_ID, description: t("review.undoneHint") });
}
