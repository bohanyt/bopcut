import { getDraftRejectionDescription, localizeErrorDetail } from "@/i18n/error-details";
import { getBrowserTranslator } from "@/i18n/browser";
// Every timeline change is written to AGENT_WORKSPACE/project.json (seconds, pixels),
// so the agent can see each item's location, time, and position without opening the browser.
import { draftHistory, isForOtherProject, nextSnapshotTime, snapshotHistory } from "./history";
import { changesResult, keepAnswerState } from "./changes";
import { markAnswered, wasAnswered } from "./answered";
import { evidenceImage } from "./evidence";
import { replacementOf } from "./replace-media-op";
import type { BannedMedia } from "./asset-facts-server";
import { freezePoint, freezeStill } from "./freeze";
import { readFrameImage } from "@/timeline/freeze-frame-action";
import { stillFileName } from "@/timeline/freeze-frame";
import { defaultExportName, parseExportRequest } from "./export";
import { type ExportResult, exportOutputSize } from "@/export";
import type { MediaLoadFailure } from "@/media/types";
import { isTimelineGestureActive, subscribeTimelineGestures } from "@/timeline/gesture-state";
import { createSelectionWriter } from "./selection-writer";
import { EditorCore } from "@/core";
import { calculateTotalDuration } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { storageService } from "@/services/storage/service";
import { rendererDevice } from "@/services/renderer/renderer-device";
import { parseSourceWords, type SourceWord } from "@/media/words";
import { toast } from "sonner";
import { isFramesWorkPending, pollFrames } from "./frames";
import { startAgentWake } from "./wake-client";
import { isSyncStreamOpen, syncSeqOf } from "@/sync/sync-client";
import { useOpenTabs } from "./open-tabs";
import { snapshotNotes } from "./notes";
import { loadIcon } from "@/stickers/providers/iconify";
import { createEditLogger, type EditSnapshot } from "./edit-log";
import { type AgentElement, type LoadedMedia, assetKey } from "./elements";
import { existingAgentMedia, loadAgentAsset } from "./asset-loading";
import { assetFailureReport } from "./asset-failures";
import { walkAgentElements } from "./compound-content";
import { type Draft, type DraftOp, computeAgentDraft } from "./draft";
import { AgentDraftCommand } from "./draft-command";
import { getReachableScenes, getRootScene, resolveMatch, selectionInScene } from "./scene-graph";
import { s, buildAllEditItems, buildEditItems, buildSceneSnapshot } from "./snapshot";
import { boundSelectionPayload, NO_SELECTION } from "./selection-payload";
import { mediaIdsInScenes } from "@/core/managers/media-manager";
import { floatToFrameRate } from "@/fps/utils";
import type { SaveSession } from "@/core/managers/save-manager";
import type { TProject } from "@/project/types";
import { loadTextPresets } from "@/text/presets";
import { resolveCaptionPreset } from "./captions";
import { readRenderRequest, renderTabHeaders, renderTransport, type RenderFetch, type RenderTransport } from "./render-transport";

export type { Draft, DraftOp } from "./draft";

/** Spoken words of the project's media files, looked up by id (built once per snapshot or draft). */
function mediaWords(): (mediaId: string) => SourceWord[] | undefined {
	const words = new Map<string, SourceWord[]>();
	for (const asset of EditorCore.getInstance().media.getAssets()) if (asset.words) words.set(asset.id, asset.words);
	return (mediaId) => words.get(mediaId);
}

function mediaNames() {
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
	// A session still loading (a project opening, or a new one before its first write) is not ready.
	const ready = !!project && !editor.project.getIsLoading() && !own?.isLoading() && mediaLoaded && !pendingSave && !saveError;
	return { ready, mediaLoaded, missingMedia, pendingSave, saveError, savedAt };
}

/** A drag on the timeline is in progress: a resize or trim preview, or a clip move. */
function timelineBusy(): boolean {
	return EditorCore.getInstance().timeline.isPreviewActive() || isTimelineGestureActive();
}

/** Resolves true once no timeline drag is in progress, false after `timeoutMs` (on changes, not polled). */
function whenPreviewEnds({ timeoutMs }: { timeoutMs: number }): Promise<boolean> {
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

export function agentSnapshot() {
	const editor = EditorCore.getInstance();
	const project = editor.project.getActiveOrNull();
	const active = editor.scenes.getActiveSceneOrNull();
	const scene = agentRootScene();
	if (!project || !active || !scene) return null;
	const view = buildSceneSnapshot({ scenes: editor.scenes.getScenes(), rootSceneId: scene.id, mediaName: mediaNames(), wordsOf: mediaWords() });
	const { ready, mediaLoaded, missingMedia, pendingSave, saveError, savedAt } = agentReadiness();
	return {
		schema: "opencut-agent-sync-1", projectId: project.metadata.id, projectName: project.metadata.name,
		// What the project is for (AGENT.md, *Work modes*); null when the person has not said.
		projectMode: project.metadata.mode ?? null,
		// ready = media loaded and nothing left to save; savedAt = last write of project.json; syncedAt = this snapshot.
		ready, mediaLoaded, mediaCount: editor.media.getAssets().length, missingMedia, pendingSave, saveError, savedAt, syncedAt: nextSnapshotTime(),
		// The live-sync event this timeline is (null without live sync): with nothing left to save, the server
		// can apply a draft based on this snapshot once no tab has the project open.
		seq: syncSeqOf(project.metadata.id),
		canvas: project.settings.canvasSize, fps: project.settings.fps,
		note: "Times are in seconds. transform.positionX/Y = pixels from the canvas center. Overlay index 0 = topmost. Inside compounds, start/end are relative to the compound's content; visible = intervals in the root timeline.",
		sceneId: scene.id, activeSceneId: active.id,
		notes: snapshotNotes(scene, editor.scenes.getScenes(), project.settings.canvasSize, editor.media.getAssets()),
		tracks: view.tracks,
		compounds: view.compounds,
		selection: agentSelection(view),
	};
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
	const snapshot = view ?? buildSceneSnapshot({ scenes: editor.scenes.getScenes(), rootSceneId: scene.id, mediaName: mediaNames(), wordsOf: mediaWords() });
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
let editLogger: ReturnType<typeof createEditLogger> | undefined;
/** Runs a change that is not this person's edit (another tab's, taken in by live sync): not logged as theirs. */
export function withoutEditLog(action: () => void): void {
	if (editLogger) editLogger.agent(action);
	else action();
}
/** Recent snapshots sent to the agent (by syncedAt), for drafts that say what they were based on. */
export { snapshotHistory };
let installed = false;
export function installAgentBridge() {
	if (installed || typeof window === "undefined") return;
	const editor = EditorCore.getInstance();
	if (editor.renderOnly) return;
	installed = true;
	let timer: ReturnType<typeof setTimeout> | undefined;
	editLogger = createEditLogger(editSnapshot, () => editor.timeline.isPreviewActive(), (lines) => {
		fetch("/api/agent/edits", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(lines) }).catch(() => {});
	});
	let loggedSession: AbortSignal | undefined;
	const watchEditSession = () => {
		const session = editor.project.getSessionSignal();
		if (session === loggedSession) return;
		loggedSession = session;
		// The old signal aborts before the project and its scenes are replaced.
		session.addEventListener("abort", () => editLogger?.flush(), { once: true });
	};
	watchEditSession();
	editor.project.subscribe(watchEditSession);
	const sync = () => {
		clearTimeout(timer);
		timer = setTimeout(() => {
			const snap = agentSnapshot();
			if (!snap) return;
			// Remember what this snapshot showed, so a draft `basedOn` it can tell the user's later edits apart.
			snapshotHistory.record(snap.syncedAt, editor.scenes.getScenes(), stateMeta(snap.sceneId));
			fetch("/api/agent/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(snap) }).catch(() => {});
		}, 800);
	};
	const push = () => {
		editLogger?.changed();
		sync();
	};
	editor.timeline.subscribe(push);
	editor.scenes.subscribe(push);
	// selection.json: what the user points at, written shortly after the selection or the playhead settles.
	const { schedule: pushSelection } = createSelectionWriter({
		isScrubbing: () => editor.playback.getIsScrubbing(),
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
	if (typeof window.addEventListener === "function") startAgentWake({
		read: {
			draft: () => void pollDraft(),
			frames: () => void pollFrames(agentReadiness),
			changes: () => void pollChanges(),
			export: () => void pollExport(),
		},
		projectId: () => editor.project.getActiveOrNull()?.metadata.id ?? null,
		onProjectChange: (listener) => editor.project.subscribe(listener),
		syncOpen: isSyncStreamOpen,
		onTabs: (count) => useOpenTabs.setState({ count }),
		busy: () => !agentReadiness().ready || exporting || changesBusy || applying || unposted !== null || unpostedDrafts.length > 0 || isFramesWorkPending(),
	});
}

export function retryMissingMedia(failures?: MediaLoadFailure[]): Promise<MediaLoadFailure[]> {
	const editor = EditorCore.getInstance();
	const project = editor.project.getActiveOrNull();
	return project ? editor.media.retryMissingMedia({ projectId: project.metadata.id, failures }) : Promise.resolve([]);
}

/**
 * Answers `export-request.json`: exports the root timeline (once per rev and project) into the workspace's
 * `exports/` folder and reports progress and the result in `export-result.json`. Exported for tests.
 */
export async function pollExport(source?: Response, transport?: RenderTransport) {
	if (exporting) return;
	exporting = true;
	try {
		await answerExport(source, transport);
	} finally {
		exporting = false;
	}
}

let exporting = false;
/** How long a small request to the editor's server may take (it is local; a stalled one is given up). */
const REQUEST_WAIT_MS = 10_000;
/** An error answer not posted yet (the server did not answer): posted again on the next poll. */
let unposted: {
	key: string; rev: string; body: Record<string, unknown>; send: RenderFetch;
	signal?: AbortSignal; release?: () => void; attempts: number;
} | null = null;

/** Posts progress or an error; says whether it was written, or the request was answered or taken by another tab. */
async function sendExportResult(body: Record<string, unknown>, send: RenderFetch, scoped = false): Promise<"ok" | "answered" | "claimed" | "failed"> {
	try {
		const response = await send("/api/agent/export-result", {
			method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(REQUEST_WAIT_MS),
		});
		if (response.ok) return "ok";
		if (scoped && response.status === 404) return "claimed";
		if (response.status !== 409) return "failed";
		const reply = (await response.json().catch(() => ({}))) as { answered?: boolean };
		return reply.answered ? "answered" : "claimed";
	} catch {
		return "failed";
	}
}

async function postUnposted() {
	const answer = unposted;
	if (!answer) return;
	if (answer.signal?.aborted) {
		unposted = null;
		return;
	}
	const sent = await sendExportResult(answer.body, answer.send, !!answer.signal);
	if (sent === "failed") {
		if (!answer.signal || ++answer.attempts < 3) return;
		answer.release?.();
	}
	if ((sent === "ok" || sent === "answered") && !EditorCore.getInstance().renderOnly) markAnswered(answer.key, answer.rev);
	if (unposted === answer) unposted = null;
}

/** The open project when it can export now: loaded and saved, no other export, no drag in progress. */
function exportable() {
	const editor = EditorCore.getInstance();
	const project = editor.project.getActiveOrNull();
	const root = agentRootScene();
	if (!project || !root || timelineBusy() || editor.renderer.isExportRunning() || rendererDevice.status.state !== "ready") return null;
	return agentReadiness().ready ? { project, root } : null;
}

async function answerExport(source?: Response, transport?: RenderTransport) {
	if (unposted) return await postUnposted();
	const editor = EditorCore.getInstance();
	const projectBeforeRead = editor.project.getActiveOrNull();
	if (!projectBeforeRead || (editor.renderOnly && !source)) return;
	if (editor.renderer.isExportRunning() || rendererDevice.status.state !== "ready") return;
	let raw: unknown = null;
	let response: Response;
	try {
		response = source ?? await readRenderRequest("export", projectBeforeRead.metadata.id, !!exportable(), AbortSignal.timeout(REQUEST_WAIT_MS));
		raw = await response.json();
	} catch {
		return;
	}
	const rev = raw && typeof raw === "object" && typeof (raw as { rev?: unknown }).rev === "string" ? (raw as { rev: string }).rev : null;
	if (!rev || !/^[a-zA-Z0-9_-]{1,100}$/.test(rev)) return;
	const projectId = projectBeforeRead.metadata.id;
	if (typeof (raw as { projectId?: unknown }).projectId === "string" && (raw as { projectId: string }).projectId !== projectId) return; // another project's
	const key = `agent-export-${projectId}`;
	const remember = () => { if (!editor.renderOnly) markAnswered(key, rev); };
	if (!editor.renderOnly && wasAnswered(key, rev)) return;
	const { request: send, signal: jobSignal, release, reportStage } = transport ?? renderTransport(response);
	// A new attempt gets a fresh owner token, even when it runs in the same tab.
	const tab = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `tab-${Date.now()}-${Math.random()}`;
	const identity = { rev, projectId, tab };
	const before = exportable();
	if (!before || before.project.metadata.id !== projectId) {
		if (jobSignal) await sendExportResult({ ...identity, status: "release" }, send);
		return;
	}
	const answer = async (body: Record<string, unknown>) => {
		unposted = { key, rev, body: { ...identity, ...body }, send, signal: jobSignal, release, attempts: 0 };
		await postUnposted();
	};
	const request = parseExportRequest(raw);
	if (typeof request === "string") return await answer({ status: "error", ...(!jobSignal && { preflight: true }), error: request });
	if (!request) return;
	// The size the export writes, also in an error: what was asked for, resolved against the canvas.
	const requested = exportOutputSize({ canvas: before.project.settings.canvasSize, size: request.size });
	const answerSize = { width: requested.width, height: requested.height };
	const reportFailure = ({ cancelled, error, missingMedia }: ExportResult, preflight = false) => {
		if (missingMedia?.length) {
			return answer({
				status: "error",
				...answerSize,
				...(preflight && !jobSignal && { preflight: true }),
				error: `${error} Restore the missing sources, pass this result's missingMedia to window.agent.retryMissingMedia() to reload stored files, then use a new rev. To export without them, send allowMissing:true with a new rev.`,
				missingMedia,
			});
		}
		const detail = cancelled ? "cancelled: the project was closed during the export" : error ?? "export failed";
		return answer({ status: "error", ...answerSize, ...(preflight && !jobSignal && { preflight: true }), error: editor.renderOnly && /graphics|encod|codec|webcodecs/i.test(detail) ? `${detail} Open the project in the editor once and retry.` : detail });
	};
	// The same size the export uses: a scaled MP4 of an odd canvas has even sides, and a size above
	// the canvas must fit the device before the export is claimed.
	const preflight = editor.renderer.checkExport({
		format: request.format, allowMissing: request.allowMissing, includeAudio: request.includeAudio, scene: before.root,
		scenes: editor.scenes.getScenes(), canvasSize: before.project.settings.canvasSize, size: request.size,
	});
	if (preflight) return await reportFailure(preflight, true);
	// The request is taken first (another tab may be exporting it, or it may be answered already, for example
	// before a reload), then the editor is checked again: it may have changed meanwhile.
	const claim = await sendExportResult({ ...identity, status: "exporting", progress: 0 }, send);
	if (claim === "answered") return remember();
	if (claim !== "ok") return;
	const now = exportable();
	if (!now || now.project.metadata.id !== projectId) {
		await sendExportResult({ ...identity, status: "release" }, send);
		return;
	}
	const { project, root } = now;
	const settings = project.settings;
	// The same frame grid a project with that rate uses (29.97 is 30000/1001, not 29970/1000).
	const fps = request.fps ? floatToFrameRate(request.fps) : settings.fps;
	const name = request.name ?? defaultExportName(project.metadata.name);
	const duration = calculateTotalDuration({ tracks: root.tracks }) / TICKS_PER_SECOND;
	const started = Date.now();
	// Progress also renews the claim. A timer covers stages that report no frames and the file upload.
	const claimController = new AbortController();
	const signal = jobSignal ? AbortSignal.any([claimController.signal, jobSignal]) : claimController.signal;
	let latestProgress = 0;
	let lastPost = Date.now();
	let posting: Promise<unknown> | null = null;
	const progress = (value: number, frame?: number, heartbeat = false) => {
		latestProgress = value;
		if (reportStage && frame === undefined) return;
		if (signal.aborted || posting || (!heartbeat && Date.now() - lastPost < 2000)) return;
		lastPost = Date.now();
		posting = sendExportResult({
			...identity, status: "exporting", progress: Math.round(value * 1000) / 1000,
			...(!jobSignal && { renew: true }), ...(reportStage && { frame }),
		}, send)
			.then((sent) => {
				if (sent === "answered" || sent === "claimed") claimController.abort();
			})
			.finally(() => {
				posting = null;
			});
	};
	const heartbeat = jobSignal ? undefined : setInterval(() => progress(latestProgress, undefined, true), 10_000);
	try {
		const toastId = toast.loading(getBrowserTranslator()("agentToast.exporting"), { description: getBrowserTranslator()("agentToast.exportWait") });
		let result: ExportResult;
		try {
			// The export takes the timeline as it is now and stops when the project closes.
			result = await editor.renderer.exportProject({
				options: { format: request.format, quality: request.quality, fps, includeAudio: request.includeAudio, allowMissing: request.allowMissing, sceneId: root.id, size: request.size, bitrate: request.bitrate, loudness: request.loudness },
				onProgress: ({ progress: value, frame }) => progress(value, frame),
				onStage: reportStage,
				signal,
			});
		} catch (error) {
			result = { success: false, error: errorText(error) };
		} finally {
			toast.dismiss(toastId);
		}
		await posting;
		if (signal.aborted) return;
		if (!result.success || !result.buffer) return await reportFailure(result);
		// The server writes the final answer together with the file.
		const output = exportOutputSize({ canvas: settings.canvasSize, size: request.size });
		const done = {
			format: request.format, quality: request.quality, width: output.width, height: output.height,
			sceneId: root.id, includeAudio: request.includeAudio,
			fps: fps.numerator / fps.denominator, duration: Math.round(duration * 1000) / 1000, seconds: Math.round((Date.now() - started) / 100) / 10,
			...(result.video && { video: result.video }),
			...(result.loudness && { loudness: result.loudness }),
		};
		try {
			const query = new URLSearchParams({ ...identity, name, format: request.format, result: JSON.stringify(done) });
			const saved = await send(`/api/agent/export-file?${query}`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: result.buffer, signal });
			const reply = (await saved.json().catch(() => ({}))) as { error?: string; answered?: boolean; claimed?: boolean };
			if (saved.ok || reply.answered) return remember();
			if (signal.aborted || reply.claimed) return;
			return await answer({ status: "error", error: `the file could not be saved: ${reply.error ?? saved.status}` });
		} catch (error) {
			if (signal.aborted) return;
			// If only the reply was lost, the server refuses an error that would replace its final answer.
			return await answer({ status: "error", error: `the file could not be saved: ${errorText(error)}` });
		}
	} finally {
		clearInterval(heartbeat);
		await posting;
	}
}

/** What a kept timeline state carries besides its scenes: project, root, render settings, media names. */
function stateMeta(rootSceneId: string) {
	const project = EditorCore.getInstance().project.getActive();
	const { canvasSize, background, fps } = project.settings;
	return { projectId: project.metadata.id, rootSceneId, settings: { canvasSize, background, fps }, media: mediaNames() };
}

/**
 * Answers `changes-request.json` (what changed since a snapshot, or for a draft) into
 * `changes-result.json`, once per rev and project. Exported for tests.
 */
let changesBusy = false;
export async function pollChanges() {
	const editor = EditorCore.getInstance();
	const project = editor.project.getActiveOrNull();
	const root = agentRootScene();
	if (!project || !root || changesBusy) return;
	changesBusy = true;
	try {
		let request: { rev?: unknown; since?: unknown; draft?: unknown } | null = null;
		try {
			request = await (await fetch("/api/agent/changes-request", { cache: "no-store", headers: renderTabHeaders(project.metadata.id) })).json();
		} catch {
			return;
		}
		if (editor.project.getIsLoading() || timelineBusy() || !request || typeof request.rev !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(request.rev)) return;
		const key = `agent-changes-${project.metadata.id}`;
		if (wasAnswered(key, request.rev)) return;
		// The project read before the request may have been replaced meanwhile: answer for the open one.
		const open = editor.project.getActiveOrNull();
		const openRoot = agentRootScene();
		if (!open || open.metadata.id !== project.metadata.id || !openRoot) return;
		const now = { ...stateMeta(openRoot.id), scenes: editor.scenes.getScenes() };
		const result = changesResult({ ...request, rev: request.rev }, { now, mediaName: mediaNames() });
		if (!result) return; // for another project: left for it
		const post = (body: unknown) => fetch("/api/agent/changes-result", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
		let response = await post(result);
		// Stored: its state becomes a snapshot to chain from.
		if (response.ok && "syncedAt" in result && !("error" in result)) keepAnswerState(now, result.syncedAt);
		// Not stored (too large): answered with the reason instead of being worked out again every poll.
		if (!response.ok) response = await post({ rev: request.rev, projectId: open.metadata.id, error: `the answer could not be stored (${response.status}); ask with a newer since` });
		if (response.ok) markAnswered(key, request.rev);
	} catch (error) {
		console.error("Agent changes failed:", error);
	} finally {
		changesBusy = false;
	}
}

// An agent draft is a list of per-item operations, protecting human edits (see AGENT.md and draft.ts).
// Times are in seconds; inside a compound clip they are relative to its content. The whole draft is one Undo step.
/** Draft results that did not reach the server (it was restarting): posted again before the next draft is read. */
const unpostedDrafts: Record<string, unknown>[] = [];

async function postDraftResult(body: Record<string, unknown>): Promise<boolean> {
	return fetch("/api/agent/applied", {
		method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
	}).then(() => true, () => false);
}

let applying = false;
async function reportDraft(body: Record<string, unknown>): Promise<void> {
	if (!(await postDraftResult(body)) && applying) unpostedDrafts.push(body);
}

/** Picks up draft.json for the open project (every 2 s; exported for tests). */
export async function pollDraft() {
	if (applying) return;
	if (unpostedDrafts.length) {
		applying = true;
		try {
			while (unpostedDrafts.length && (await postDraftResult(unpostedDrafts[0]))) unpostedDrafts.shift();
		} finally {
			applying = false;
		}
		if (unpostedDrafts.length) return;
	}
	const editor = EditorCore.getInstance();
	const project = editor.project.getActiveOrNull();
	if (!project) return;
	if (timelineBusy()) return; // a human is dragging: wait until release
	if (!agentReadiness().ready) return; // media still loading or a save pending: the draft waits
	// The session is taken before the fetch: a project opened while draft.json is read is not the
	// one this poll was for, and the draft is left for the next poll (not marked seen, not refused).
	const session = currentSession();
	const rootSceneId = agentRootScene()?.id ?? null;
	let draft: Draft | null = null;
	try {
		draft = await (await fetch("/api/agent/draft", { cache: "no-store" })).json();
	} catch {
		return;
	}
	if (!draft?.rev || (draft.projectId && draft.projectId !== project.metadata.id)) return;
	if (draftSessionError({ draft, queued: session, now: currentSession() })) return;
	// A root switch can also make the editor unready. Refuse this draft before a later poll can retarget it.
	if (rootSceneId === (agentRootScene()?.id ?? null) && !agentReadiness().ready) return;
	const key = `agent-draft-${project.metadata.id}`;
	// Another poll that ran meanwhile applied a draft, or could not post its result: this one was read before that.
	if (applying || unpostedDrafts.length || wasAnswered(key, draft.rev)) return;
	markAnswered(key, draft.rev);
	applying = true;
	try {
		await applyDraft(draft, { session, rootSceneId });
	} finally {
		applying = false;
	}
}

// Drafts run one at a time, whoever calls applyDraft (the poller or the console).
let draftQueue: Promise<void> = Promise.resolve();

/** Elements an op builds (with compound content), whose icons and assets load before the timeline changes. */
function elementsOf(op: DraftOp): AgentElement[] {
	if (op?.op === "add") return op.element ? [...walkAgentElements([op.element])] : [];
	if (op?.op === "replace") return op.element && typeof op.element === "object" ? [...walkAgentElements([op.element as AgentElement])] : [];
	if (op?.op === "compound") return [...walkAgentElements([...(op.main ?? []), ...(op.overlay ?? []).flatMap((t) => t.elements ?? []), ...(op.audio ?? []), ...(op.elements ?? [])])];
	// The screenshot loads like an add's asset; its highlighters are graphics and need nothing loaded.
	if (op?.op === "evidence") return [evidenceImage(op)];
	// The new file of a replace-media loads like an add's asset (or is a file of the project).
	if (op?.op === "replace-media") return [replacementOf(op)];
	// The frozen frame is read from the clip's own media (below), not loaded as an asset.
	return [];
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const opLabel = (op: DraftOp) => (op?.op === "add" ? { name: op.element?.name } : { agentId: (op as { agent_id?: string })?.agent_id });

/**
 * Applies a draft as one Undo step; drafts run one after another. Every icon and asset (and every
 * `mediaId`) is loaded before the timeline changes, and imported assets stay private (staged) until
 * the draft commits: if anything fails, nothing is applied, the staged imports are deleted (nothing
 * can be using them), and every failure is reported, including files that could not be removed.
 * Once applied, the project is saved before the result is written, so `draft-result.json` with
 * `saved: true` means the change is in project.json on disk.
 */
export function applyDraft(draft: Draft, { session = currentSession(), rootSceneId = agentRootScene()?.id ?? null }: { session?: DraftSession | null; rootSceneId?: string | null } = {}): Promise<void> {
	// A queued draft keeps its project session and root.
	const run = draftQueue.then(() => applyDraftNow(draft, session, rootSceneId));
	draftQueue = run.catch(() => {});
	return run;
}

const usedMediaIds = mediaIdsInScenes;

/** The project's media with banned spans, or null when the server could not say (the draft then goes on unchecked). */
async function loadBannedMedia(projectId: string): Promise<BannedMedia | null> {
	try {
		const response = await fetch(`/api/agent/banned?projectId=${encodeURIComponent(projectId)}`, { cache: "no-store", signal: AbortSignal.timeout(REQUEST_WAIT_MS) });
		if (response.ok) return (await response.json()) as BannedMedia;
	} catch {}
	console.warn("Banned spans could not be read; the draft is not checked against them.");
	return null;
}

/** The project session a draft was queued in: its project id and the project manager's session. */
export type DraftSession = { projectId: string; session: number };

/** The project session open now, or null. */
function currentSession(): DraftSession | null {
	const editor = EditorCore.getInstance();
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	return projectId ? { projectId, session: editor.project.getSession() } : null;
}

/** Why a draft cannot run in the session open now, or null when it can. */
export function draftSessionError({ draft, queued, now }: { draft: Pick<Draft, "projectId">; queued: DraftSession | null; now: DraftSession | null }): string | null {
	if (!queued) return "no project was open when the draft was queued";
	if (!now || now.projectId !== queued.projectId || now.session !== queued.session) return "another project was opened before the draft ran; nothing was applied";
	if (draft.projectId !== undefined && draft.projectId !== null && draft.projectId !== queued.projectId) return `the draft is for project ${String(draft.projectId)}, not the open one; nothing was applied`;
	return null;
}

async function applyDraftNow(draft: Draft, session: DraftSession | null, rootSceneId: string | null) {
	const editor = EditorCore.getInstance();
	const project = editor.project.getActiveOrNull();
	const active = editor.scenes.getActiveSceneOrNull();
	const refused = draftSessionError({ draft, queued: session, now: currentSession() });
	if (refused) {
		const projectId = session?.projectId ?? project?.metadata.id;
		const ops: DraftOp[] = Array.isArray(draft?.ops) ? draft.ops : [];
		toast.error(getBrowserTranslator()("agentToast.notApplied", { name: draft.label ?? draft.rev }), {
			description: localizeErrorDetail(refused, getBrowserTranslator()),
		});
		await reportDraft({ rev: draft.rev, label: draft.label, appliedAt: new Date().toISOString(), projectId, ok: false, applied: false, error: refused, results: ops.map((op) => ({ op: op?.op, ...opLabel(op), ok: false, skipped: true })) });
		return;
	}
	const rootBefore = agentRootScene()?.id;
	if (!project || !active || !rootBefore) return;
	const projectId = project.metadata.id;
	const importSession = { projectId, signal: editor.project.getSessionSignal() };
	const ops: DraftOp[] = Array.isArray(draft?.ops) ? structuredClone(draft.ops) : [];
	const report = (body: Record<string, unknown>) =>
		reportDraft({ rev: draft.rev, label: draft.label, appliedAt: new Date().toISOString(), projectId, ...body });

	// A draft's base must describe the target timeline before anything is imported.
	const snapshot = typeof draft.basedOn === "string" ? snapshotHistory.state(draft.basedOn) : null;
	const base = typeof draft.basedOn === "string" ? snapshotHistory.get(draft.basedOn) : undefined;
	if (draft.basedOn !== undefined && (!snapshot || !base || snapshot.projectId !== projectId || snapshot.rootSceneId !== rootBefore)) {
		const error = typeof draft.basedOn !== "string"
			? "basedOn must be the syncedAt string of a snapshot"
			: !snapshot || !base
				? "basedOn is unknown (the editor reloaded or the snapshot is too old); re-read the snapshot and resend"
				: "basedOn belongs to a different project or root scene; re-read the snapshot and resend";
		const results = ops.map((op) => ({ op: op?.op, ...opLabel(op), ...(op && "match" in op && op.match !== undefined ? { match: op.match } : {}), ok: false, stale: true, error }));
		toast.error(getBrowserTranslator()("agentToast.notApplied", { name: draft.label ?? draft.rev }), {
			description: localizeErrorDetail(error, getBrowserTranslator()),
		});
		await report({ sceneId: rootBefore, ok: false, applied: false, stale: true, error, results });
		return;
	}
	if (rootBefore !== rootSceneId) {
		const error = "another scene was opened before the draft ran; nothing was applied, resend";
		await report({ sceneId: rootBefore, ok: false, applied: false, error, results: ops.map((op) => ({ op: op?.op, ...opLabel(op), ok: false, skipped: true })) });
		return;
	}

	// Load icons and assets first (async), then change the timeline at once.
	const media = new Map<AgentElement, LoadedMedia>();
	const byPath = new Map<string, Promise<LoadedMedia>>();
	let presets: ReturnType<typeof loadTextPresets> | undefined;
	// Every import attempted, recorded before anything is written (also those whose save failed).
	const staged: string[] = [];
	const failures: (string | undefined)[] = [];
	// Element trees are walked once, before anything is imported: a malformed tree (e.g. a null element
	// inside a compound) fails its op instead of throwing after assets were staged.
	const opElements = ops.map((op): AgentElement[] | Error => {
		try {
			return elementsOf(op);
		} catch (error) {
			return error instanceof Error ? error : new Error(String(error));
		}
	});
	const elementsOfOp = (i: number): AgentElement[] => {
		const elements = opElements[i];
		return elements instanceof Error ? [] : elements;
	};
	// A file used several times is imported once: words given on any of its references go with it.
	const wordsByAsset = new Map<string, unknown>();
	for (const walked of opElements) {
		if (walked instanceof Error) continue;
		for (const e of walked) {
			if (e?.asset && typeof e.asset !== "string" && e.asset.words !== undefined && !wordsByAsset.has(assetKey(e.asset))) wordsByAsset.set(assetKey(e.asset), e.asset.words);
		}
	}
	// `words` ops are stored before the timeline changes (then a draft never reports words it could not
	// store); a draft that does not apply puts the previous words back.
	const previousWords = new Map<string, SourceWord[] | undefined>();
	/** Puts back the words of every media whose words this draft stored; what could not be put back. */
	const restoreWords = async () => {
		const failed: { id: string; error: string }[] = [];
		for (const [id, words] of previousWords) {
			try {
				await storageService.setMediaWords({ projectId, id, words });
			} catch (error) {
				failed.push({ id: `words:${id}`, error: errorText(error) });
			}
		}
		return failed;
	};
	for (const [i, op] of ops.entries()) {
		// The media of another project is not what the next ops are about (the draft is refused below).
		if (draftSessionError({ draft, queued: session, now: currentSession() })) break;
		const errors: string[] = [];
		const walked = opElements[i];
		if (walked instanceof Error) {
			failures[i] = `invalid elements: ${walked.message}`;
			continue;
		}
		if (op.op === "words") {
			const target = editor.media.getAssets().find((asset) => asset.id === op.mediaId);
			const words = parseSourceWords(op.words);
			if (!target) failures[i] = `media not in project: ${String(op.mediaId)}`;
			else if (!words) failures[i] = "words must be a list of {text, start, end} in seconds";
			else {
				const before = previousWords.has(target.id) ? previousWords.get(target.id) : target.words;
				try {
					await storageService.setMediaWords({ projectId, id: target.id, words });
					// Only words that were stored are put back.
					if (!previousWords.has(target.id)) previousWords.set(target.id, before);
				} catch (error) {
					failures[i] = `words not stored: ${errorText(error)}`;
				}
			}
			continue;
		}
		if (op.op === "freeze") {
			// The frame at `at` is read and imported (staged) like an asset. A match or moment that does not
			// work is left to the op itself, which then fails alone (unless the draft is atomic).
			const found = resolveMatch(editor.scenes.getScenes(), rootBefore, op.match);
			const clip = "hit" in found && found.hit.sceneId === rootBefore && found.hit.element.type === "video" ? found.hit.element : null;
			let point: ReturnType<typeof freezePoint> | null = null;
			try {
				if (clip) point = freezePoint({ op, clip, fps: project.settings.fps });
			} catch {}
			if (!clip || !point) continue;
			try {
				const source = editor.media.getAssets().find(({ id }) => id === clip.mediaId);
				if (!source?.file) throw new Error("the clip's media is not loaded");
				const png = await readFrameImage({ file: source.file, time: point.sourceSeconds });
				const name = stillFileName(clip.name, point.sourceSeconds);
				const imported = await editor.media.importFile({ session: importSession, file: new File([png], name, { type: "image/png" }), ratchetFps: false, stagedIds: staged });
				if (!imported) throw new Error("the frame could not be saved");
				const still = freezeStill(op);
				still.sourceSeconds = point.sourceSeconds;
				media.set(still, { id: imported.id, type: "image", width: imported.width, height: imported.height });
			} catch (error) {
				failures[i] = `freeze: ${errorText(error)}`;
			}
			continue;
		}
		if (op.op === "set" && op.caption?.preset) {
			try {
				op.caption = resolveCaptionPreset(op.caption, await (presets ??= loadTextPresets()));
			} catch (error) {
				errors.push(`caption: ${errorText(error)}`);
			}
		}
		for (const e of walked) {
			if (!e || typeof e !== "object") {
				errors.push("an element is not an object");
				continue;
			}
			try {
				if (e.caption?.preset) e.caption = resolveCaptionPreset(e.caption, await (presets ??= loadTextPresets()));
				if (e.icon) e.icon = { ...e.icon, svg: await loadIcon(e.icon.name) };
				if (e.mediaId !== undefined) {
					if (typeof e.mediaId !== "string") throw new Error("mediaId must be a string");
					media.set(e, existingAgentMedia(e));
				} else if (e.asset && typeof e.asset !== "string") {
					const asset = e.asset;
					const key = assetKey(asset);
					const withWords = wordsByAsset.has(key) ? { ...asset, words: wordsByAsset.get(key) as SourceWord[] } : asset;
					if (!byPath.has(key)) byPath.set(key, loadAgentAsset({ session: importSession, asset: withWords, stagedIds: staged }));
					media.set(e, await byPath.get(key)!);
				}
			} catch (error) {
				errors.push(`${e.agent_id ?? e.name}: ${errorText(error)}`);
			}
		}
		if (errors.length) failures[i] = errors.join("; ");
	}
	/**
	 * Removes staged imports (all, or those `keep` does not need) and reports what could not be removed.
	 * Without `keep` the draft does not apply: stored words are put back too.
	 */
	const discard = async (keep?: Set<string>) => {
		const wordsFailed = keep ? [] : await restoreWords();
		const drop = staged.filter((id) => !keep?.has(id));
		if (drop.length === 0 && wordsFailed.length === 0) return null;
		const cleanup = drop.length ? await editor.media.discardStagedMediaAssets({ ids: drop }) : { removed: [], failed: [] };
		// Words that could not be put back count as not rolled back, like files that could not be removed.
		return { ...cleanup, failed: [...cleanup.failed, ...wordsFailed] };
	};
	const cleanupNote = (cleanup: Awaited<ReturnType<typeof discard>>) => {
		const files = cleanup?.failed.filter((entry) => !entry.id.startsWith("words:")).length ?? 0;
		const words = (cleanup?.failed.length ?? 0) - files;
		return [
			files ? `; ${files} imported ${files === 1 ? "file" : "files"} could not be removed from storage` : "",
			words ? `; the words of ${words} ${words === 1 ? "media file" : "media files"} could not be put back` : "",
		].join("");
	};
	// Media whose files have banned spans (asset facts), read once the draft's own imports are stored.
	const bannedMedia = await loadBannedMedia(projectId);
	// The user started dragging while assets loaded: committing now would cancel the drag, so the draft
	// waits for the release (at most a minute).
	if (timelineBusy() && !(await whenPreviewEnds({ timeoutMs: 60000 }))) {
		const cleanup = await discard();
		await report({ ok: false, applied: false, error: "the user kept dragging on the timeline; nothing was applied, resend" + cleanupNote(cleanup), rolledBack: !cleanup?.failed.length, ...(cleanup ? { cleanup } : {}), results: ops.map((op) => ({ op: op?.op, ...opLabel(op), ok: false, skipped: true })) });
		return;
	}
	// Loading (for example a slow URL section) took a while. If another project is open now, its timeline
	// is not the one this draft was made for, and the staged imports belong to the first project: stop here.
	if (draftSessionError({ draft, queued: session, now: currentSession() })) {
		const cleanup = await discard();
		await report({ ok: false, applied: false, error: "another project was opened while the draft's assets were loading; nothing was applied" + cleanupNote(cleanup), rolledBack: !cleanup?.failed.length, ...(cleanup ? { cleanup } : {}), results: ops.map((op) => ({ op: op?.op, ...opLabel(op), ok: false, skipped: true })) });
		return;
	}
	const root = agentRootScene();
	// Another root scene was opened while the draft loaded or waited: its ops were meant for the first one.
	if (root && root.id !== rootBefore) {
		const cleanup = await discard();
		await report({ ok: false, applied: false, error: "another scene was opened before the draft applied; nothing was applied, resend" + cleanupNote(cleanup), rolledBack: !cleanup?.failed.length, ...(cleanup ? { cleanup } : {}), results: ops.map((op) => ({ op: op?.op, ...opLabel(op), ok: false, skipped: true })) });
		return;
	}
	if (failures.some(Boolean) || !root) {
		const cleanup = await discard();
		// The ops whose assets failed come first in the error, so the cause is the first thing an agent reads.
		const failedAssets = assetFailureReport(ops.map((op) => ({ op: op?.op, ...opLabel(op) })), failures);
		const count = failedAssets.failed;
		const results = failedAssets.results;
		const error = (root ? failedAssets.error : "no scene") + cleanupNote(cleanup);
		toast.error(getBrowserTranslator()("agentToast.notApplied", { name: draft.label ?? draft.rev }), {
			description: [root ? getBrowserTranslator()("agentToast.assetsFailed", { count }) : getBrowserTranslator()("agentToast.noScene"), cleanup?.failed.length ? getBrowserTranslator()("agentToast.cleanupFailed") : null].filter(Boolean).join(" "),
		});
		await report({ ...(root ? { sceneId: root.id } : {}), ok: false, applied: false, error, rolledBack: !cleanup?.failed.length, ...(cleanup ? { cleanup } : {}), results });
		return;
	}


	const loadedWords = new Map<string, SourceWord[]>();
	for (const loaded of media.values()) if (loaded.words) loadedWords.set(loaded.id, loaded.words);
	// Read the scenes after loading: the human may have edited meanwhile.
	const before = editor.scenes.getScenes();
	const openScene = editor.scenes.getActiveScene();
	const outcome = computeAgentDraft({
		scenes: before, rootSceneId: root.id, ops, mediaFor: (e) => media.get(e), atomic: draft.atomic === true, onConflict: draft.onConflict,
		sizeOf: (mediaId) => {
			const asset = editor.media.getAssets().find(({ id }) => id === mediaId);
			return asset?.width && asset.height ? { width: asset.width, height: asset.height } : undefined;
		},
		canvas: project.settings.canvasSize, fps: project.settings.fps, ripple: editor.command.isRippleEnabled, base,
		// Also the words of media this draft imports (a later set can cut by them).
		wordsOf: ((project) => (id: string) => loadedWords.get(id) ?? project(id))(mediaWords()),
		bannedOf: bannedMedia ? (id) => bannedMedia[id] : undefined,
	});
	// The open scene stays open unless the draft removed the compound being edited: then the root opens.
	const openAfter = getReachableScenes(outcome.scenes, root.id).some((scene) => scene.id === openScene.id) ? openScene.id : root.id;
	// Select changed or added items so they are visible on the timeline (inside history, so redo selects them again).
	const selection = selectionInScene(outcome.scenes, openAfter, outcome.touched);
	let error: string | null = outcome.applied ? null : "an op of this atomic draft failed; nothing was applied";
	// Every op failed (for example all were stale): nothing changed, so nothing is applied or saved.
	const stale = outcome.results.some((result) => result?.stale === true);
	if (!error && outcome.results.length > 0 && !outcome.results.some((result) => result?.ok)) {
		error = stale ? "every op was stale; nothing was applied (re-read the snapshot and resend)" : "no op could be applied; nothing was applied";
	}
	// Media reused by `mediaId` must still be in the project (the human may have deleted it while assets loaded).
	const present = new Set(editor.media.getAssets().map((asset) => asset.id));
	const gone = [...media.entries()].filter(([e, loaded]) => e.mediaId !== undefined && !present.has(loaded.id)).map(([e]) => e.mediaId);
	if (!error && gone.length) error = `media no longer in the project: ${gone.join(", ")}; nothing was applied`;
	// Staged imports the result uses; the others (only used by failed ops) are removed.
	const used = usedMediaIds(outcome.scenes);
	const publish = staged.filter((id) => used.has(id));
	let saveSession: SaveSession | null = null;
	let revision = 0;
	let written: Promise<TProject | null> = Promise.resolve(null);
	if (!error) {
		try {
			const command = new AgentDraftCommand({ before, after: outcome.scenes, selection, openBefore: openScene.id, openAfter, wrap: (action) => (editLogger ? editLogger.agent(action) : action()) });
			// Published in the same task as the commit (no await in between), so nothing else can
			// pick them up first, and the timeline never shows clips without their media.
			editor.media.publishStagedMediaAssets({ ids: publish });
			try {
				if (command.getChangedSceneIds().length) editor.command.asAgent(() => editor.command.execute({ command }));
				// What the draft changed, for changes and before/after frames (`{draft: rev}`).
				draftHistory.record(draft.rev, { ...stateMeta(root.id), scenes: before }, { ...stateMeta(root.id), scenes: editor.scenes.getScenes() });
			} catch (e) {
				editor.media.unpublishMediaAssets({ projectId, ids: publish });
				throw e;
			}
			// Same task as the commit: the open session is the draft's project (checked above), and the
			// revision counts the commit even when saving cannot start yet.
			const current = editor.save.getCurrent();
			saveSession = current?.projectId === projectId && current.session === session?.session ? current : null;
			revision = saveSession?.markDirty({ force: true }) ?? 0;
			// Waited for from here: a write that lands while the cleanup below runs still counts.
			if (saveSession) written = saveSession.whenSaved(revision);
		} catch (e) {
			error = errorText(e);
		}
	}
	if (error) {
		const cleanup = await discard();
		const t = getBrowserTranslator();
		const description = getDraftRejectionDescription({ error, stale, cleanupFailed: Boolean(cleanup?.failed.length) }, t);
		toast.error(t("agentToast.notApplied", { name: draft.label ?? draft.rev }), { description });
		await report({ sceneId: root.id, ok: false, applied: false, ...(stale ? { stale: true } : {}), error: error + cleanupNote(cleanup), rolledBack: !cleanup?.failed.length, ...(cleanup ? { cleanup } : {}), results: outcome.results });
		return;
	}
	// Words the draft set (already stored) are the media's words in the editor from now on.
	for (const [mediaId, words] of outcome.words) editor.media.setMediaWords({ id: mediaId, words });
	const cleanup = await discard(new Set(publish));

	// Report where `url` and `sfx` assets were saved and their sources (for credits and reuse as `path`).
	for (const [i, op] of ops.entries()) {
		const retrieved = elementsOfOp(i).flatMap((e) => media.get(e)?.retrieved ?? []);
		const sfx = elementsOfOp(i).flatMap((e) => media.get(e)?.sfx ?? []);
		const music = elementsOfOp(i).flatMap((e) => media.get(e)?.music ?? []);
		if (outcome.results[i] && (retrieved.length || sfx.length || music.length)) {
			outcome.results[i] = { ...outcome.results[i], ...(retrieved.length ? { retrieved } : {}), ...(sfx.length ? { sfx } : {}), ...(music.length ? { music } : {}) };
		}
	}

	// The result is written once the change is on disk: a write of the draft's own project (its save
	// session) that contains the commit. A session is per opened project, so a project opened meanwhile
	// can neither make this look saved nor take its write.
	if (!saveSession) {
		await report({ sceneId: root.id, applied: true, saved: false, saveError: "no save session for the project", ...(cleanup ? { cleanup } : {}), results: outcome.results });
		return;
	}
	const ownSession: SaveSession = saveSession;
	// Promoted once a write that contains the commit is on disk, also if that is a later retry: before
	// that, another tab loading the project would see media its saved timeline does not use yet.
	// Only imports the written timeline uses: one undone before the write stays staged.
	const promotion = written.then(async (project) => {
		if (!project || publish.length === 0) return;
		const inUse = usedMediaIds(project.scenes ?? []);
		const ids = publish.filter((id) => inUse.has(id));
		if (ids.length === 0) return;
		const promoteError = await editor.media.promotePublishedMediaAssets({ projectId, ids });
		if (promoteError) console.warn("Staged media not promoted (they still load because the timeline uses them):", promoteError);
	});
	const saved = await ownSession.settle(revision);
	if (saved) await promotion;
	const failed = outcome.results.filter((r) => !r?.ok).length;
	const description = failed
		? getBrowserTranslator()("agentToast.partialSummary", { count: outcome.results.length - failed, failed })
		: getBrowserTranslator()("agentToast.appliedSummary", { count: outcome.results.length });
	const saveError = saved ? null : (ownSession.lastError ?? (!editor.save.isRunning() ? "saving is off" : ownSession.isLoading() ? "the project is still loading" : editor.save.getCurrent() === ownSession ? "save did not finish" : "save did not finish; it is retried in the background"));
	if (!saved) toast.error(getBrowserTranslator()("agentToast.notSaved", { name: draft.label ?? draft.rev }), { description: saveError ? localizeErrorDetail(saveError, getBrowserTranslator()) : undefined });
	else if (failed) toast.warning(getBrowserTranslator()("agentToast.partlyApplied", { name: draft.label ?? draft.rev }), { description });
	else toast(getBrowserTranslator()("agentToast.applied", { name: draft.label ?? draft.rev }), { description });
	await report({ sceneId: root.id, applied: true, saved, savedAt: ownSession.savedAt?.toISOString() ?? null, ...(saved ? {} : { saveError }), ...(cleanup ? { cleanup } : {}), results: outcome.results });
}
