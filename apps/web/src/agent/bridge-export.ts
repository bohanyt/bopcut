// Agent exports: answers `export-request.json` from the open editor (or a hidden render tab) and
// posts progress, errors and the file.
import { getBrowserTranslator } from "@/i18n/browser";
import { beginPageWork } from "@/core/page-work";
import { markAnswered, wasAnswered } from "./answered";
import { defaultExportName, parseExportRequest } from "./export";
import { type ExportResult, exportOutputSize, exportStageText, keptPercent } from "@/export";
import { releaseExportFile } from "@/export/output-file";
import { gifSourceSize } from "@/export/gif";
import { emptyStart } from "@/export/empty-start";
import { exportPart } from "@/export/range";
import type { TCanvasSize } from "@/project/types";
import type { MediaLoadFailure } from "@/media/types";
import { EditorCore } from "@/core";
import { mediaIdsInScenes } from "@/core/managers/media-manager";
import { calculateTotalDuration } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { rendererDevice } from "@/services/renderer/renderer-device";
import { toast } from "sonner";
import { dismissToast } from "@/utils/toast";
import { floatToFrameRate } from "@/fps/utils";
import { type RenderFetch, type RenderTransport, readRenderRequest, renderTransport } from "./render-transport";
import { REQUEST_WAIT_MS, agentReadiness, agentRootScene, errorText, timelineBusy } from "./bridge-core";
import { readWhenEditEnds } from "./edit-wait";
import { mixCanvas } from "@/timeline/mixes";
import { getUserScenes } from "@/timeline/compound";
import type { TScene } from "@/timeline/types";
import { getReachableScenes } from "./scene-graph";

/** Looks at the project folder first (a file gone since it was read is missing then), then reads the missing media again. */
export async function retryMissingMedia(failures?: MediaLoadFailure[]): Promise<MediaLoadFailure[]> {
	const editor = EditorCore.getInstance();
	const project = editor.project.getActiveOrNull();
	if (!project) return [];
	const projectId = project.metadata.id;
	await editor.media.checkStoredMedia({ projectId });
	return editor.media.retryMissingMedia({ projectId, failures });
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
	if (readAgain) {
		readAgain = false;
		await pollExport();
	}
}

let exporting = false;
let readAgain = false;

/**
 * Graphics started, were lost or came back: the pending export is read again, to take it or to say why
 * it waits. During a read, once that read ends (a timed read during one is not repeated).
 */
export function exportGraphicsChanged() {
	if (exporting) readAgain = true;
	else void pollExport();
}
/** An error answer not posted yet (the server did not answer): posted again on the next poll. */
let unposted: {
	key: string; rev: string; body: Record<string, unknown>; send: RenderFetch;
	signal?: AbortSignal; release?: () => void; attempts: number;
} | null = null;

/** Someone uses the preview meanwhile (told with each progress): an export in the hidden browser makes room for it. */
let previewInUse = false;

/** Posts progress or an error; says whether it was written, or the request was answered or taken by another tab. */
async function sendExportResult(body: Record<string, unknown>, send: RenderFetch, scoped = false): Promise<"ok" | "answered" | "claimed" | "failed"> {
	try {
		const response = await send("/api/agent/export-result", {
			method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(REQUEST_WAIT_MS),
		});
		if (response.ok) {
			previewInUse = body.status === "exporting" && ((await response.json().catch(() => ({}))) as { previewInUse?: boolean }).previewInUse === true;
			return "ok";
		}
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

function graphicsWaitMessage(status: typeof rendererDevice.status): string {
	if (status.state === "unavailable") {
		return `The editor's graphics are unavailable: ${status.detail} Choose Retry graphics in the editor, or reload it. The request waits until a tab with graphics takes it.`;
	}
	if (status.state === "recovering") return "The editor's graphics device was lost and is being restored. The export starts when it is ready.";
	return "The editor's graphics are starting. The export starts when they are ready.";
}

/** The tab this page's notes come from (a claim's tab is new at each attempt; a note's stays the page's). */
const noteTab = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `tab-${Date.now()}-${Math.random()}`;

/**
 * Tells the asker of a pending export why it waits: this tab's graphics are starting, being restored or
 * unavailable. The note takes no claim and is no answer: a tab with graphics takes the request as
 * before, and its claim replaces the note. Posted at each read without graphics (a claim may have
 * replaced it since, and been released); the server writes it only when it changes.
 */
async function noteGraphicsWait({ key, identity, send }: {
	key: string; identity: { rev: string; projectId: string; tab: string }; send: RenderFetch;
}) {
	const status = rendererDevice.status;
	const graphics = status.state === "idle" ? "starting" : status.state;
	const sent = await sendExportResult({ ...identity, tab: noteTab, status: "waiting", graphics, message: graphicsWaitMessage(status) }, send);
	if (sent === "answered" && !EditorCore.getInstance().renderOnly) markAnswered(key, identity.rev);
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
	const sessionBeforeRead = editor.project.getSession();
	if (!projectBeforeRead || (editor.renderOnly && !source)) return;
	// Without graphics the editor still reads the request, to tell its asker why it waits; a render
	// job's page (`source`) was opened for that job and does not.
	if (editor.renderer.isExportRunning() || (source && rendererDevice.status.state !== "ready")) return;
	let raw: unknown = null;
	let response: Response;
	try {
		// An unfinished edit (a field being typed in, a drag) holds this tab up: the server hears it, and
		// the request is read again once the edit has ended and is saved (agent/edit-wait.ts).
		const editing = !source && !editor.renderOnly && timelineBusy();
		if (editing) readWhenEditEnds({ kind: "export", held: () => timelineBusy() || !agentReadiness().ready, read: () => void pollExport() });
		response = source ?? await readRenderRequest("export", projectBeforeRead.metadata.id, !!exportable(), AbortSignal.timeout(REQUEST_WAIT_MS), editing);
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
	if (rendererDevice.status.state !== "ready") {
		// A render job is only handed to a tab with graphics; this one lets go of it, if it had one.
		if (jobSignal) return await sendExportResult({ ...identity, status: "release" }, send).then(() => {});
		// The project the request was read for is still open (not another one, nor it reopened).
		if (editor.project.getSession() !== sessionBeforeRead) return;
		return await noteGraphicsWait({ key, identity, send });
	}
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
	// The Mix the request names, else the root timeline.
	const target = (root: TScene) => request.sceneId === undefined ? root
		: getUserScenes({ scenes: editor.scenes.getScenes() }).find(({ id }) => id === request.sceneId) ?? null;
	const first = target(before.root);
	if (!first) return await answer({ status: "error", ...(!jobSignal && { preflight: true }), error: `no scene ${request.sceneId} in this project (list_mixes lists them)` });
	// The size the export writes, also in an error: what was asked for, resolved against the canvas (a GIF's from its width).
	const sizeFor = (canvas: TCanvasSize) => request.gif ? gifSourceSize(canvas, request.gif.width) : request.size;
	const firstCanvas = mixCanvas(first, before.project.settings.canvasSize);
	const requested = exportOutputSize({ canvas: firstCanvas, size: sizeFor(firstCanvas) });
	const answerSize = request.format === "wav" ? {} : { width: requested.width, height: requested.height };
	// The part of the timeline to make, in ticks.
	const ticks = (seconds: number | undefined) => seconds === undefined ? undefined : Math.round(seconds * TICKS_PER_SECOND);
	const range = request.start === undefined && request.end === undefined ? undefined : { start: ticks(request.start), end: ticks(request.end) };
	const partOf = (scene: TScene) => {
		const total = calculateTotalDuration({ tracks: scene.tracks });
		const part = exportPart({ range, total, fps: before.project.settings.fps });
		return { part, total: total / TICKS_PER_SECOND, start: 0, end: total, ...(part && part !== "empty" ? part : {}) };
	};
	const firstPart = partOf(first);
	if (firstPart.part === "empty" && firstPart.total > 0) {
		return await answer({ status: "error", ...(!jobSignal && { preflight: true }), error: `start and end leave no frame of the timeline, which is ${Math.round(firstPart.total * 1000) / 1000} s long` });
	}
	const reportFailure = ({ cancelled, error, missingMedia, issue, kept }: ExportResult, preflight = false) => {
		const percent = keptPercent({ kept });
		const again = percent === undefined ? {} : { kept: percent, continues: `${percent}% of the video is kept: the same export again goes on from there.` };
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
		// Graphics or encoder trouble in the hidden page may not happen in the editor. A missing encoder names its own way out.
		const hint = editor.renderOnly && issue?.kind !== "encoderUnsupported" && /graphics|encod|codec|webcodecs/i.test(detail);
		return answer({ status: "error", ...answerSize, ...again, ...(preflight && !jobSignal && { preflight: true }), error: hint ? `${detail} Open the project in the editor once and retry.` : detail });
	};
	// The same size the export uses: a scaled MP4 of an odd canvas has even sides, and a size above
	// the canvas must fit the device before the export is claimed.
	const preflight = editor.renderer.checkExport({
		format: request.format, allowMissing: request.allowMissing, includeAudio: request.includeAudio, scene: first,
		scenes: editor.scenes.getScenes(), canvasSize: firstCanvas, size: sizeFor(firstCanvas),
		rangeStart: firstPart.start, duration: firstPart.end,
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
	const { project } = now;
	const root = target(now.root);
	if (!root) {
		await answer({ status: "error", error: `no scene ${request.sceneId} in this project (list_mixes lists them)` });
		return;
	}
	const settings = project.settings;
	// The same frame grid a project with that rate uses (29.97 is 30000/1001, not 29970/1000).
	const fps = request.gif ? { numerator: request.gif.fps, denominator: 1 } : request.fps ? floatToFrameRate(request.fps) : settings.fps;
	const name = request.name ?? defaultExportName(project.metadata.name);
	const made = partOf(root);
	const seconds = (time: number) => Math.round((time / TICKS_PER_SECOND) * 1000) / 1000;
	// Online videos whose full quality was not in yet as the export began (it is never put in during one).
	const used = mediaIdsInScenes(getReachableScenes(editor.scenes.getScenes(), root.id));
	const lightMedia = editor.media.getAssets().filter(({ id, light }) => light && used.has(id)).map((asset) => asset.name);
	// A video that opens on nothing is said in the answer; a start that was asked for is meant.
	const empty = request.format === "wav" || request.start !== undefined ? null
		: emptyStart({ scene: root, scenes: editor.scenes.getScenes(), assets: editor.media.getAssets(), fps: settings.fps });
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
	let exported: Blob | undefined;
	try {
		const toastId = toast.loading(getBrowserTranslator()("agentToast.exporting"), { description: getBrowserTranslator()("agentToast.exportWait") });
		let result: ExportResult;
		// Closing the tab asks first while this renders (see page-work); a hidden renderer has no one to ask.
		const endWork = editor.renderOnly ? () => {} : beginPageWork();
		try {
			// The export takes the timeline as it is now and stops when the project closes.
			result = await editor.renderer.exportProject({
				saved: true,
				options: { format: request.format, quality: request.quality, fps, includeAudio: request.includeAudio, allowMissing: request.allowMissing, sceneId: root.id, size: request.size, bitrate: request.bitrate, loudness: request.loudness, ...(range && { range }), ...(request.gif && { gif: request.gif }), ...(request.pace && { pace: request.pace }) },
				onProgress: ({ progress: value, frame }) => progress(value, frame),
				onStage: reportStage && ((stage) => reportStage(exportStageText(stage))),
				makeRoom: editor.renderOnly ? () => previewInUse : undefined,
				signal,
			});
		} catch (error) {
			result = { success: false, error: errorText(error) };
		} finally {
			endWork();
			// An export already running answers at once, before the loading toast is even added.
			dismissToast(toastId);
		}
		exported = result.file;
		await posting;
		if (signal.aborted) return;
		// This browser lacks the video encoder: the server's hidden browser (an installed Chrome or Edge)
		// takes the job instead. A hidden page has no one to hand it to, so it answers the error.
		if (result.issue?.kind === "encoderUnsupported" && jobSignal && !editor.renderOnly) {
			await sendExportResult({ ...identity, status: "release" }, send);
			return;
		}
		if (!result.success || !exported) return await reportFailure(result);
		// The server writes the final answer together with the file.
		const rootCanvas = mixCanvas(root, settings.canvasSize);
		const output = exportOutputSize({ canvas: rootCanvas, size: sizeFor(rootCanvas) });
		const done = {
			format: request.format,
			...(request.format !== "wav" && { quality: request.quality, width: output.width, height: output.height, fps: fps.numerator / fps.denominator }),
			sceneId: root.id, includeAudio: request.includeAudio,
			duration: seconds(made.end - made.start), ...(made.part && { range: { from: seconds(made.start), to: seconds(made.end) } }), seconds: Math.round((Date.now() - started) / 100) / 10,
			...(result.video && { video: result.video }),
			...(result.loudness && { loudness: result.loudness }),
			...(request.gif && { gif: request.gif }),
			...(lightMedia.length > 0 && { lightMedia }),
			...(empty && empty.end < made.end && { emptyStart: seconds(empty.end) }),
			// The server writes the subtitle file from the saved timeline, beside the video.
			...(request.subtitles && { subtitles: request.subtitles }),
		};
		try {
			const query = new URLSearchParams({ ...identity, name, format: request.format, result: JSON.stringify(done) });
			const saved = await send(`/api/agent/export-file?${query}`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: exported, signal });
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
		// The server has the video (or it is not wanted): its file in browser storage goes.
		releaseExportFile({ file: exported });
		await posting;
	}
}

/** An export is running or its answer is waiting to be posted. */
export function isExportBusy(): boolean {
	return exporting || unposted !== null;
}
