// What an agent changed in a project since the person last had it open in this browser (#1735). Each draft leaves a
// version of the project from before it, so the one the first draft since started from is the project as the person
// left it. Asked once as the project opens, and only when it was saved since; nothing polls.
import { create } from "zustand";
import type { EditorCore } from "@/core";
import { storageService } from "@/services/storage/service";
import { LATEST_VERSIONS } from "@/services/storage/version-limits";
import { type AppliedDraft, changedClips } from "./applied-draft";
import { mediaNames, whenAgentReady } from "./bridge-core";

/** `count`: how many changes the drafts made, with a + when older ones are no longer kept. */
export type WhileAway = Pick<AppliedDraft, "projectId" | "before" | "after" | "mediaName"> & { count: string };
/** The line above the timeline, until it is dismissed. */
export const useWhileAway = create<{ away: WhileAway | null }>(() => ({ away: null }));
export const dismissWhileAway = (): void => useWhileAway.setState({ away: null });

/** Shows what drafts changed in the open project after `left`, when there are any. */
export async function showWhileAway({ editor, projectId, left }: { editor: EditorCore; projectId: string; left: number }): Promise<void> {
	const session = editor.project.getSession(), isOpen = () => editor.project.getSession() === session && editor.project.getActiveOrNull()?.metadata.id === projectId;
	try {
		if (!(await whenAgentReady()) || !isOpen() || (editor.save.getCurrent()?.savedAt?.getTime() ?? 0) <= left) return;
		const versions = await storageService.listProjectVersions({ projectId });
		const drafts = versions.filter(({ draft }) => draft && Date.parse(draft.at) > left), first = drafts.at(-1);
		if (!first || !isOpen()) return;
		const before = await storageService.readVersionScenes({ projectId, versionId: first.id });
		if (!before || !isOpen()) return;
		const after = editor.scenes.getScenes(), mediaName = mediaNames(), clips = changedClips({ before, after, mediaName }).length;
		if (clips === 0) return;
		const count = drafts.reduce((sum, { draft }) => sum + (draft?.changes ?? 0), 0);
		const kept = versions.filter(({ kind, at }) => kind !== "saved" && Date.parse(at) > left).length;
		useWhileAway.setState({ away: { projectId, before, after, mediaName, count: `${count}${kept < LATEST_VERSIONS ? "" : "+"}` } });
	} catch (error) {
		console.warn("What changed since the last visit could not be read:", error);
	}
}
