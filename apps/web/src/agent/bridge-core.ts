// What the agent bridge's parts share: the root scene the agent edits, whether the editor is ready for
// it, the media's names and words, and the edit log of the person's own edits.
import { isTimelineGestureActive, subscribeTimelineGestures } from "@/timeline/gesture-state";
import { EditorCore } from "@/core";
import type { SourceWord } from "@/media/words";
import { createEditLogger } from "./edit-log";
import { getRootScene } from "./scene-graph";
import { sceneCanvas } from "@/timeline/mixes";

/** Spoken words of the project's media files, looked up by id (built once per snapshot or draft). */
export function mediaWords(): (mediaId: string) => SourceWord[] | undefined {
	const words = new Map<string, SourceWord[]>();
	for (const asset of EditorCore.getInstance().media.getAssets()) if (asset.words) words.set(asset.id, asset.words);
	return (mediaId) => words.get(mediaId);
}

export function mediaNames() {
	return new Map(EditorCore.getInstance().media.getAssets().map((m) => [m.id, m.name]));
}

/** The root timeline the agent reads and edits (the open scene, or the user scene around the open compound). */
export function agentRootScene() {
	const editor = EditorCore.getInstance();
	return getRootScene(editor.scenes.getScenes(), editor.scenes.getActiveSceneOrNull()?.id ?? null);
}

/**
 * Whether the editor is safe for the agent: the project is loaded, loading its stored media has
 * finished, and every change is saved to disk. Drafts and frame requests wait for it; the sync
 * snapshot reports it. Stored media that could not be read do not block readiness: they are listed
 * in `missingMedia` so the agent can decide (frames refuse them unless the request allows it).
 */
export function agentReadiness() {
	const editor = EditorCore.getInstance();
	const project = editor.project.getActiveOrNull();
	const projectId = project?.metadata.id ?? null;
	const mediaLoaded = !!projectId && editor.media.isProjectMediaLoaded({ projectId });
	const missingMedia = mediaLoaded ? editor.media.getMissingMedia() : [];
	// Save state of the open project's own session (never of a project closed a moment ago).
	const session = editor.save.getCurrent();
	const own = session?.projectId === projectId ? session : null;
	const pendingSave = !!own?.isDirty();
	const saveError = own?.lastError ?? null;
	const savedAt = own?.savedAt?.toISOString() ?? null;
	// A session still loading (a project opening, or a new one before its first write) is not ready, nor
	// is a project being opened again: that open replaces the session a draft would start in.
	const ready = !!project && !editor.project.getIsLoading() && !editor.project.isOpening() && !own?.isLoading() && mediaLoaded && !pendingSave && !saveError;
	return { ready, mediaLoaded, missingMedia, pendingSave, saveError, savedAt };
}

/** A drag on the timeline is in progress: a resize or trim preview, or a clip move. */
export function timelineBusy(): boolean {
	return EditorCore.getInstance().timeline.isPreviewActive() || isTimelineGestureActive();
}

/** Resolves true once no timeline drag is in progress, false after `timeoutMs` (on changes, not polled). */
export function whenPreviewEnds({ timeoutMs }: { timeoutMs: number }): Promise<boolean> {
	const { scenes, timeline } = EditorCore.getInstance();
	if (!timelineBusy()) return Promise.resolve(true);
	return new Promise((resolve) => {
		const finish = (ended: boolean) => {
			clearTimeout(timer);
			for (const unsubscribe of unsubscribes) unsubscribe();
			resolve(ended);
		};
		const check = () => {
			if (!timelineBusy()) finish(true);
		};
		const timer = setTimeout(() => finish(false), timeoutMs);
		const unsubscribes = [
			timeline.subscribe(check),
			scenes.subscribe(check),
			subscribeTimelineGestures(check),
		];
	});
}

/** Resolves true once agentReadiness().ready, false after `timeoutMs` (checked on changes, not polled). */
export function whenAgentReady({ timeoutMs = 120000 }: { timeoutMs?: number } = {}): Promise<boolean> {
	if (agentReadiness().ready) return Promise.resolve(true);
	const editor = EditorCore.getInstance();
	return new Promise((resolve) => {
		const finish = (ready: boolean) => {
			clearTimeout(timer);
			for (const unsubscribe of unsubscribes) unsubscribe();
			resolve(ready);
		};
		const check = () => {
			if (agentReadiness().ready) finish(true);
		};
		const timer = setTimeout(() => finish(false), timeoutMs);
		const unsubscribes = [editor.save.subscribe(check), editor.media.subscribe(check), editor.project.subscribe(check)];
	});
}

/** How long a small request to the editor's server may take (it is local; a stalled one is given up). */
export const REQUEST_WAIT_MS = 10_000;

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** What a kept timeline state carries besides its scenes: project, root, render settings, media names. */
export function stateMeta(rootSceneId: string) {
	const editor = EditorCore.getInstance();
	const project = editor.project.getActive();
	const { background, fps, shutterAngle } = project.settings;
	const canvasSize = sceneCanvas({ scenes: editor.scenes.getScenes(), sceneId: rootSceneId, projectCanvas: project.settings.canvasSize });
	return { projectId: project.metadata.id, rootSceneId, settings: { canvasSize, background, fps, shutterAngle }, media: mediaNames() };
}

let editLogger: ReturnType<typeof createEditLogger> | undefined;
/** The edit log of the person's edits, once the bridge is installed. */
export function setEditLogger(logger: ReturnType<typeof createEditLogger>): void {
	editLogger = logger;
}
/** Runs a change that is not this person's edit (another tab's, taken in by live sync): not logged as theirs. */
export function withoutEditLog(action: () => void): void {
	if (editLogger) editLogger.agent(action);
	else action();
}
