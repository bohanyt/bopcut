"use client";

// Starts live sync for the open project (when the server syncs) and stops it when the project closes.
import { useEffect } from "react";
import { toast } from "sonner";
import { withoutEditLog } from "@/agent/bridge-core";
import { useEditor } from "@/editor/use-editor";
import { getBrowserTranslator } from "@/i18n/browser";
import { storageService } from "@/services/storage/service";
import { isTimelineGestureActive } from "@/timeline/gesture-state";
import { showStoredScenes } from "./show-stored-scenes";
import { startProjectSync, type SyncSession } from "./sync-client";

export function useProjectSync(): void {
	const editor = useEditor();
	const projectId = useEditor((e) => (e.project.getIsLoading() ? null : e.project.getActiveOrNull()?.metadata.id ?? null));
	useEffect(() => {
		if (!projectId || editor.renderOnly) return;
		let session: SyncSession | null = null;
		let cancelled = false;
		const open = () => editor.project.getActiveOrNull()?.metadata.id === projectId;
		void startProjectSync(projectId, {
			getScenes: () => editor.scenes.getScenes(),
			setScenes: (scenes) => {
				if (!open()) return;
				// The server already has them: no save of this tab's for them.
				showStoredScenes({ editor, scenes });
				// Undo now takes back only this tab's own changes.
				editor.command.noteExternalChange();
			},
			isBusy: () => editor.timeline.isPreviewActive() || isTimelineGestureActive(),
			hasUnsaved: () => editor.save.getIsDirty(),
			readStored: async () => {
				const loaded = await storageService.loadProject({ id: projectId });
				return loaded && open() ? loaded.project.scenes : null;
			},
			showReloaded: (stored, kept) => {
				if (!open()) return;
				// This tab's unsaved changes put back are its edit, saved as usual, but already in the edit log.
				if (kept === stored) showStoredScenes({ editor, scenes: stored });
				else withoutEditLog(() => editor.scenes.setScenes({ scenes: kept }));
				// Undo steps refer to the timeline before it was replaced.
				editor.command.clear();
				toast.info(getBrowserTranslator()(kept === stored ? "sync.reloaded" : "sync.reloadedKept"));
			},
			followName: (name, was) => editor.project.showStoredName({ id: projectId, name, was }),
			followSettings: (settings, was) => editor.project.showStoredSettings({ id: projectId, settings, was }),
			// One message for one clash: the tab can learn of it on taking in the other writer's change and
			// again from its own save's answer.
			notesOverridden: () => toast.info(getBrowserTranslator()("sync.noteOverridden"), { id: "sync-notes-overridden" }),
		}).then((started) => {
			if (cancelled) started?.stop();
			else session = started;
		});
		return () => {
			cancelled = true;
			session?.stop();
		};
	}, [projectId, editor]);
}
