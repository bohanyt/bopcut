// Reject on an edit an agent staged for review: the edit is taken back right away (taken-back.ts) when nothing
// hangs on it. The draft that made it is this tab's, or the one the server kept (staged-draft.ts). Otherwise the
// note waits for the agent to undo it.
import { toast } from "sonner";
import type { EditorCore } from "@/core";
import { mediaIdsInScenes } from "@/core/managers/media-manager";
import { DEFAULT_FPS } from "@/fps/defaults";
import { getBrowserTranslator } from "@/i18n/browser";
import { storageService } from "@/services/storage/service";
import { awaitingReview, rejectReview } from "@/timeline/bookmarks/review";
import type { Bookmark, TScene } from "@/timeline/types";
import { TICKS_PER_SECOND } from "@/wasm";
import { useAppliedDraft } from "./applied-draft";
import { whenPreviewEnds } from "./bridge-core";
import { AgentDraftCommand } from "./draft-command";
import { notesMadeBy, type ReviewableDraft, reviewableDraft } from "./staged-draft";
import { type TakenBack, takenBack } from "./taken-back";

/** One message at a time: the next answer replaces it. */
const TOAST_ID = "review-rejected";
/** The notes whose draft the server is asked for now. */
const asked = new Set<string>();

/** The draft of this tab that made the note. */
const ownDraft = (noteId: string, projectId: string): ReviewableDraft | undefined =>
	useAppliedDraft.getState().session.find((draft) => draft.projectId === projectId && notesMadeBy(draft).some(({ id }) => id === noteId));

/** The draft that made the note as the server kept it. */
async function keptDraft(noteId: string, projectId: string): Promise<ReviewableDraft | undefined> {
	try {
		const kept = await storageService.loadStagedDraft({ projectId, noteId });
		return kept ? reviewableDraft(kept) : undefined;
	} catch (error) {
		console.warn("The draft behind a rejected edit could not be read:", error);
		return undefined;
	}
}

/** Whether it shows media the project no longer has. */
function lacksMedia(editor: EditorCore, after: TScene[], before: TScene[]): boolean {
	const known = new Set([...mediaIdsInScenes(before), ...editor.media.getAssets().map(({ id }) => id)]);
	return [...mediaIdsInScenes(after)].some((id) => !known.has(id));
}

/** The person's Reject. `sceneId`: the scene the note is in, when that is not the open one. */
export async function rejectEdit(editor: EditorCore, bookmark: Bookmark, sceneId?: string): Promise<void> {
	const projectId = editor.project.getActiveOrNull()?.metadata.id, noteId = bookmark.id, inScene = sceneId ?? editor.scenes.getActiveSceneOrNull()?.id;
	let note = bookmark, draft = projectId && noteId ? ownDraft(noteId, projectId) : undefined;
	if (!draft && projectId && noteId) {
		if (asked.has(noteId)) return;
		const session = editor.project.getSession();
		asked.add(noteId);
		try {
			draft = await keptDraft(noteId, projectId);
			// Changing the timeline now would cancel a drag.
			await whenPreviewEnds({ timeoutMs: 60_000 });
		} finally {
			asked.delete(noteId);
		}
		if (editor.project.getSession() !== session) return;
		// Meanwhile the note may have moved, gone, or been answered in another way.
		const now = editor.scenes.getScenes().find(({ id }) => id === inScene)?.bookmarks.find(({ id }) => id === noteId);
		if (!now || !awaitingReview(now)) return;
		note = now;
		sceneId = inScene;
	}
	const t = getBrowserTranslator();
	const before = editor.scenes.getScenes();
	const { numerator, denominator } = editor.project.getActiveOrNull()?.settings.fps ?? DEFAULT_FPS;
	let result: TakenBack = draft && noteId && inScene ? takenBack({
		draft: { ...draft, isOnlyEdit: notesMadeBy(draft).length === 1 && draft.applied === 2 }, now: before, noteId, sceneId: inScene, frame: Math.round((TICKS_PER_SECOND * denominator) / numerator),
	}) : { waits: "unknown" };
	if ("scenes" in result && lacksMedia(editor, result.scenes, before)) result = { waits: "changed" };
	if ("waits" in result) {
		void editor.scenes.updateBookmark({ time: note.time, bookmark: note, updates: rejectReview, sceneId });
		toast.info(t("review.notUndone"), { id: TOAST_ID, description: `${t(`review.waits.${result.waits}`)} ${t("review.sendNotes")}` });
		return;
	}
	const now = new Date(), after = result.scenes.map((scene) => (before.includes(scene) ? scene : { ...scene, updatedAt: now }));
	const open = editor.scenes.getActiveSceneOrNull()?.id ?? null;
	const openAfter = open && !after.some(({ id }) => id === open) ? (after.find(({ isMain }) => isMain)?.id ?? null) : open;
	editor.command.named("history.rejectReview", () => editor.command.execute({ command: new AgentDraftCommand({ before, after, selection: [], openBefore: open, openAfter }) }));
	toast.success(t("review.undone"), { id: TOAST_ID, description: t("review.undoneHint") });
}
