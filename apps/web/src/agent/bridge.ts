// Every timeline change is written to AGENT_WORKSPACE/project.json (seconds, pixels),
// so the agent can see each item's location, time, and position without opening the browser.
// This file installs the bridge and builds snapshots; its parts are bridge-core (readiness, root
// scene, edit log), bridge-drafts, bridge-export and bridge-changes.
import { nextSnapshotTime, snapshotHistory } from "./history";
import { createSelectionWriter } from "./selection-writer";
import { createSnapshotWriter } from "./snapshot-writer";
import { EditorCore } from "@/core";
import { isFramesWorkPending, pollFrames } from "./frames";
import { startAgentWake } from "./wake-client";
import { isSyncStreamOpen, syncSeqOf } from "@/sync/sync-client";
import { isViewOnly, startEditingTab } from "./editing-client";
import { newStreamTab } from "./tab-stream";
import { snapshotNotes } from "./notes";
import { type EditSnapshot, createEditLogger } from "./edit-log";
import { claimKeepalive } from "@/utils/keepalive";
import { buildAllEditItems, buildSceneSnapshot, s } from "./snapshot";
import { NO_SELECTION, boundSelectionPayload } from "./selection-payload";
import { REQUEST_WAIT_MS, agentReadiness, agentRootScene, mediaNames, mediaWords, setEditLogger, stateMeta, timelineBusy, whenAgentReady } from "./bridge-core";
import { exportGraphicsChanged, isExportBusy, pollExport, retryMissingMedia } from "./bridge-export";
import { rendererDevice } from "@/services/renderer/renderer-device";
import { isChangesBusy, pollChanges } from "./bridge-changes";
import { applyDraft, isDraftWorkPending, pollDraft } from "./bridge-drafts";

import type { TScene } from "@/timeline";
import type { MediaAsset } from "@/media/types";
import { mixCanvas } from "@/timeline/mixes";

export type { Draft, DraftOp } from "./draft";
export { agentReadiness, agentRootScene, whenAgentReady, withoutEditLog } from "./bridge-core";
export { pollExport, retryMissingMedia } from "./bridge-export";
export { pollChanges } from "./bridge-changes";
export { applyDraft, draftSessionError, pollDraft, type DraftSession } from "./bridge-drafts";

/** `given`: the root timeline's view when the caller has it (the sync's, which is kept between snapshots). */
export function agentSnapshot(given?: ReturnType<typeof buildSceneSnapshot>) {
	const editor = EditorCore.getInstance();
	const project = editor.project.getActiveOrNull();
	const active = editor.scenes.getActiveSceneOrNull();
	const scene = agentRootScene();
	if (!project || !active || !scene) return null;
	const view = given ?? buildSceneSnapshot({ scenes: editor.scenes.getScenes(), rootSceneId: scene.id, mediaName: mediaNames(), wordsOf: mediaWords() });
	const { ready, mediaLoaded, missingMedia, pendingSave, saveError, savedAt } = agentReadiness();
	// The frame of the Mix being edited.
	const canvas = mixCanvas(scene, project.settings.canvasSize);
	return {
		schema: "opencut-agent-sync-1", projectId: project.metadata.id, projectName: project.metadata.name,
		// What the project is for (AGENT.md, *Work modes*); null when the person has not said.
		projectMode: project.metadata.mode ?? null,
		// ready = media loaded and nothing left to save; savedAt = last write of project.json; syncedAt = this snapshot.
		ready, mediaLoaded, mediaCount: editor.media.getAssets().length, missingMedia, pendingSave, saveError, savedAt, syncedAt: nextSnapshotTime(),
		// The live-sync event this timeline is (null without live sync): with nothing left to save, the server
		// can apply a draft based on this snapshot once no tab has the project open.
		seq: syncSeqOf(project.metadata.id),
		canvas, fps: project.settings.fps,
		note: "Times are in seconds. transform.positionX/Y = pixels from the canvas center. Overlay index 0 = topmost. Inside compounds, start/end are relative to the compound's content; visible = intervals in the root timeline.",
		sceneId: scene.id, activeSceneId: active.id,
		notes: snapshotNotes(scene, editor.scenes.getScenes(), canvas, editor.media.getAssets()),
		tracks: view.tracks,
		compounds: view.compounds,
		selection: agentSelection(view),
	};
}

/** `json`: the view's tracks and compounds as JSON, made by the first sync that posts this view. */
let lastView: { scenes: TScene[]; assets: MediaAsset[]; rootSceneId: string; view: ReturnType<typeof buildSceneSnapshot>; json?: string } | undefined;

/**
 * The timeline as the agent sees it, built again only when the scenes or the media changed (both are
 * replaced, never changed in place). A seek or a new selection reads it without walking every clip.
 */
function sceneView(rootSceneId: string) {
	const editor = EditorCore.getInstance();
	const scenes = editor.scenes.getScenes();
	const assets = editor.media.getAssets();
	if (lastView?.scenes === scenes && lastView.assets === assets && lastView.rootSceneId === rootSceneId) return lastView.view;
	const view = buildSceneSnapshot({ scenes, rootSceneId, mediaName: mediaNames(), wordsOf: mediaWords() });
	lastView = { scenes, assets, rootSceneId, view };
	return view;
}

/**
 * The snapshot the sync posts, and its JSON. The timeline part is built and serialized once per
 * timeline: a sync that only reports a save landing or media loading reuses it (#670).
 */
export function syncPayload() {
	const scene = agentRootScene();
	if (!scene) return null;
	const view = sceneView(scene.id);
	const snap = agentSnapshot(view);
	if (!snap) return null;
	if (lastView?.view !== view) return { snap, body: JSON.stringify(snap) };
	lastView.json ??= `"tracks":${JSON.stringify(view.tracks)},"compounds":${JSON.stringify(view.compounds)}`;
	const { tracks: _tracks, compounds: _compounds, ...rest } = snap;
	return { snap, body: `${JSON.stringify(rest).slice(0, -1)},${lastView.json}}` };
}

/**
 * What the user is pointing at: the selected elements (as they appear in the snapshot, with their track) and
 * the playhead (seconds, in the open scene). Agents resolve "this" from unresolved notes first, then this.
 */
export function agentSelection(view?: ReturnType<typeof buildSceneSnapshot>) {
	const editor = EditorCore.getInstance();
	const project = editor.project.getActiveOrNull();
	const active = editor.scenes.getActiveSceneOrNull();
	const scene = agentRootScene();
	if (!project || !active || !scene) return null;
	const refs = editor.selection.getSelectedElements();
	const location = { projectId: project.metadata.id, sceneId: scene.id, activeSceneId: active.id, playhead: s(editor.playback.getCurrentTime()) };
	if (refs.length === 0) return { ...location, selected: [] };
	const snapshot = view ?? sceneView(scene.id);
	const lanes = active.id === scene.id ? snapshot.tracks : (snapshot.compounds.find((c) => c.sceneId === active.id)?.tracks ?? []);
	const selected = refs.flatMap(({ trackId, elementId }) => {
		const lane = lanes.find((l) => l.id === trackId);
		const element = lane?.elements.find((e) => e.id === elementId);
		return element && lane ? [{ ...element, track: { id: lane.id, name: lane.name, type: lane.type } }] : [];
	});
	return boundSelectionPayload({ ...location, selected });
}

function editSnapshot(): EditSnapshot | null {
	const editor = EditorCore.getInstance();
	const project = editor.project.getActiveOrNull();
	const scene = agentRootScene();
	if (!project || !scene) return null;
	// Every root scene: opening another scene is not an edit, and an edit made just before is still logged.
	return { projectId: project.metadata.id, items: buildAllEditItems({ scenes: editor.scenes.getScenes(), mediaName: mediaNames() }) };
}
/** Recent snapshots sent to the agent (by syncedAt), for drafts that say what they were based on. */
export { snapshotHistory };
/** True while the edit log is flushed because the page is being left: its post then outlives the page. */
let pageLeaving = false;
let flushEditLog: (() => void) | undefined;
/** The page is being left: an edit made just before is logged now, not after the delay. Exported for tests. */
export function logEditsBeforeLeaving() {
	pageLeaving = true;
	try {
		flushEditLog?.();
	} finally {
		pageLeaving = false;
	}
}
let installed = false;
export function installAgentBridge() {
	if (installed || typeof window === "undefined") return;
	const editor = EditorCore.getInstance();
	if (editor.renderOnly) return;
	installed = true;
	// A replaced editor (tests reset it) logs and writes nothing more: each read would make a new editor.
	// Nor does a tab that only shows its project, because another tab edits it (editing-client.ts).
	const isActive = () => EditorCore.isCurrent(editor) && !isViewOnly();
	const editLogger = createEditLogger(() => isActive() ? editSnapshot() : null, () => editor.timeline.isPreviewActive(), (lines) => {
		const body = JSON.stringify(lines);
		const release = pageLeaving ? claimKeepalive(body) : null;
		// Released also when fetch throws instead of rejecting.
		void new Promise<Response>((resolve) => resolve(fetch("/api/agent/edits", {
			method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: release !== null,
		}))).catch(() => {}).finally(() => release?.());
	});
	setEditLogger(editLogger);
	flushEditLog = () => editLogger.flush();
	if (typeof window.addEventListener === "function") {
		window.addEventListener("beforeunload", logEditsBeforeLeaving);
		window.addEventListener("pagehide", logEditsBeforeLeaving);
	}
	// A phone may drop a hidden tab without another event: an edit made just before is logged now.
	if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
		document.addEventListener("visibilitychange", () => {
			if (document.visibilityState === "hidden") logEditsBeforeLeaving();
		});
	}
	let loggedSession: AbortSignal | undefined;
	const watchEditSession = () => {
		const session = editor.project.getSessionSignal();
		if (session === loggedSession) return;
		loggedSession = session;
		// The old signal aborts before the project and its scenes are replaced.
		session.addEventListener("abort", () => {
			editLogger.flush();
			// The closed project's timeline is not kept for the next snapshot.
			lastView = undefined;
		}, { once: true });
	};
	watchEditSession();
	editor.project.subscribe(watchEditSession);
	const { schedule: sync } = createSnapshotWriter({
		readiness: agentReadiness,
		isActive,
		send: () => {
			const synced = syncPayload();
			if (!synced) return;
			const { snap, body } = synced;
			// Remember what this snapshot showed, so a draft `basedOn` it can tell the user's later edits apart.
			snapshotHistory.record(snap.syncedAt, editor.scenes.getScenes(), stateMeta(snap.sceneId));
			fetch("/api/agent/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body }).catch(() => {});
		},
	});
	const push = () => {
		editLogger.changed();
		sync();
	};
	editor.timeline.subscribe(push);
	editor.scenes.subscribe(push);
	// selection.json: what the user points at, written shortly after the selection or the playhead settles.
	const { schedule: pushSelection } = createSelectionWriter({
		isScrubbing: () => editor.playback.getIsScrubbing(),
		isActive,
		readBody: () => JSON.stringify(agentSelection() ?? NO_SELECTION),
		send: async (body) => {
			const response = await fetch("/api/agent/selection", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body,
				signal: AbortSignal.timeout(REQUEST_WAIT_MS),
			});
			if (response.ok) return;
			if (response.status === 408 || response.status === 429 || response.status >= 500) throw new Error("Could not sync agent selection");
			return false;
		},
	});
	editor.selection.subscribe(pushSelection);
	editor.playback.subscribeState(pushSelection);
	editor.playback.onSeek(pushSelection);
	editor.timeline.subscribe(pushSelection);
	editor.scenes.subscribe(pushSelection);
	editor.project.subscribe(pushSelection);
	pushSelection();
	// Re-sync when readiness changes (media finished loading, a save landed) so the snapshot tells the truth.
	let readiness = "";
	const readinessChanged = () => {
		const { ready, mediaLoaded, missingMedia, pendingSave, saveError } = agentReadiness();
		const key = JSON.stringify([ready, mediaLoaded, missingMedia.length, pendingSave, saveError]);
		if (key !== readiness) {
			readiness = key;
			sync();
		}
	};
	editor.save.subscribe(readinessChanged);
	editor.media.subscribe(readinessChanged);
	editor.project.subscribe(readinessChanged);
	// A snapshot taken in the console is remembered like a synced one, so a draft can be basedOn it.
	const consoleSnapshot = () => {
		const snap = agentSnapshot();
		if (snap) snapshotHistory.record(snap.syncedAt, editor.scenes.getScenes(), stateMeta(snap.sceneId));
		return snap;
	};
	const agentMethods = <T extends object>(manager: T): T => new Proxy(manager, {
		get(target, key) {
			const value = Reflect.get(target, key, target);
			return typeof value === "function"
				? (...args: unknown[]) => editor.command.asAgent(() => Reflect.apply(value, target, args))
				: value;
		},
	});
	const managers = {
		timeline: agentMethods(editor.timeline), command: agentMethods(editor.command), clipboard: agentMethods(editor.clipboard),
	};
	const agentEditor = new Proxy(editor, {
		get(target, key) {
			if (key === "timeline" || key === "command" || key === "clipboard") return managers[key];
			const value = Reflect.get(target, key, target);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
	(window as any).agent = { editor: agentEditor, snapshot: consoleSnapshot, selection: agentSelection, push, applyDraft, ready: agentReadiness, whenReady: whenAgentReady, retryMissingMedia };
	push();
	// Agent work is read when the server wakes this tab (and as a slow safety net); every 2 s only
	// without the wake stream, or while work is in flight or the editor is not ready.
	// Frames wait for media and saves too: otherwise a frame can miss content that is still loading.
	// Only in a real page: a stand-in window (tests) reads nothing by itself.
	if (typeof window.addEventListener === "function") {
		// Graphics started, lost or back: a pending export is read again, to take it or to say why it waits.
		rendererDevice.subscribe(exportGraphicsChanged);
	}
	if (typeof window.addEventListener !== "function") return;
	const streamTab = newStreamTab();
	// One editor per project: a tab that only shows its project does no agent work (the editing tab does).
	const editing = startEditingTab({ editor, streamTab });
	const unlessViewOnly = (read: () => unknown) => () => { if (!isViewOnly()) void read(); };
	const busy = () => !isViewOnly() && (!agentReadiness().ready || isExportBusy() || isChangesBusy() || isDraftWorkPending() || isFramesWorkPending());
	startAgentWake({
		read: {
			draft: unlessViewOnly(pollDraft),
			frames: unlessViewOnly(() => pollFrames(agentReadiness)),
			changes: unlessViewOnly(pollChanges),
			export: unlessViewOnly(pollExport),
		},
		streamTab,
		mode: editing.mode,
		projectId: () => editor.project.getActiveOrNull()?.metadata.id ?? null,
		onProjectChange: (listener) => editor.project.subscribe(listener),
		syncOpen: isSyncStreamOpen,
		onTabs: editing.onTabs,
		busy,
		held: () => busy() || timelineBusy(),
	});
}
