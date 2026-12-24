import { EditorCore } from "@/core";
import { calculateTotalDuration, type CompoundElement, type TimelineElement } from "@/timeline";
import { lastFrameMediaTime, mediaTimeFromSeconds, TICKS_PER_SECOND } from "@/wasm";
import type { MediaLoadFailure } from "@/media/types";
import { getRendererLimits, isGraphicsInitializing, rendererDevice } from "@/services/renderer/renderer-device";
import { fitSurfaceSize } from "@/services/renderer/scale";
import { getRootScene } from "./scene-graph";
import { isForOtherProject, parseStateRef, resolveState, type TimelineState } from "./history";
import { markAnswered, wasAnswered } from "./answered";
import { readRenderRequest, renderTransport, reportEditInProgress, type RenderFetch, type RenderTransport } from "./render-transport";
import { readWhenEditEnds } from "./edit-wait";
import { areaError, type FrameArea, MAX_FRAMES, pictureKindError } from "./render-input";
import { noteId } from "./notes";
import type { BookmarkBox } from "@/timeline/bookmarks/area";
import { generateUUID } from "@/utils/id";
import { waitAtMost, waitWithAbort } from "@/utils/abort";
import { FONT_WAIT_MS, loadFonts } from "@/fonts/google-fonts";
import { getElementFonts } from "@/timeline/element-utils";
import { mixCanvas, sceneCanvas } from "@/timeline/mixes";
import { getUserScenes } from "@/timeline/compound";
import type { FrameSettings } from "@/project/types";
import { elementMediaIds } from "@/timeline/element-media";
import { tracksHeard, tracksShownBy } from "@/multicam/angles";
import { angleViews, drawAngleSheet } from "./angle-sheet";

export { MAX_FRAMES } from "./render-input";

/**
 * The timeline states a frames request renders: `state` (default: the timeline now) and, with `compare`,
 * a second state at the same times (before/after pairs). A message when a state is unknown or malformed.
 */
export function framesStates(request: { state?: unknown; compare?: unknown }, projectId: string): { state: TimelineState | null; compare: TimelineState | null } | string {
	const pick = (value: unknown, name: string): TimelineState | null | string => {
		if (value === undefined) return null;
		const ref = parseStateRef(value);
		if (!ref) return `${name} must be {syncedAt} or {draft, side: "before"|"after"}`;
		return resolveState(ref, projectId);
	};
	const state = pick(request.state, "state");
	if (typeof state === "string") return state;
	const compare = pick(request.compare, "compare");
	if (typeof compare === "string") return compare;
	return { state, compare };
}

let busy = false;
let refusedMissing: string | null = null;
type PendingCancellation = { rev: string; projectId: string; key: string; send: RenderFetch; attempt?: string };
let pendingCancellation: PendingCancellation | null = null;
/** A frame request is being answered, or a cancellation waits to be posted: keep reading every 2 s. */
export const isFramesWorkPending = () => busy || pendingCancellation !== null;

/**
 * Posts the answer. `attempt` names this tab's try at the request: the server keeps its pictures apart
 * until this answer lists them, and removes them when it doesn't (agent/frames-server.ts).
 */
function postFramesResult({ rev, projectId, send, attempt }: { rev: string; projectId: string; send: RenderFetch; attempt?: string }, body: Record<string, unknown>) {
	return send("/api/agent/frames-result", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rev, projectId, ...body, ...(attempt && { attempt }) }) });
}

async function postCancellation(cancellation: PendingCancellation) {
	const response = await postFramesResult(cancellation, { files: [], error: "cancelled: the project session changed during the frame request" });
	if (response.ok) {
		markAnswered(cancellation.key, cancellation.rev);
		pendingCancellation = null;
	}
}

/**
 * A frame request came while an edit is unfinished in this tab (a field being typed in, a drag): a
 * frame taken now would show a half-made change that no snapshot has. The server hears that the tab
 * is held up, and the request is read again once the edit has ended and is saved (agent/edit-wait.ts).
 */
function waitForEdit({ readiness, projectId }: { readiness: Parameters<typeof pollFrames>[0]; projectId: string }) {
	void reportEditInProgress(projectId).then((response) => response.body?.cancel(), () => undefined);
	const editor = EditorCore.getInstance();
	readWhenEditEnds({
		kind: "frames",
		held: () => editor.timeline.isPreviewActive() || !readiness().ready,
		read: () => void pollFrames(readiness),
	});
}

/** Reads and renders a frame request against one project session and a fixed timeline for each pass. */
export async function pollFrames(readiness: () => { ready: boolean; missingMedia: MediaLoadFailure[] }, source?: Response, transport?: RenderTransport) {
	const editor = EditorCore.getInstance();
	const before = editor.project.getActiveOrNull();
	if (busy || (editor.renderOnly && !source)) return;
	if (!pendingCancellation && (!before || isGraphicsInitializing() || !readiness().ready)) return;
	if (!pendingCancellation && before && editor.timeline.isPreviewActive()) {
		if (!editor.renderOnly) waitForEdit({ readiness, projectId: before.metadata.id });
		return;
	}
	const session = editor.project.getSessionSignal();
	busy = true;
	try {
		const response = source ?? await readRenderRequest("frames", before?.metadata.id ?? "", !pendingCancellation);
		const request = await response.json() as {
			rev?: string; times?: unknown; elements?: string[]; noteId?: string; sceneId?: string; width?: number; area?: unknown; angles?: unknown; format?: unknown; transparent?: unknown; projectId?: unknown; allowMissing?: boolean; state?: unknown; compare?: unknown;
		} | null;
		if (!request || typeof request.rev !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(request.rev)) return;
		// The workspace has a single result file. Retry a failed cancellation while its request is current.
		if (pendingCancellation) {
			if (request.rev === pendingCancellation.rev) return await postCancellation(pendingCancellation);
			pendingCancellation = null;
		}
		const { request: send, signal: jobSignal, reportStage } = transport ?? renderTransport(response);
		const signal = jobSignal ? AbortSignal.any([session, jobSignal]) : session;
		const elements = jobSignal ? request.elements : undefined;
		const requestedNote = typeof request.noteId === "string" && request.noteId.length > 0;
		// A request read across a session switch has not been picked up by either project yet.
		const project = editor.project.getActiveOrNull();
		if (!project || session.aborted || editor.timeline.isPreviewActive() || isGraphicsInitializing() || !readiness().ready) {
			if (jobSignal && before) await postFramesResult({ rev: request.rev, projectId: before.metadata.id, send }, { files: [], error: "The editor changed before taking the frame request. Retry." });
			return;
		}
		const { ready, missingMedia } = readiness();
		if (!ready) return;
		const projectId = project.metadata.id;
		const { rev, width } = request;
		const key = `agent-frames-${projectId}`;
		if ((!editor.renderOnly && wasAnswered(key, rev)) || isForOtherProject(request, [request.state, request.compare], projectId)) return;
		// An unscoped request answered across a switch must not start over in the newly opened project.
		const switchKey = typeof request.projectId === "string" ? key : "agent-frames-answered-on-switch";
		if (!editor.renderOnly && switchKey !== key && wasAnswered(switchKey, rev)) return;
		// A render job stages its pictures itself; a tab answering the workspace request names its attempt.
		const attempt = jobSignal ? undefined : generateUUID();
		const result = (body: Record<string, unknown>) => postFramesResult({ rev, projectId, send, attempt }, body);
		const cancel = () => {
			if (jobSignal) return jobSignal.aborted ? undefined : result({ files: [], error: "cancelled: the project session changed during the frame request" });
			pendingCancellation = { rev, projectId, key: switchKey, send, attempt };
			return postCancellation(pendingCancellation);
		};
		const finish = async (body: Record<string, unknown>, answerKey = key) => {
			try {
				const response = await result(body);
				if (!response.ok) throw new Error(await response.text());
			} catch (error) {
				if (signal.aborted) return await cancel();
				throw error;
			}
			if (!editor.renderOnly) markAnswered(signal.aborted ? switchKey : answerKey, rev);
		};
		const refuse = (error: string) => finish({ files: [], error });
		if (!elements && !requestedNote && (!Array.isArray(request.times) || !request.times.length || request.times.some((t: unknown) => typeof t !== "number" || !Number.isFinite(t) || t < 0))) {
			return await finish({ files: [], error: "times must be a nonempty list of finite, nonnegative seconds" }, switchKey);
		}
		if (width !== undefined && (!Number.isInteger(width) || width < 1 || width > 4096)) {
			return await finish({ files: [], error: "width must be a whole number between 1 and 4096" }, switchKey);
		}
		const badArea = areaError(request.area);
		if (badArea) return await finish({ files: [], error: badArea }, switchKey);
		const area = request.area as FrameArea | undefined;
		const kind = pictureKindError(request);
		if (kind) return await finish({ files: [], error: kind }, switchKey);
		const png = request.format === "png", transparent = request.transparent === true;
		if (request.angles !== undefined && typeof request.angles !== "boolean") return await finish({ files: [], error: "angles must be true or false" }, switchKey);
		const angles = request.angles === true;
		if (angles && (requestedNote || (request.compare !== undefined && request.compare !== null))) return await refuse("Use angles with times or elements, without noteId or compare");
		if (area && (angles || requestedNote)) return await refuse("Use area with times or elements, without noteId or angles");
		if (missingMedia.length && request.allowMissing !== true) {
			// The same request may run after the missing assets have been reloaded.
			const missingKey = JSON.stringify([projectId, rev]);
			if (refusedMissing !== missingKey && (await result({ files: [], missingMedia, error: `${missingMedia.length} stored media could not be loaded; retry them (window.agent.retryMissingMedia()) or send allowMissing:true` })).ok) {
				refusedMissing = missingKey;
			}
			return;
		}
		const states = framesStates(request, projectId);
		if (typeof states === "string") return await refuse(states);
		const scenes = editor.scenes.getScenes();
		const activeSceneId = editor.scenes.getActiveSceneOrNull()?.id ?? null;
		const assets = editor.media.getAssets();
		// Another Mix than the open one, when the request names it (a note's scene is found below).
		const mixId = !requestedNote && typeof request.sceneId === "string" ? request.sceneId : undefined;
		const root = mixId === undefined ? getRootScene(scenes, activeSceneId) : getUserScenes({ scenes }).find(({ id }) => id === mixId);
		if (!root && mixId !== undefined) return await refuse(`no scene ${mixId} in this project (list_mixes lists them)`);
		const { background, fps, shutterAngle } = project.settings;
		const settings = { canvasSize: mixCanvas(root, project.settings.canvasSize), background, fps, shutterAngle };
		const times = requestedNote ? [] : (request.times as number[] ?? []);
		if (elements) {
			const items = root ? [...root.tracks.overlay, root.tracks.main, ...root.tracks.audio].flatMap<TimelineElement>((track) => track.elements) : [];
			for (const id of elements) {
				const matches = items.filter((item) => item.id === id || item.agentId === id);
				if (matches.length !== 1) return await refuse(`Expected one root timeline element matching ${id}, found ${matches.length}.`);
				times.push(matches[0].startTime / TICKS_PER_SECOND);
			}
		}
		let live: TimelineState | null = root ? { projectId, scenes, rootSceneId: root.id, settings, media: new Map(assets.map((asset) => [asset.id, asset.name])) } : null;
		let primary = states.state ?? live;
		if (!primary) return await refuse("No scene");
		let compare = states.compare;
		if (mixId !== undefined) {
			// A past state shows the same Mix, at the frame it had then (the live timeline is rooted there already).
			for (const state of [primary, compare]) {
				if (state && !getUserScenes({ scenes: state.scenes }).some(({ id }) => id === mixId)) return await refuse(`no scene ${mixId} in that state of the project`);
			}
			if (primary !== live) primary = rootedAt(primary, mixId, project.settings);
			if (compare) compare = rootedAt(compare, mixId, project.settings);
		}
		let box: BookmarkBox | undefined;
		if (requestedNote) {
			if (request.times || elements || states.compare) return await refuse("Use noteId without times, elements or compare");
			const candidates = primary.scenes.filter((entry) => request.sceneId ? entry.id === request.sceneId : true)
				.flatMap((scene) => scene.bookmarks.filter((b) => noteId(b) === request.noteId && b.note?.trim()).map((bookmark) => ({ scene, bookmark })));
			if (candidates.length !== 1) return await refuse("Expected one note matching noteId; use sceneId to disambiguate");
			const [{ scene, bookmark }] = candidates;
			if (scene.id !== primary.rootSceneId) {
				// The note's scene, at the frame of the Mix it is in.
				const scoped = rootedAt(primary, scene.id, project.settings);
				if (primary === live) live = scoped;
				primary = scoped;
			}
			times.push(bookmark.time / TICKS_PER_SECOND);
			box = bookmark.box;
		}
		const passes: [TimelineState, "compare"?][] = [[primary]];
		if (compare) passes.push([compare, "compare"]);
		if (times.length * passes.length > MAX_FRAMES) return await refuse(`at most ${MAX_FRAMES} frames per request (times x states)`);
		if (angles) {
			const { scenes: shown, rootSceneId } = primary;
			const pictures = times.reduce((sum, seconds) => sum + angleViews({ scenes: shown, rootSceneId, time: mediaTimeFromSeconds({ seconds }) }).length, 0);
			if (pictures > MAX_FRAMES) return await refuse(`at most ${MAX_FRAMES} frames per request (times x angles)`);
		}
		const missing = (state: TimelineState) => {
			if (state === live && editor.media.getAssets() === assets) return null;
			const removed = removedMedia(state, state === live, angles);
			return removed.length ? `media used by that state were removed since, so its frames would not show them: ${removed.join(", ")}` : null;
		};
		for (const [state] of passes) {
			const error = missing(state);
			if (error) return await refuse(error);
		}
		// Text may use a font still loading (the project opened a moment ago, or a past state uses one the
		// timeline no longer has): wait a little for it, as an export does.
		const fonts = passes.flatMap(([state]) => state.scenes.flatMap((scene) => getElementFonts({ tracks: scene.tracks })));
		if (fonts.length) await waitWithAbort(waitAtMost(loadFonts({ fonts }), FONT_WAIT_MS), signal).catch(() => {});
		if (signal.aborted) return await cancel();
		const files: string[] = [];
		const compared: string[] = [];
		let crop: string | undefined;
		// A time a state cannot show (outside its timeline, or an empty one) is reported; the others go on.
		const errors: { time: number; variant?: string; error: string }[] = [];
		for (const [index, time] of times.entries()) {
			for (const [state, variant] of passes) {
				if (signal.aborted) return await cancel();
				try {
					reportStage?.(`rendering frame ${index + 1}/${times.length}`);
					const error = missing(state);
					if (error) throw new Error(error);
					const before = editor.media.getAssets();
					const captured = await renderFrame({
						// A clip this browser cannot decode fails its frame, as it fails an export: the picture
						// would be without it. `allowMissing:true` takes the picture anyway.
						request: { rev, width, area, angles, png, transparent, attempt, strict: request.allowMissing !== true }, time, state, variant, box, settings: state.settings ?? settings, signal, send,
						checkMedia: () => editor.media.getAssets() === before ? null : missing(state),
					});
					(variant ? compared : files).push(captured.file);
					crop = captured.crop ?? crop;
				} catch (error) {
					if (editor.renderOnly && rendererDevice.status.state !== "ready") {
						return await refuse("Graphics became unavailable in the hidden browser. Open the editor once and retry.");
					}
					errors.push({ time, ...(variant ? { variant } : {}), error: error instanceof Error ? error.message : String(error) });
				}
			}
		}
		if (signal.aborted) return await cancel();
		await finish({ files, ...(crop && { crop, box }), ...(compare ? { compare: compared } : {}), ...(errors.length ? { errors } : {}) });
	} catch (error) { console.error("Agent frame failed:", error); }
	finally { busy = false; }
}

/**
 * `state` rendered from `sceneId` (another Mix, or the scene a note is on), at the frame that scene renders
 * at: its Mix's own, else the project's. The project's frame is the one the state was recorded with,
 * unless its root was a Mix with a frame of its own; then it is the project's now (`project`).
 */
export function rootedAt(state: TimelineState, sceneId: string, project: FrameSettings): TimelineState {
	const root = state.scenes.find(({ id }) => id === state.rootSceneId);
	const ownFrame = !!root && !root.isMain && !!root.canvasSize;
	const projectCanvas = state.settings && !ownFrame ? state.settings.canvasSize : project.canvasSize;
	const { background, fps, shutterAngle } = state.settings ?? project;
	return { ...state, rootSceneId: sceneId, settings: { canvasSize: sceneCanvas({ scenes: state.scenes, sceneId, projectCanvas }), background, fps, shutterAngle } };
}

/**
 * Media a past state shows that are no longer in the project (their names): what its root timeline shows
 * on visible tracks, through visible compound clips (sounds, hidden tracks and other scenes do not show).
 * `everyAngle`: also the angles of a multicam clip that its pieces do not show.
 */
export function removedMedia(state: TimelineState, onlyPreviouslyPresent = false, everyAngle = false): string[] {
	const present = new Set(EditorCore.getInstance().media.getAssets().map((asset) => asset.id));
	const byId = new Map(state.scenes.map((scene) => [scene.id, scene] as const));
	const names = new Set<string>();
	const visited = new Set<string>();
	const walk = (sceneId: string, piece: Pick<CompoundElement, "angle"> = {}) => {
		const scene = byId.get(sceneId);
		// A multicam clip shows other media at each angle.
		const key = `${sceneId} ${piece.angle ?? ""}`;
		if (!scene || visited.has(key)) return;
		visited.add(key);
		const tracks = everyAngle ? tracksHeard(scene) : tracksShownBy(scene, piece);
		for (const track of [...tracks.overlay, tracks.main]) {
			if ((track as { hidden?: boolean }).hidden) continue;
			for (const element of track.elements) {
				if ((element as { hidden?: boolean }).hidden) continue;
				for (const mediaId of elementMediaIds(element)) {
					if (!present.has(mediaId) && (!onlyPreviouslyPresent || state.media?.has(mediaId))) names.add(state.media?.get(mediaId) ?? mediaId);
				}
				const nested = (element as { sceneId?: unknown }).sceneId;
				if (element.type === "compound" && typeof nested === "string") walk(nested, element);
			}
		}
	};
	walk(state.rootSceneId);
	return [...names];
}

/** Renders and saves one frame from the state chosen for this pass. */
async function renderFrame({ request, time, state, variant, box, settings, signal, checkMedia, send }: {
	request: { rev: string; width?: number; area?: FrameArea; angles?: boolean; png?: boolean; transparent?: boolean; attempt?: string; strict?: boolean }; time: number; state: TimelineState; variant?: string;
	box?: BookmarkBox; settings: NonNullable<TimelineState["settings"]>; signal: AbortSignal; checkMedia: () => string | null; send: RenderFetch;
}): Promise<{ file: string; crop?: string }> {
	const { scenes, rootSceneId } = state;
	const root = scenes.find((scene) => scene.id === rootSceneId);
	if (!root) throw new Error("No scene");
	const ticks = mediaTimeFromSeconds({ seconds: time });
	const duration = calculateTotalDuration({ tracks: root.tracks });
	if (duration === 0) throw new Error("The timeline of that state is empty");
	if (ticks > lastFrameMediaTime({ duration, fps: settings.fps })) throw new Error(`Time outside timeline: ${time}`);
	const { maxSurfaceDimension = 4096 } = getRendererLimits();
	const capture = (shown: TimelineState["scenes"]) => captureFrame({ ticks, sceneId: root.id, scenes: shown, settings, signal, checkMedia, strict: request.strict, transparent: request.transparent });
	// A PNG is a picture to keep, such as a cover: at full size unless asked otherwise.
	const requestedWidth = request.width ?? (request.png ? settings.canvasSize.width : 960);
	const canvas = document.createElement("canvas");
	let crop: HTMLCanvasElement | undefined;
	if (request.angles) {
		const views = angleViews({ scenes, rootSceneId, time: ticks });
		if (views.length === 0) throw new Error(`No multicam clip shows on this timeline at ${time} s (get_angles lists them)`);
		await drawAngleSheet({ canvas, views, frame: settings.canvasSize, width: requestedWidth, limit: maxSurfaceDimension, capture });
	} else {
		const image = await capture(scenes);
		try {
			// Only the part that was asked for, or all of it.
			const [left, top, wide, high] = request.area ?? [0, 0, 1, 1], [sw, sh] = [Math.max(1, wide * image.width), Math.max(1, high * image.height)];
			const { width, height } = fitSurfaceSize(
				requestedWidth,
				(requestedWidth * sh) / sw,
				maxSurfaceDimension,
			);
			canvas.width = width;
			canvas.height = height;
			const context = canvas.getContext("2d");
			if (!context) throw new Error("Canvas unavailable");
			if (request.area) context.drawImage(image, left * image.width, top * image.height, sw, sh, 0, 0, canvas.width, canvas.height);
			else context.drawImage(image, 0, 0, canvas.width, canvas.height);
			if (box) {
				crop = document.createElement("canvas");
				const sw = box.width * image.width, sh = box.height * image.height;
				const scale = Math.min(768, maxSurfaceDimension) / Math.max(sw, sh);
				crop.width = Math.max(1, Math.round(sw * scale));
				crop.height = Math.max(1, Math.round(sh * scale));
				const cropContext = crop.getContext("2d");
				if (!cropContext) throw new Error("Canvas unavailable");
				cropContext.drawImage(image, box.x * image.width, box.y * image.height, sw, sh, 0, 0, crop.width, crop.height);
				const rect = [box.x * width, box.y * height, box.width * width, box.height * height] as const;
				context.strokeStyle = "#111";
				context.lineWidth = 5;
				context.strokeRect(...rect);
				context.strokeStyle = "#67e8f9";
				context.lineWidth = 3;
				context.strokeRect(...rect);
			}
		} finally {
			image.close();
		}
	}
	const type = request.png ? "image/png" : "image/jpeg", fileName = request.png ? "frame.png" : "frame.jpg";
	const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9));
	if (!blob) throw new Error("Failed to create the picture");
	const form = new FormData();
	form.set("rev", request.rev); form.set("time", String(time)); form.set("image", blob, fileName);
	if (crop) {
		const part = await new Promise<Blob | null>((resolve) => crop.toBlob(resolve, type, 0.9));
		if (!part) throw new Error("Failed to create the crop");
		form.set("crop", part, fileName);
	}
	if (variant) form.set("variant", variant);
	if (request.attempt) form.set("attempt", request.attempt);
	signal.throwIfAborted();
	const response = await send("/api/agent/frame", { method: "POST", body: form, signal });
	if (!response.ok) throw new Error(await response.text());
	return response.json();
}

export async function captureFrame({ ticks, sceneId, scenes, settings, signal, checkMedia, strict = false, transparent = false }: {
	ticks: ReturnType<typeof mediaTimeFromSeconds>; sceneId: string; scenes: TimelineState["scenes"];
	settings: NonNullable<TimelineState["settings"]>; signal: AbortSignal; checkMedia?: () => string | null;
	/** A video that cannot be decoded fails the frame instead of being left out of it. */
	strict?: boolean;
	/** Without the canvas background, see-through where no clip is. */
	transparent?: boolean;
}) {
	signal.throwIfAborted();
	const snapshot = await EditorCore.getInstance().renderer.createSnapshot({ time: ticks, sceneId, scenes, settings, strictVideoDecoding: strict, transparent });
	signal.throwIfAborted();
	const error = checkMedia?.();
	if (error) throw new Error(error);
	if (!snapshot.success) throw new Error(snapshot.error);
	return createImageBitmap(snapshot.blob);
}
