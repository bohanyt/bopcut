import type { EditorCore } from "@/core";
import { editorActivity } from "@/agent/review-activity-client";
import type { RootNode } from "@/services/renderer/nodes/root-node";
import { type ExportOptions, type ExportResult, type ExportStep, type VideoExportFormat, exportMakeRoom, exportOutputSize, exportSizeIssue, exportVideoBitrate, loudnessStages } from "@/export";
import { DEFAULT_GIF_OPTIONS, checkGifServer, gifSourceSize, gifVideoFormat, makeGif } from "@/export/gif";
import { getExportFailure } from "@/export/failure";
import { NoExportRoom, checkExportRoom, estimateExportBytes } from "@/export/room";
import { KeptFrames, forgetKeptFrames, keptBytes } from "@/export/kept-frames";
import { keptFramesKey } from "@/export/kept-key";
import { exportPart } from "@/export/range";
import { frameRateToFloat } from "@/fps/utils";
import { TICKS_PER_SECOND } from "@/wasm/ticks";
import { STALLED_RELEASE_MS, guardBlockStalls } from "@/export/stall";
import { releaseExportFile } from "@/export/output-file";
import { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import { buildScene, collectVisibleLuts, collectVisibleMedia, pictureSpans } from "@/services/renderer/scene-builder";
import { collectAudibleCandidates } from "@/media/audio";
import { EXPORT_SAMPLE_RATE, mixFrames, mixTimelineAudio } from "@/media/audio-mixdown";
import { type LoudnessReport, createLoudnessMeter, keptMixBytes, measureLoudnessGain } from "@/media/loudness-meter";

const round2 = (value: number) => Math.round(value * 100) / 100;
/**
 * The limiter's ceiling with a loudness target: -1.5 dBFS, so the encoded audio, whose peaks between
 * samples come out higher, stays near -1 dBTP even after the gain (without a target the mix keeps its usual ceiling).
 */
const LOUDNESS_PEAK_CEILING = 10 ** (-1.5 / 20);

/** The report with the loudness of what was encoded. */
function measuredAfter(report: LoudnessReport, meter: ReturnType<typeof createLoudnessMeter> | undefined): LoudnessReport {
	const after = meter?.integrated() ?? NaN;
	return { ...report, after: Number.isFinite(after) ? round2(after) : null };
}

/** The size of a 16-bit stereo WAV this long. */
const wavBytes = (seconds: number) => Math.ceil(seconds * EXPORT_SAMPLE_RATE * 4) + 1024;

/** The blocks as they are, each also measured (the encoded mix, after the gain and the limiter). */
async function* metered(blocks: AsyncGenerator<AudioBuffer, void, unknown>, meter: ReturnType<typeof createLoudnessMeter>): AsyncGenerator<AudioBuffer, void, unknown> {
	for await (const block of blocks) {
		meter.add([block.getChannelData(0), block.getChannelData(1)]);
		yield block;
	}
}
import type { MediaAsset, MediaLoadFailure, MediaType } from "@/media/types";
import { formatTimecode } from "opencut-wasm";
import { downloadBlob } from "@/utils/browser";
import { calculateTotalDuration, type TScene } from "@/timeline";
import { isElementSilent } from "@/timeline/audio-state";
import type { TCanvasSize } from "@/project/types";
import { lastFrameMediaTime } from "@/wasm";
import { holdMediaUrls } from "@/media/url-release";
import { describeCanvasSizeIssue, getCanvasSizeIssue, getRendererLimits, rendererDevice } from "@/services/renderer/renderer-device";
import { verifyVideoFile } from "@/media/video-probe";
import { waitAtMost, waitWithAbort } from "@/utils/abort";
import { keepScreenAwake } from "@/utils/wake-lock";
import { previewDraws } from "@/agent/preview-use";
import { FONT_WAIT_MS } from "@/fonts/google-fonts";
import { loadCustomFontList } from "@/fonts/custom-fonts";
import { sceneCanvas } from "@/timeline/mixes";

type SnapshotResult =
	| { success: true; blob: Blob; filename: string }
	| { success: false; error: string };

function unavailableMedia(missingMedia: MediaLoadFailure[]): ExportResult {
	return { success: false, error: "Some media used in this timeline are unavailable.", missingMedia };
}

export class RendererManager {
	private renderTree: RootNode | null = null;
	private exportRunning = false;
	private listeners = new Set<() => void>();

	constructor(private editor: EditorCore) {}

	setRenderTree({ renderTree }: { renderTree: RootNode | null }): void {
		this.renderTree = renderTree;
		this.notify();
	}

	getRenderTree(): RootNode | null {
		return this.renderTree;
	}

	async saveSnapshot(): Promise<{ success: boolean; error?: string }> {
		const snapshot = await this.createSnapshot();
		if (!snapshot.success) {
			return snapshot;
		}

		downloadBlob({ blob: snapshot.blob, filename: snapshot.filename });
		return { success: true };
	}

	/** Copies the frame at `time` (default: the playhead) as a PNG. `transparent`: as in `createSnapshot`. */
	async copySnapshot({ time, transparent }: { time?: import("@/wasm").MediaTime; transparent?: boolean } = {}): Promise<{ success: boolean; error?: string }> {
		if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
			return {
				success: false,
				error: "Clipboard image copy is not supported in this browser",
			};
		}

		const snapshot = await this.createSnapshot({ time, transparent });
		if (!snapshot.success) {
			return snapshot;
		}

		try {
			await navigator.clipboard.write([
				new ClipboardItem({
					[snapshot.blob.type || "image/png"]: snapshot.blob,
				}),
			]);
			return { success: true };
		} catch (error) {
			console.error("Copy snapshot failed:", error);
			return {
				success: false,
				error: error instanceof Error ? error.message : "Unknown error",
			};
		}
	}

	/** Renders the open scene at `time` (default: playhead), or another scene's timeline when `sceneId` is given. */
	/** `scenes`: render that timeline state instead of the editor's (for example a past one). */
	/** `strictVideoDecoding`: a video that cannot be decoded fails the snapshot (as in an export), instead of a picture without it. */
	/** `transparent`: without the canvas background, and see-through where no clip is. */
	async createSnapshot({ time, sceneId, scenes: given, settings, strictVideoDecoding = false, transparent = false }: { time?: import("@/wasm").MediaTime; sceneId?: string; scenes?: import("@/timeline").TScene[]; settings?: import("@/project/types").FrameSettings; strictVideoDecoding?: boolean; transparent?: boolean } = {}): Promise<SnapshotResult> {
		try {
			const activeProject = this.editor.project.getActive();

			if (!activeProject) {
				return { success: false, error: "No project or scene to capture" };
			}

			const active = this.editor.scenes.getActiveScene();
			const scenes = given ?? this.editor.scenes.getScenes();
			const scene = sceneId ? scenes.find((s) => s.id === sceneId) : given ? undefined : active;
			if (!scene) {
				return { success: false, error: "Scene not found" };
			}
			const isOpen = !given && scene.id === active.id;
			const duration = isOpen
				? this.editor.timeline.getTotalDuration()
				: calculateTotalDuration({ tracks: scene.tracks });
			if (duration === 0) {
				return { success: false, error: "Project is empty" };
			}

			const { canvasSize, fps, background, shutterAngle } = settings ?? {
				...activeProject.settings,
				canvasSize: sceneCanvas({ scenes, sceneId: scene.id, projectCanvas: activeProject.settings.canvasSize }),
			};
			const renderTree = buildScene({
				tracks: isOpen ? (this.editor.timeline.getPreviewTracks() ?? active.tracks) : scene.tracks,
				mediaAssets: this.editor.media.getAssets(),
				duration,
				canvasSize,
				background: transparent ? { type: "color", color: "transparent" } : background,
				shutterAngle,
				scenes: isOpen ? this.editor.timeline.getPreviewScenes() : scenes,
				space: scene.space,
			});
			const renderTime = Math.min(
				time ?? this.editor.playback.getCurrentTime(),
				isOpen ? this.editor.timeline.getLastFrameTime() : lastFrameMediaTime({ duration, fps }),
			);

			const renderer = new CanvasRenderer({
				width: canvasSize.width,
				height: canvasSize.height,
				fps,
				exactFrames: true,
				requireFullSize: true,
				strictVideoDecoding,
				transparent,
			});

			try {
				await renderer.render({
					node: renderTree,
					time: renderTime,
				});
			} finally {
				renderer.videoCache.clear();
			}

			const blob = await new Promise<Blob | null>((resolve) => {
				renderer.getOutputCanvas().toBlob((result) => resolve(result), "image/png");
			});

			if (!blob) {
				return { success: false, error: "Failed to create image" };
			}

			const timecode = formatTimecode({ time: renderTime, rate: fps })!.replace(/:/g, "-");
			const safeName =
				activeProject.metadata.name.replace(/[<>:"/\\|?*]/g, "-").trim() ||
				"snapshot";
			const filename = `${safeName}-${timecode}.png`;

			return { success: true, blob, filename };
		} catch (error) {
			console.error("Snapshot capture failed:", error);
			return {
				success: false,
				error: error instanceof Error ? error.message : "Unknown error",
			};
		}
	}

	/** Whether an export (the user's or an agent's) is running: one runs at a time. */
	isExportRunning(): boolean {
		return this.exportRunning;
	}

	renderPreview({
		renderer,
		node,
		time,
		signal,
		quick,
		preview,
	}: Pick<Parameters<CanvasRenderer["render"]>[0], "quick" | "preview"> & {
		renderer: CanvasRenderer;
		node: RootNode;
		time: number;
		signal: AbortSignal;
	}): Promise<void> | undefined {
		// An export owns the shared compositor until it finishes. The next preview tick can catch up.
		if (this.exportRunning || signal.aborted) return;
		previewDraws();
		return renderer.render({ node, time, signal, quick, preview });
	}

	/** Checks a loaded scene before mixdown or rendering. */
	checkExport({
		format, allowMissing, includeAudio, scene, scenes, canvasSize, size, rangeStart = 0, duration = calculateTotalDuration({ tracks: scene.tracks }),
	}: Pick<ExportOptions, "format" | "allowMissing" | "includeAudio" | "size"> & {
		scene: TScene;
		scenes: TScene[];
		canvasSize: TCanvasSize;
		/** The part of the timeline that is made: from `rangeStart` to `duration` (default: all of it). */
		rangeStart?: number;
		duration?: number;
	}): ExportResult | null {
		// Only the sound: no picture to check, nor media that are only seen.
		const sound = format === "wav";
		const sizeIssue = sound ? null : getCanvasSizeIssue(canvasSize);
		if (sizeIssue) return { success: false, error: describeCanvasSizeIssue(sizeIssue), issue: sizeIssue };
		const output = exportOutputSize({ canvas: canvasSize, size });
		// A size above the canvas is drawn at that size, so the device must hold it, or it would be drawn smaller.
		const overLimit = sound ? undefined : exportSizeIssue(output, getRendererLimits().maxSurfaceDimension);
		if (overLimit?.kind === "sizeOverLimit") {
			return {
				success: false,
				issue: overLimit,
				error: `A ${overLimit.width} × ${overLimit.height} export exceeds this graphics device’s limit of ${overLimit.max} pixels per side. Choose a smaller size.`,
			};
		}
		if (format === "mp4" && (output.width % 2 !== 0 || output.height % 2 !== 0)) {
			return {
				success: false,
				issue: { kind: "evenDimensions", width: output.width, height: output.height },
				error: output.scale === 1
					? `MP4 needs even canvas dimensions (${canvasSize.width} × ${canvasSize.height}). Choose WebM or set both dimensions to even numbers in project settings.`
					: `MP4 needs even dimensions, and this canvas scales to ${output.width} × ${output.height}. Choose WebM or another size.`,
			};
		}
		if (allowMissing === true) return null;
		const { tracks } = scene;
		const { media } = this.editor;
		const visual = sound ? [] : collectVisibleMedia({ tracks, scenes, rangeStart, duration })
			.map(({ mediaId, name, type }) => ({ id: mediaId, name, requiresUrl: true, types: [type] }));
		const audio = includeAudio || sound ? collectAudibleCandidates({
			tracks, scenes, rangeStart, duration, mediaAssets: media.getAssets(), includeMissingVideo: true,
			silentMissingVideoIds: new Set(media.getMissingMedia().filter(({ hasAudio }) => hasAudio === false).map(({ id }) => id)),
		}).flatMap(({ element }) => {
			if (isElementSilent({ element })) return [];
			if (element.type === "audio" && element.sourceType !== "upload") return [];
			const types: MediaType[] = element.type === "video" ? ["video"] : ["audio", "video"];
			return [{ id: element.mediaId, name: element.name, types }];
		}) : [];
		const luts = sound ? [] : collectVisibleLuts({ tracks, scenes, rangeStart, duration })
			.map(({ mediaId, name }) => ({ id: mediaId, name, types: ["lut"] satisfies MediaType[] }));
		const missingMedia = media.getMissingReferences([...visual, ...luts, ...audio]);
		return missingMedia.length ? unavailableMedia(missingMedia) : null;
	}

	/**
	 * Exports the timeline as it is when this is called. If media are still loading, only the media
	 * snapshot waits. Refused while another export runs.
	 */
	async exportProject(job: {
		options: ExportOptions;
		/** The video is saved in the exports folder, not downloaded (for the check of the disk space). */
		saved?: boolean;
		onProgress?: ({ progress, frame }: { progress: number; frame?: number }) => void;
		onStage?: (stage: ExportStep) => void;
		signal?: AbortSignal;
		/** Whether to pause after a frame for as long as it took, so the computer stays usable (see SceneExporter). */
		makeRoom?: () => boolean;
	}): Promise<ExportResult> {
		if (this.exportRunning) {
			return { success: false, error: "Another export is running; try again when it finishes", issue: { kind: "alreadyRunning" } };
		}
		const sessionSignal = this.editor.project.getSessionSignal();
		const signal = job.signal ? AbortSignal.any([job.signal, sessionSignal]) : sessionSignal;
		const releaseMedia = holdMediaUrls();
		this.exportRunning = true;
		let releaseActivity: (() => void) | null | undefined;
		let releaseScreen: (() => void) | undefined;
		try {
			// A phone that turns its screen off pauses the page, and the export with it.
			releaseScreen = keepScreenAwake();
			this.notify();
			const activity = editorActivity();
			if (activity) {
				releaseActivity = await activity;
				if (!releaseActivity) return { success: false, error: "An export review is running or the local server is unavailable.",
					issue: { kind: "reviewRunning" } };
			}
			return await this.runExport({ ...job, signal });
		} finally {
			releaseScreen?.();
			releaseActivity?.();
			this.exportRunning = false;
			try {
				releaseMedia();
			} finally {
				this.notify();
			}
		}
	}

	private async runExport({
		options,
		saved = false,
		onProgress,
		onStage,
		makeRoom,
		signal: callerSignal,
	}: {
		options: ExportOptions;
		saved?: boolean;
		onProgress?: ({ progress, frame }: { progress: number; frame?: number }) => void;
		onStage?: (stage: ExportStep) => void;
		makeRoom?: () => boolean;
		signal: AbortSignal;
	}): Promise<ExportResult> {
		const { sceneId, allowMissing } = options;
		// A GIF is first drawn into a sharp video without sound at its size and frame rate (see export/gif.ts).
		const gif = options.format === "gif" ? options.gif ?? DEFAULT_GIF_OPTIONS : undefined;
		const quality = gif ? "very_high" : options.quality;
		const fps = gif ? { numerator: gif.fps, denominator: 1 } : options.fps;
		const soundOnly = options.format === "wav";
		const includeAudio = gif ? false : soundOnly || options.includeAudio;
		const bitrate = gif ? undefined : options.bitrate;
		const loudness = gif ? undefined : options.loudness;
		const mediaFailure = new AbortController();
		// Aborted as the export ends, however it ends: a mix still waiting on a read lets go of it.
		const finished = new AbortController();
		// Only the sound needs no graphics.
		const signal = AbortSignal.any([callerSignal, mediaFailure.signal, ...(soundOnly ? [] : [rendererDevice.signal]), finished.signal]);
		let audioBlocks: AsyncGenerator<AudioBuffer, void, unknown> | undefined;
		let kept: KeptFrames | null = null;
		let stoppedAt = () => 0;
		const failures = new Map<string, MediaLoadFailure>();

		try {
			signal.throwIfAborted();
			const scenes = this.editor.scenes.getScenes();
			const active = this.editor.scenes.getActiveScene();
			const exported = sceneId ? scenes.find((scene) => scene.id === sceneId) : active;
			if (!exported) {
				return { success: false, error: "Scene not found", issue: { kind: "sceneNotFound" } };
			}
			const tracks = exported.tracks;
			const activeProject = this.editor.project.getActive();

			if (!activeProject) {
				return { success: false, error: "No active project", issue: { kind: "noProject" } };
			}

			const total = exported.id === active.id ? this.editor.timeline.getTotalDuration() : calculateTotalDuration({ tracks });
			if (total === 0) {
				return { success: false, error: "Project is empty", issue: { kind: "empty" } };
			}
			const part = exportPart({ range: options.range, total, fps: activeProject.settings.fps });
			if (part === "empty") {
				return { success: false, error: "The range has no frame of the timeline in it", issue: { kind: "emptyRange" } };
			}
			const { start: rangeStart, end: duration } = part ?? { start: 0, end: total };
			const seconds = (duration - rangeStart) / TICKS_PER_SECOND;

			// Text added since the project opened may still be loading its font: wait a little for it.
			let fontsIn = false;
			if (!soundOnly) await waitWithAbort(waitAtMost(this.editor.project.loadSceneFonts().then((all) => { fontsIn = all !== false; }), FONT_WAIT_MS), signal);

			const exportFps = fps ?? activeProject.settings.fps;
			const { background, shutterAngle } = activeProject.settings;
			const canvasSize = sceneCanvas({ scenes, sceneId: exported.id, projectCanvas: activeProject.settings.canvasSize });
			const size = gif ? gifSourceSize(canvasSize, gif.width) : options.size;
			const format: VideoExportFormat = options.format === "gif" ? gifVideoFormat(exportOutputSize({ canvas: canvasSize, size })) : options.format === "wav" ? "mp4" : options.format;

			const { media } = this.editor;
			if (media.isLoadingMedia()) {
				await new Promise<void>((resolve) => {
					const finish = () => {
						unsubscribeMedia();
						signal.removeEventListener("abort", finish);
						resolve();
					};
					const unsubscribeMedia = media.subscribe(() => {
						if (!media.isLoadingMedia()) finish();
					});
					signal.addEventListener("abort", finish, { once: true });
				});
			}
			signal.throwIfAborted();
			// A stored file gone from the project folder since it was read is missing before anything is
			// encoded, and one put back is read again (one look at the folder).
			await waitWithAbort(media.checkStoredMedia({ projectId: activeProject.metadata.id }), signal);

			const preflight = this.checkExport({ format: soundOnly ? "wav" : format, allowMissing, includeAudio, scene: exported, scenes, canvasSize, size, rangeStart, duration });
			if (preflight) return preflight;
			// Frames kept for going on after a stop must be the ones made next time: not text in a fallback font, or
			// code being worked on. (A GIF's video is short.)
			let keep = fontsIn && !gif && !soundOnly && process.env.NODE_ENV !== "development";
			if (gif) await checkGifServer(signal);
			else {
				const { bitrate: videoBitrate } = exportVideoBitrate({
					...exportOutputSize({ canvas: canvasSize, size }), quality, bitrate, fps: frameRateToFloat(exportFps), codec: format === "webm" ? "vp9" : "avc",
				});
				const bytes = soundOnly ? wavBytes(seconds) : estimateExportBytes({ videoBitrate, seconds, sound: !!includeAudio });
				const taken = await keptBytes();
				const check = (kept: number) => checkExportRoom({ bytes, saved, hidden: this.editor.renderOnly, kept, signal });
				const room = await check(taken).catch(async (error) => {
					if (!taken || !(error instanceof NoExportRoom)) throw error;
					// What stopped exports left is in the way.
					await forgetKeptFrames();
					return check(0);
				});
				keep &&= room.keep;
			}
			if (!soundOnly && rendererDevice.status.state !== "idle") rendererDevice.requireReady();
			const mediaAssets = media.getAssets();
			const assetsById = new Map(mediaAssets.map((asset) => [asset.id, asset]));
			const videoIds = new Set((soundOnly ? [] : collectVisibleMedia({ tracks, scenes, rangeStart, duration }))
				.filter(({ type }) => type === "video").map(({ mediaId }) => mediaId));
			const videoProbes = new Map<MediaAsset["file"], MediaLoadFailure["error"] | undefined>();
			let checked = 0;
			let lastVideoReport = -Infinity;
			for (const id of videoIds) {
				checked++;
				const asset = assetsById.get(id);
				if (!asset || asset.type !== "video" || !asset.url) continue;
				if (!videoProbes.has(asset.file)) {
					if (onStage && Date.now() - lastVideoReport >= 2000) {
						lastVideoReport = Date.now();
						onStage({ kind: "checking-videos", checked, total: videoIds.size });
					}
					try {
						await verifyVideoFile(asset.file, signal);
						videoProbes.set(asset.file, undefined);
					} catch (error) {
						signal.throwIfAborted();
						videoProbes.set(asset.file, error instanceof Error ? error.message : String(error));
					}
				}
				const error = videoProbes.get(asset.file);
				if (error !== undefined) failures.set(id, { id, name: asset.name, error, unreadable: true });
			}
			if (failures.size && allowMissing !== true) return unavailableMedia([...failures.values()]);
			const exportAssets = failures.size ? mediaAssets.filter(({ id }) => !failures.has(id)) : mediaAssets;

			let firstAudioBlock: AudioBuffer | undefined;
			let loudnessReport: LoudnessReport | undefined;
			let afterMeter: ReturnType<typeof createLoudnessMeter> | undefined;
			if (includeAudio) {
				const onFailure = (failure: MediaLoadFailure) => {
					failures.set(failure.id, failure);
					if (allowMissing !== true) mediaFailure.abort();
					signal.throwIfAborted();
				};
				const frames = mixFrames({ duration, sampleRate: EXPORT_SAMPLE_RATE }) - Math.floor(rangeStart / TICKS_PER_SECOND * EXPORT_SAMPLE_RATE);
				let gain = 1;
				let replay: ((gain: number) => AsyncGenerator<AudioBuffer, void, unknown>) | undefined;
				if (loudness !== undefined) {
					// Passes over the whole mix choose one gain for the encoded pass (see measureLoudnessGain). A mix
					// short enough to keep is decoded once: the other passes and the encoded one take it from memory.
					onStage?.({ kind: "measuring-loudness" });
					const measured = await measureLoudnessGain({
						target: loudness, sampleRate: EXPORT_SAMPLE_RATE,
						mix: (options) => guardBlockStalls(mixTimelineAudio({ tracks, mediaAssets: exportAssets, rangeStart, duration, scenes, signal, onFailure, ceiling: LOUDNESS_PEAK_CEILING, ...options }), "mixing audio"),
						keep: { bytes: keptMixBytes(), ceiling: LOUDNESS_PEAK_CEILING },
						signal,
						frames,
						onProgress: onStage && loudnessStages({ onStage }),
					});
					const { before, gainDb } = measured;
					replay = measured.replay;
					gain = 10 ** (gainDb / 20);
					afterMeter = createLoudnessMeter(EXPORT_SAMPLE_RATE);
					loudnessReport = { target: loudness, before: Number.isFinite(before) ? round2(before) : null, gainDb: round2(gainDb), after: null };
				}
				onStage?.({ kind: "mixing-audio" });
				onProgress?.({ progress: 0.05 });
				signal.throwIfAborted();
				// A kept mix is not read again: what is encoded is what was measured (a file that fails only on a
				// second read no longer changes the encoded sound).
				const mixed = replay?.(gain) ?? mixTimelineAudio({ tracks, mediaAssets: exportAssets, rangeStart, duration, scenes, signal, gain, onFailure, ...(loudness !== undefined ? { ceiling: LOUDNESS_PEAK_CEILING } : {}) });
				// Each block must come in time (its first one here, before the encoder's own guard takes over).
				audioBlocks = guardBlockStalls(afterMeter ? metered(mixed, afterMeter) : mixed, "mixing audio");
				const first = await audioBlocks.next();
				if (!first.done) firstAudioBlock = first.value;
				if (soundOnly) {
					if (!firstAudioBlock) return { success: false, error: "Nothing in this part of the timeline has sound", issue: { kind: "silent" } };
					const { writeSoundFile } = await waitWithAbort(import("@/export/sound-file"), signal);
					const file = await writeSoundFile({ first: firstAudioBlock, blocks: audioBlocks, frames, signal, onProgress: (share) => onProgress?.({ progress: 0.05 + share * 0.95 }) });
					if (!file) return { success: false, error: "Export failed to produce buffer", issue: { kind: "noBuffer" } };
					return { success: true, file, ...(loudnessReport && { loudness: measuredAfter(loudnessReport, afterMeter) }) };
				}
			}

			onStage?.({ kind: "starting-encoding" });
			signal.throwIfAborted();

			const scene = buildScene({
				tracks,
				mediaAssets: exportAssets,
				duration: total,
				canvasSize,
				background,
				shutterAngle,
				scenes,
				space: exported.space,
			});

			const { SceneExporter } = await waitWithAbort(import("@/services/renderer/scene-exporter"), signal);
			const shown = pictureSpans({ tracks, scenes, duration });
			signal.throwIfAborted();
			const { scale } = exportOutputSize({ canvas: canvasSize, size });
			// The same export goes on where it stopped last time.
			const key = keep && await keptFramesKey({
				projectId: activeProject.metadata.id, sceneId: exported.id, scenes, assets: exportAssets,
				settings: { canvasSize, scale, rangeStart, duration, fps: exportFps, format, quality, bitrate, background, shutterAngle,
					fonts: (await loadCustomFontList()).map(({ file, version }) => [file, version]) },
			}).catch(() => null);
			if (key) kept = await KeptFrames.open({ key, fps: frameRateToFloat(exportFps) });
			signal.throwIfAborted();
			const exporter = new SceneExporter({
				width: canvasSize.width,
				height: canvasSize.height,
				renderScale: scale,
				kept: kept ?? undefined,
				makeRoom: exportMakeRoom(options.pace, makeRoom),
				fps: exportFps,
				format,
				quality,
				bitrate,
				audio: firstAudioBlock && audioBlocks ? { first: firstAudioBlock, blocks: audioBlocks } : undefined,
				onMediaFailure: (id, error) => {
					const name = assetsById.get(id)?.name ?? id;
					failures.set(id, { id, name, error: error instanceof Error ? error.message : String(error), unreadable: true });
					if (allowMissing !== true) mediaFailure.abort();
				},
				// Frames that come out black where a clip shows stop the export instead of being saved.
				pictureCheck: { pictureAt: (time) => shown.some(([from, to]) => time >= from && time < to) },
			});

			stoppedAt = () => exporter.keptForNext();
			// A GIF's last tenth is the server making it.
			const overall = (progress: number) => gif ? progress * 0.9 : includeAudio ? 0.05 + progress * 0.95 : progress;
			exporter.on("progress", (progress, frame) => onProgress?.({ progress: overall(progress), frame }));
			exporter.on("continuing", (from, read) => {
				onStage?.({ kind: "continuing", from: Math.floor(from * 100), read: Math.floor(read * 100) });
				onProgress?.({ progress: overall(from) });
			});

			const file = await exporter.export({ rootNode: scene, range: { start: rangeStart, end: duration }, signal, onFinalize: onStage && (() => onStage({ kind: "finalizing" })) });
			if (signal.aborted) releaseExportFile({ file });
			signal.throwIfAborted();

			if (!file) {
				return { success: false, error: "Export failed to produce buffer", issue: { kind: "noBuffer" } };
			}

			if (gif) {
				try {
					onStage?.({ kind: "making-gif" });
					const made = await makeGif(file, gif, signal);
					onProgress?.({ progress: 1 });
					return { success: true, file: made };
				} finally {
					releaseExportFile({ file });
				}
			}

			const video = exporter.videoReport();
			return { success: true, file, ...(video && { video }), ...(loudnessReport && { loudness: measuredAfter(loudnessReport, afterMeter) }) };
		} catch (error) {
			const share = stoppedAt();
			const keptShare = share > 0 ? { kept: share } : {};
			if (callerSignal.aborted) return { success: false, cancelled: true, ...keptShare };
			if (mediaFailure.signal.aborted) return unavailableMedia([...failures.values()]);
			console.error("Export failed:", error);
			return { ...getExportFailure(error), ...keptShare };
		} finally {
			// (No test makes a real mix hang: guardBlockStalls has its own; this wiring is checked by reading.)
			finished.abort();
			// An export that ended before its first frame lets go of it here.
			await kept?.stop();
			// A block the encoder gave up on may never come: closing the mix waits for it only so long.
			if (audioBlocks) await waitAtMost(audioBlocks.return(), STALLED_RELEASE_MS);
		}
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	private notify(): void {
		this.listeners.forEach((fn) => {
			fn();
		});
	}
}
