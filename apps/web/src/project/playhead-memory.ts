import type { EditorCore } from "@/core";
import { isAgentPage } from "@/agent/editing-client";
import { useOpenTabs } from "@/agent/open-tabs";
import { lastVisit, rememberVisit } from "./last-visits";

/**
 * Restores the playhead of the project that was opened and stores its place when the editor is left:
 * a seek by keys or playback writes nothing by itself. Returns the clean-up.
 *
 * A project this browser never had open, such as one made on another computer, starts at its beginning: where someone
 * else stopped is no place to start watching or recording from. The hidden editor of an agent leaves the place as it is.
 */
export function rememberPlayhead(editor: EditorCore): () => void {
	const { playheadTime } = editor.project.getTimelineViewState();
	const opened = editor.project.getActiveOrNull()?.metadata.id;
	const seenHere = isAgentPage() || (opened !== undefined && lastVisit(opened) !== null);
	if (playheadTime !== undefined && seenHere) editor.playback.seek({ time: playheadTime });
	// The timeline, when it is already laid out, shows it (only scrolls if it is out of view).
	editor.playback.revealPlayhead();

	const session = editor.project.getSession();
	const remember = () => {
		const projectId = editor.project.getActiveOrNull()?.metadata.id;
		if (!projectId || editor.project.getSession() !== session) return;
		if (useOpenTabs.getState().viewOnly === null) rememberVisit(projectId);
		// A failed save keeps its own retries.
		if (editor.save.getLastError(projectId)) return;
		editor.project.storePlayhead();
		// The page may be closing: the debounced write would come too late.
		if (editor.save.getIsDirty()) void editor.save.settleProject(projectId);
	};
	const onVisibility = () => {
		if (document.hidden) remember();
	};
	document.addEventListener("visibilitychange", onVisibility);
	return () => {
		document.removeEventListener("visibilitychange", onVisibility);
		remember();
	};
}
