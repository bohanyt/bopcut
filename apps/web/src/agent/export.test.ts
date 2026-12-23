import { GraphicsDeviceError } from "@/services/renderer/device-lifecycle";
import { afterEach, beforeEach, describe, expect, mock, spyOn, test, type Mock } from "bun:test";
import { ALL_FORMATS, AudioBufferSource, BlobSource, CanvasSource, EncodedPacket, EncodedPacketSink, EncodedVideoPacketSource, Input, Output } from "mediabunny";
import type { CompoundElement, LibraryAudioElement, TScene, UploadAudioElement, VideoElement } from "@/timeline";
import type { TProject } from "@/project/types";
import { exportMakeRoom, type ExportResult, type VideoExportFormat } from "@/export";
import type { MediaAsset } from "@/media/types";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import { waitWithAbort } from "@/utils/abort";
import { TestAudioBuffer } from "@/media/__tests__/audio-buffer";
import * as audioMixdown from "@/media/audio-mixdown";
import * as keptFrames from "@/export/kept-frames";
import * as room from "@/export/room";
import * as videoProbe from "@/media/video-probe";
import * as wakeLock from "@/utils/wake-lock";
import { getExportFailure } from "@/export/failure";
import { releaseExportFile } from "@/export/output-file";
import { fakeDisk, fakeLocks } from "@/export/__tests__/fake-disk";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { defaultExportName, parseExportRequest, safeName } = await import("./export");
const { exportOutputSize, exportSizeIssue, exportStageText, exportVideoBitrate, offeredExportSize, videoBitrateReport } = await import("@/export");
const { CLAIM_MS, handleExportFile, handleExportResult, readTextLimited, saveExport, writeExportResult } = await import("./export-server");
const { holdMediaUrls, revokeMediaUrl } = await import("@/media/url-release");
const { EditorCore } = await import("@/core");
const { pollExport, retryMissingMedia } = await import("./bridge");
const { exportGraphicsChanged, isExportBusy } = await import("./bridge-export");
const { storageService } = await import("@/services/storage/service");
const { CanvasRenderer } = await import("@/services/renderer/canvas-renderer");
const { RootNode } = await import("@/services/renderer/nodes/root-node");
const { SceneExporter } = await import("@/services/renderer/scene-exporter");
const { resolveRenderTree } = await import("@/services/renderer/resolve");
const { VideoCache } = await import("@/services/video-cache/service");
const { rendererDevice } = await import("@/services/renderer/renderer-device");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;

async function withCanvas(run: () => Promise<void>, extraGlobals: Record<string, unknown> = {}) {
	class TestCanvas {
		width = 0;
		height = 0;
	}
	// A browser that encodes video: the tests that encode replace its packets with their own.
	class TestVideoEncoder {
		static isConfigSupported = async (config: VideoEncoderConfig) => ({ supported: true, config });
	}
	const globals = {
		HTMLCanvasElement: TestCanvas,
		AudioBuffer: TestAudioBuffer,
		VideoEncoder: TestVideoEncoder,
		document: { createElement: () => new TestCanvas() },
		...extraGlobals,
	};
	const previous = Object.getOwnPropertyDescriptors(globalThis);
	for (const [key, value] of Object.entries(globals)) {
		Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
	}
	try {
		await run();
	} finally {
		for (const key of Object.keys(globals)) {
			if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
			else Reflect.deleteProperty(globalThis, key);
		}
	}
}

describe("export frame timing", () => {
	// A single black 16 × 16 keyframe in each codec, supplied in place of browser encoding.
	const packets = {
		mp4: "AAAAAWdkAAqs2V7ARAAAAwAEAAADAMg8SJZYAAAAAWjr48siwAAAAWWIhAAr//72c3wKa22xgQ==",
		webm: "gkmDQgAA8AD2ADgkHBhKAAAwYAAAEL///UiMAA==",
	};

	test.each<{
		format: VideoExportFormat; seconds: number; count: number; expectedDuration: number;
	}>([
		{ format: "mp4", seconds: 1 / 30, count: 1, expectedDuration: 1 / 30 },
		{ format: "mp4", seconds: 0.099, count: 3, expectedDuration: 0.099 },
		{ format: "webm", seconds: 0.099, count: 3, expectedDuration: 0.125 },
	])("$format exports $count frame(s) from a $seconds-second timeline", ({ format, seconds, count, expectedDuration }) =>
		withCanvas(async () => {
			const render = spyOn(CanvasRenderer.prototype, "render").mockResolvedValue(undefined);
			const track = new EncodedVideoPacketSource(format === "mp4" ? "avc" : "vp9");
			const addVideoTrack = Output.prototype.addVideoTrack;
			const addTrack = spyOn(Output.prototype, "addVideoTrack").mockImplementation(function (this: Output, _, metadata) {
				return addVideoTrack.call(this, track, metadata);
			});
			const close = spyOn(CanvasSource.prototype, "close").mockImplementation(() => track.close());
			const data = Uint8Array.from(atob(packets[format]), (byte) => byte.charCodeAt(0));
			const add = spyOn(CanvasSource.prototype, "add").mockImplementation((timestamp, duration = 0) =>
				track.add(new EncodedPacket(data, "key", timestamp, duration), {
					decoderConfig: { codec: format === "mp4" ? "avc1.64000a" : "vp09.00.10.08", codedWidth: 16, codedHeight: 16 },
				}),
			);
			try {
				const exporter = new SceneExporter({ width: 16, height: 16, fps: { numerator: 24, denominator: 1 }, format, quality: "high" });
				const file = await exporter.export({ rootNode: new RootNode({ duration: T(seconds) }) });
				expect(render).toHaveBeenCalledTimes(count);
				if (!file) throw new Error("Expected an exported video");
				const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
				try {
					const video = await input.getPrimaryVideoTrack();
					if (!video) throw new Error("Expected a video track");
					const samples = await Array.fromAsync(new EncodedPacketSink(video).packets());
					expect(samples).toHaveLength(count);
					const tolerance = format === "mp4" ? 0.00002 : 0.001;
					expect(Math.abs(await video.computeDuration() - expectedDuration)).toBeLessThanOrEqual(tolerance);
				} finally {
					input.dispose();
				}
			} finally {
				add.mockRestore();
				close.mockRestore();
				addTrack.mockRestore();
				render.mockRestore();
			}
		}));

	/** Runs `run` with each frame encoded as the sample packet of `format`. */
	const withSampleEncoder = async ({ format, run }: { format: VideoExportFormat; run: () => Promise<void> }) => {
		const render = spyOn(CanvasRenderer.prototype, "render").mockResolvedValue(undefined);
		const track = new EncodedVideoPacketSource(format === "mp4" ? "avc" : "vp9");
		const addVideoTrack = Output.prototype.addVideoTrack;
		const addTrack = spyOn(Output.prototype, "addVideoTrack").mockImplementation(function (this: Output, _, metadata) {
			return addVideoTrack.call(this, track, metadata);
		});
		const close = spyOn(CanvasSource.prototype, "close").mockImplementation(() => track.close());
		const data = Uint8Array.from(atob(packets[format]), (byte) => byte.charCodeAt(0));
		const add = spyOn(CanvasSource.prototype, "add").mockImplementation((timestamp, duration = 0) =>
			track.add(new EncodedPacket(data, "key", timestamp, duration), {
				decoderConfig: { codec: format === "mp4" ? "avc1.64000a" : "vp09.00.10.08", codedWidth: 16, codedHeight: 16 },
			}),
		);
		try {
			await run();
		} finally {
			add.mockRestore();
			close.mockRestore();
			addTrack.mockRestore();
			render.mockRestore();
		}
	};

	/** The types of the top-level boxes of an MP4 file, in order. */
	const topLevelBoxes = (bytes: Uint8Array) => {
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		const types: string[] = [];
		for (let at = 0; at + 8 <= bytes.byteLength;) {
			const size = view.getUint32(at) === 1 ? Number(view.getBigUint64(at + 8)) : view.getUint32(at);
			types.push(String.fromCharCode(...bytes.subarray(at + 4, at + 8)));
			if (size < 8) break;
			at += size;
		}
		return types;
	};

	test.each<VideoExportFormat>(["mp4", "webm"])("a %s export is written to a file on disk as it encodes", (format) => {
		const { storage, files } = fakeDisk();
		const { locks, held } = fakeLocks();
		return withCanvas(() => withSampleEncoder({ format, run: async () => {
			const exporter = new SceneExporter({ width: 16, height: 16, fps: { numerator: 24, denominator: 1 }, format, quality: "high" });
			const file = await exporter.export({ rootNode: new RootNode({ duration: T(0.125) }) });
			if (!file) throw new Error("Expected an exported video");
			expect([...files.values()].map((bytes) => bytes.byteLength)).toEqual([file.size]);
			const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
			try {
				const video = await input.getPrimaryVideoTrack();
				if (!video) throw new Error("Expected a video track");
				expect(await Array.fromAsync(new EncodedPacketSink(video).packets())).toHaveLength(3);
			} finally {
				input.dispose();
			}
			// MP4 keeps its index before the video (fast start), in the space reserved for it.
			if (format === "mp4") expect(topLevelBoxes(await file.bytes())).toEqual(["ftyp", "moov", "free", "mdat"]);
			releaseExportFile({ file });
			await Bun.sleep(0);
			expect(files.size).toBe(0);
			expect(held.size).toBe(0);
		} }), { navigator: { storage, locks } });
	});

	test("running out of disk space fails the export with its own issue and leaves no file", () => {
		const { storage, files } = fakeDisk({ failWrites: true });
		const { locks, held } = fakeLocks();
		return withCanvas(() => withSampleEncoder({ format: "mp4", run: async () => {
			const exporter = new SceneExporter({ width: 16, height: 16, fps: { numerator: 24, denominator: 1 }, format: "mp4", quality: "high" });
			const error = await exporter.export({ rootNode: new RootNode({ duration: T(0.125) }) }).then(() => null, (failure: unknown) => failure);
			expect(getExportFailure(error).issue).toEqual({ kind: "diskFull" });
			await Bun.sleep(0);
			expect(files.size).toBe(0);
			expect(held.size).toBe(0);
		} }), { navigator: { storage, locks } });
	});

	test("a browser that cannot encode the video fails the export at once, before any frame or file", () => {
		const { storage, files } = fakeDisk();
		const { locks, held } = fakeLocks();
		const asked: (string | undefined)[] = [];
		class NoVideoEncoder {
			static isConfigSupported = async (config: VideoEncoderConfig) => {
				asked.push(config.hardwareAcceleration);
				return { supported: false, config };
			};
		}
		return withCanvas(async () => {
			const render = spyOn(CanvasRenderer.prototype, "render").mockResolvedValue(undefined);
			try {
				const exporter = new SceneExporter({ width: 1920, height: 1080, fps: { numerator: 30, denominator: 1 }, format: "mp4", quality: "high" });
				const error = await exporter.export({ rootNode: new RootNode({ duration: T(1) }) }).then(() => null, (failure: unknown) => failure);
				expect(getExportFailure(error).issue).toEqual({ kind: "encoderUnsupported", format: "mp4", width: 1920, height: 1080 });
				// Asked as the browser prefers, then in software.
				expect(asked).toEqual([undefined, "prefer-software"]);
				expect(render).not.toHaveBeenCalled();
				expect(files.size).toBe(0);
				expect(held.size).toBe(0);
			} finally {
				render.mockRestore();
			}
		}, { VideoEncoder: NoVideoEncoder, navigator: { storage, locks } });
	});

	test("a step that never settles fails the export as stalled, naming the frame, its time and the stage", () =>
		withCanvas(async () => {
			// The third frame never finishes drawing.
			let stuck: AbortSignal | undefined;
			const render = spyOn(CanvasRenderer.prototype, "render").mockImplementation(({ time, signal }) => {
				if (time < T(2 / 30)) return Promise.resolve();
				stuck = signal;
				return new Promise<void>(() => {});
			});
			const start = spyOn(Output.prototype, "start").mockResolvedValue(undefined);
			const close = spyOn(CanvasSource.prototype, "close").mockImplementation(() => {});
			const cancel = spyOn(Output.prototype, "cancel").mockResolvedValue(undefined);
			const add = spyOn(CanvasSource.prototype, "add").mockResolvedValue(undefined);
			try {
				const began = Date.now();
				const error = await new SceneExporter({ width: 16, height: 16, fps: { numerator: 30, denominator: 1 }, format: "mp4", quality: "high", stallMs: 50 })
					.export({ rootNode: new RootNode({ duration: T(2) }) })
					.then(() => null, (failure: unknown) => failure);
				expect(error).toMatchObject({ name: "ExportStalled", stage: "rendering", frame: { index: 2 } });
				expect((error as Error).message).toContain("stalled at frame 3 (0.07 s): rendering did not finish");
				// The stuck frame is told to stop: the shared render queue lets it go (render-queue.ts).
				expect(stuck?.aborted).toBe(true);
				expect(Date.now() - began).toBeLessThan(2000);
				expect(cancel).toHaveBeenCalled();
				// Encoding that never settles is caught the same way.
				render.mockImplementation(() => Promise.resolve());
				add.mockImplementation(() => new Promise<void>(() => {}));
				const encoding = await new SceneExporter({ width: 16, height: 16, fps: { numerator: 30, denominator: 1 }, format: "mp4", quality: "high", stallMs: 50 })
					.export({ rootNode: new RootNode({ duration: T(1) }) })
					.then(() => null, (failure: unknown) => failure);
				expect(encoding).toMatchObject({ name: "ExportStalled", stage: "encoding video", frame: { index: 0 } });
			} finally {
				add.mockRestore();
				cancel.mockRestore();
				close.mockRestore();
				start.mockRestore();
				render.mockRestore();
			}
		}));

	test("a step that waits while the page is in the background fails as paused there, not as a clip to check (#1444)", () => {
		class TestCanvas {
			width = 0;
			height = 0;
		}
		// A page in the background (another app, the screen off) the whole time the third frame waits.
		const hiddenPage = { createElement: () => new TestCanvas(), visibilityState: "hidden", addEventListener: () => {} };
		return withCanvas(async () => {
			const render = spyOn(CanvasRenderer.prototype, "render").mockImplementation(({ time }) =>
				time < T(2 / 30) ? Promise.resolve() : new Promise<void>(() => {}));
			const start = spyOn(Output.prototype, "start").mockResolvedValue(undefined);
			const close = spyOn(CanvasSource.prototype, "close").mockImplementation(() => {});
			const cancel = spyOn(Output.prototype, "cancel").mockResolvedValue(undefined);
			const add = spyOn(CanvasSource.prototype, "add").mockResolvedValue(undefined);
			try {
				const error = await new SceneExporter({ width: 16, height: 16, fps: { numerator: 30, denominator: 1 }, format: "mp4", quality: "high", stallMs: 50 })
					.export({ rootNode: new RootNode({ duration: T(2) }) })
					.then(() => null, (failure: unknown) => failure);
				expect(error).toMatchObject({ name: "ExportStalled", stage: "rendering", frame: { index: 2 }, background: true });
				expect((error as Error).message).toStartWith("The export paused at frame 3 (0.07 s) while this page was in the background");
				expect(getExportFailure(error).issue).toEqual({ kind: "pausedInBackground" });
			} finally {
				add.mockRestore();
				cancel.mockRestore();
				close.mockRestore();
				start.mockRestore();
				render.mockRestore();
			}
		}, { HTMLCanvasElement: TestCanvas, document: hiddenPage });
	});

	test("frames that turn black where a picture should show stop the export with the time it began", () =>
		withCanvas(async () => {
			let rendered = 0;
			// Once the graphics device stops drawing, every frame is black, the ones drawn again included.
			let dead = false;
			let diesAt = T(2);
			const render = spyOn(CanvasRenderer.prototype, "render").mockImplementation(async ({ time }) => {
				rendered = time;
				dead ||= time >= diesAt;
			});
			const start = spyOn(Output.prototype, "start").mockResolvedValue(undefined);
			const close = spyOn(CanvasSource.prototype, "close").mockImplementation(() => {});
			const finalize = spyOn(Output.prototype, "finalize").mockResolvedValue(undefined);
			const cancel = spyOn(Output.prototype, "cancel").mockResolvedValue(undefined);
			const add = spyOn(CanvasSource.prototype, "add").mockResolvedValue(undefined);
			const sample = () => Uint8ClampedArray.from(dead ? [0, 0, 0, 255] : [200, 120, 40, 255]);
			const run = (pictureAt: (time: number) => boolean) => new SceneExporter({
				width: 16, height: 16, fps: { numerator: 30, denominator: 1 }, format: "mp4", quality: "high", pictureCheck: { pictureAt, sample },
			}).export({ rootNode: new RootNode({ duration: T(20) }) });
			try {
				const stopped = await run(() => true).then(() => null, (error: unknown) => error);
				expect(stopped).toBeInstanceOf(Error);
				expect((stopped as Error).message).toContain("black from 2.00 s");
				// It stopped about three seconds in, not at the end of the 20 s.
				expect(render.mock.calls.every(([{ time }]) => time < T(6))).toBe(true);
				// A device that never drew stops it too: the plain white frame comes out black as well.
				dead = false;
				diesAt = T(0);
				const never = await run(() => true).then(() => null, (error: unknown) => error);
				expect((never as Error).message).toContain("black from 0.00 s");
				// Black where nothing should show (a gap) is left alone.
				dead = false;
				diesAt = T(2);
				expect(await run((time) => time < T(2))).toBeNull();
			} finally {
				add.mockRestore();
				cancel.mockRestore();
				finalize.mockRestore();
				close.mockRestore();
				start.mockRestore();
				render.mockRestore();
			}
		}));

	test("black in the footage (a dark lead-in, a fade to black) does not stop the export: the device still draws", () =>
		withCanvas(async () => {
			let drawn: { node: unknown; time: number } = { node: null, time: 0 };
			const render = spyOn(CanvasRenderer.prototype, "render").mockImplementation(async ({ node, time }) => {
				drawn = { node, time };
			});
			const start = spyOn(Output.prototype, "start").mockResolvedValue(undefined);
			const close = spyOn(CanvasSource.prototype, "close").mockImplementation(() => {});
			const finalize = spyOn(Output.prototype, "finalize").mockResolvedValue(undefined);
			const cancel = spyOn(Output.prototype, "cancel").mockResolvedValue(undefined);
			// What was on the canvas when each frame went to the encoder.
			const encoded: Array<{ seconds: number; drawn: { node: unknown; time: number } }> = [];
			const add = spyOn(CanvasSource.prototype, "add").mockImplementation(async (seconds) => {
				encoded.push({ seconds, drawn });
			});
			const run = async (black: (time: number) => boolean) => {
				encoded.length = 0;
				render.mockClear();
				const rootNode = new RootNode({ duration: T(12) });
				// The footage is black where `black` says; anything else drawn (the plain white frame) is lit.
				const sample = () => Uint8ClampedArray.from(drawn.node === rootNode && black(drawn.time) ? [0, 0, 0, 255] : [200, 120, 40, 255]);
				const result = await new SceneExporter({
					width: 16, height: 16, fps: { numerator: 30, denominator: 1 }, format: "mp4", quality: "high", pictureCheck: { pictureAt: () => true, sample },
				}).export({ rootNode });
				return { result, rootNode };
			};
			try {
				// Lit until 2 s, black from 2 s to 9 s, lit again.
				const fade = await run((time) => time >= T(2) && time < T(9));
				expect(fade.result).toBeNull();
				expect(encoded).toHaveLength(360);
				// The lit frame at 1.5 s was drawn again once, at 5 s, to see the device still draws; the next check
				// would wait 6 s, and the footage lit up again before.
				expect(render.mock.calls.filter(([{ time }], index) => index > 150 && time === T(1.5))).toHaveLength(1);
				// Every frame went to the encoder with its own picture, not the one drawn again.
				expect(encoded.every(({ seconds, drawn }) => drawn.node === fade.rootNode && Math.abs(drawn.time / TICKS_PER_SECOND - seconds) < 0.001)).toBe(true);
				// Black from the very start: the plain white frame shows the device draws.
				const leadIn = await run((time) => time < T(4));
				expect(leadIn.result).toBeNull();
				expect(encoded).toHaveLength(360);
				expect(render.mock.calls.some(([{ node }]) => node !== leadIn.rootNode)).toBe(true);
				expect(encoded.every(({ seconds, drawn }) => drawn.node === leadIn.rootNode && Math.abs(drawn.time / TICKS_PER_SECOND - seconds) < 0.001)).toBe(true);
			} finally {
				add.mockRestore();
				cancel.mockRestore();
				finalize.mockRestore();
				close.mockRestore();
				start.mockRestore();
				render.mockRestore();
			}
		}));

	test("a one-hour fractional-rate export rounds each render time independently", () =>
		withCanvas(async () => {
			let count = 0;
			let lastRender = -1;
			let lastSampleEnd = -1;
			const render = spyOn(CanvasRenderer.prototype, "render").mockImplementation(async ({ time }) => {
				lastRender = time;
			});
			const start = spyOn(Output.prototype, "start").mockResolvedValue(undefined);
			const close = spyOn(CanvasSource.prototype, "close").mockImplementation(() => {});
			const finalize = spyOn(Output.prototype, "finalize").mockResolvedValue(undefined);
			const add = spyOn(CanvasSource.prototype, "add").mockImplementation(async (timestamp, duration = 0) => {
				count++;
				lastSampleEnd = timestamp + duration;
			});
			try {
				const fps = { numerator: 2997, denominator: 100 };
				const exporter = new SceneExporter({ width: 16, height: 16, fps, format: "mp4", quality: "high" });
				await exporter.export({ rootNode: new RootNode({ duration: T(3600) }) });
				expect(count).toBe(107_892);
				expect(lastRender).toBe(431_995_996);
				expect(lastSampleEnd).toBeCloseTo(3600, 8);
			} finally {
				add.mockRestore();
				finalize.mockRestore();
				close.mockRestore();
				start.mockRestore();
				render.mockRestore();
			}
		}));

	test("a part draws its own frames, and the video starts at 0 (#1987)", () =>
		withCanvas(async () => {
			const drawn: number[] = [], samples: number[][] = [];
			const render = spyOn(CanvasRenderer.prototype, "render").mockImplementation(async ({ time }) => { drawn.push(time); });
			const start = spyOn(Output.prototype, "start").mockResolvedValue(undefined);
			const close = spyOn(CanvasSource.prototype, "close").mockImplementation(() => {});
			const finalize = spyOn(Output.prototype, "finalize").mockResolvedValue(undefined);
			const add = spyOn(CanvasSource.prototype, "add").mockImplementation(async (timestamp, duration = 0) => { samples.push([timestamp, timestamp + duration]); });
			try {
				const exporter = new SceneExporter({ width: 16, height: 16, fps: { numerator: 30, denominator: 1 }, format: "mp4", quality: "high" });
				await exporter.export({ rootNode: new RootNode({ duration: T(10) }), range: { start: T(3), end: T(6) } });
				expect(drawn.length).toBe(90);
				expect(drawn[0]).toBe(T(3));
				expect(drawn.at(-1)).toBe(T(3 + 89 / 30));
				expect(samples[0][0]).toBe(0);
				expect(samples.at(-1)?.[1]).toBeCloseTo(3, 8);
			} finally {
				for (const spy of [add, finalize, close, start, render]) spy.mockRestore();
			}
		}));

	test("a first variable-delay GIF keeps an export sample in every short frame", () =>
		withCanvas(async () => {
			EditorCore.reset();
			const editor = EditorCore.getInstance();
			editor.save.stop();
			const { InsertElementCommand } = await import("@/commands");
			const { buildElementFromMedia } = await import("@/timeline/element-utils");
			const scene: TScene = {
				id: "gif-scene", name: "GIF", isMain: true, bookmarks: [],
				createdAt: new Date(0), updatedAt: new Date(0),
				tracks: { main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: [], audio: [] },
			};
			const fps = { numerator: 30, denominator: 1 };
			const project = {
				metadata: { id: "gif-project", name: "GIF" }, scenes: [scene], currentSceneId: scene.id,
				settings: { fps, canvasSize: { width: 16, height: 16 } },
			} as TProject;
			editor.project.setActiveProject({ project });
			editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
			const file = new File(["converted"], "animation.webm", { type: "video/webm" });
			const asset = { id: "gif", name: file.name, type: "video" as const, file, fps: 20, hasVariableGifDelay: true };
			editor.media.setAssets({ assets: [asset] });
			const stubs = [
				spyOn(CanvasRenderer.prototype, "render").mockResolvedValue(undefined),
				spyOn(Output.prototype, "start").mockResolvedValue(undefined),
				spyOn(Output.prototype, "finalize").mockResolvedValue(undefined),
				spyOn(CanvasSource.prototype, "add").mockResolvedValue(undefined),
				spyOn(CanvasSource.prototype, "close").mockImplementation(() => {}),
			] as const;
			try {
				editor.command.execute({ command: new InsertElementCommand({
					element: buildElementFromMedia({ mediaId: asset.id, mediaType: asset.type, name: asset.name, startTime: T(0), duration: T(0.45) }),
					placement: { mode: "explicit", trackId: scene.tracks.main.id },
				}) });
				const rate = editor.project.getActive().settings.fps;
				const [clip] = editor.scenes.getActiveScene().tracks.main.elements;
				const exporter = new SceneExporter({ width: 16, height: 16, fps: rate, format: "mp4", quality: "high" });
				await exporter.export({ rootNode: new RootNode({ duration: clip.duration }) });
				const samples = stubs[0].mock.calls.map(([{ time }]) => time);
				// Each 150 ms loop has a 40 ms frame after its first 60 ms hold.
				for (const loop of [0, 1, 2]) {
					const start = T(0.15 * loop + 0.06);
					const end = T(0.15 * loop + 0.10);
					expect(samples.some((time) => time >= start && time < end)).toBe(true);
				}
				expect(rate).toEqual(fps);
			} finally {
				for (const stub of stubs) stub.mockRestore();
				EditorCore.reset();
			}
		}));
});

test("abort during a later audio encoder write cancels the muxer without waiting for the write", () =>
	withCanvas(async () => {
		const started = Promise.withResolvers<void>();
		const write = Promise.withResolvers<void>();
		const controller = new AbortController();
		const first = new AudioBuffer({ length: 44100, sampleRate: 44100, numberOfChannels: 2 });
		async function* blocks() { yield first; }
		const start = spyOn(Output.prototype, "start").mockResolvedValue(undefined);
		const cancel = spyOn(Output.prototype, "cancel").mockResolvedValue(undefined);
		const render = spyOn(CanvasRenderer.prototype, "render").mockResolvedValue(undefined);
		const video = spyOn(CanvasSource.prototype, "add").mockResolvedValue(undefined);
		const add = spyOn(AudioBufferSource.prototype, "add").mockResolvedValueOnce(undefined).mockImplementation(() => {
			started.resolve();
			return write.promise;
		});
		try {
			const exporter = new SceneExporter({
				width: 16, height: 16, fps: { numerator: 24, denominator: 1 }, format: "webm", quality: "high",
				audio: { first, blocks: blocks() },
			});
			const exporting = exporter.export({ rootNode: new RootNode({ duration: T(2) }), signal: controller.signal });
			await started.promise;
			controller.abort();
			expect(await exporting).toBeNull();
			expect(cancel).toHaveBeenCalledTimes(1);
			expect(add).toHaveBeenCalledTimes(2);
			expect(video).toHaveBeenCalledTimes(24);
		} finally {
			write.resolve();
			start.mockRestore();
			cancel.mockRestore();
			add.mockRestore();
			video.mockRestore();
			render.mockRestore();
		}
	}));

test("a late codec support result cannot initialize an audio encoder after cancellation", async () => {
	const requested = Promise.withResolvers<void>();
	const support = Promise.withResolvers<AudioEncoderSupport>();
	const constructed = mock(() => {});
	class DelayedAudioEncoder {
		static isConfigSupported() {
			requested.resolve();
			return support.promise;
		}
		constructor() {
			constructed();
			throw new Error("Encoder constructed after cancellation");
		}
	}

	await withCanvas(async () => {
		const controller = new AbortController();
		const first = new AudioBuffer({ length: 44_100, sampleRate: 44_100, numberOfChannels: 2 });
		async function* blocks() {}
		const add = spyOn(AudioBufferSource.prototype, "add");
		try {
			const exporter = new SceneExporter({
				width: 16, height: 16, fps: { numerator: 24, denominator: 1 }, format: "webm", quality: "high",
				audio: { first, blocks: blocks() },
			});
			const exporting = exporter.export({ rootNode: new RootNode({ duration: T(1) }), signal: controller.signal });
			await requested.promise;
			controller.abort();
			support.resolve({ supported: true });
			expect(await exporting).toBeNull();

			const write = add.mock.results[0];
			if (!write || write.type !== "return") throw new Error("Expected an audio write");
			await expect(write.value).rejects.toThrow(/cancel/i);
			expect(constructed).not.toHaveBeenCalled();
		} finally {
			support.resolve({ supported: false });
			add.mockRestore();
		}
	}, { AudioEncoder: DelayedAudioEncoder });
});

describe("export requests", () => {
	test("defaults and checks", () => {
		expect(parseExportRequest({ rev: "e1" })).toEqual({ rev: "e1", format: "mp4", quality: "very_high", includeAudio: true, allowMissing: false });
		expect(parseExportRequest({ rev: "e2", format: "webm", quality: "very_high", fps: 60, includeAudio: false, name: "final", projectId: "p" })).toMatchObject({ format: "webm", fps: 60, includeAudio: false, name: "final", projectId: "p" });
		expect(parseExportRequest({ rev: "e3", format: "mov" })).toContain("format");
		expect(parseExportRequest({ rev: "e4", fps: 0 })).toContain("fps");
		expect(parseExportRequest({ rev: "e5", name: "../.." })).toContain("name");
		expect(parseExportRequest({ rev: "bad rev" })).toBeNull();
		expect(parseExportRequest(null)).toBeNull();
	});

	test("a pace: gentle pauses after every frame, fast never, unset keeps the caller's rule (#1974)", () => {
		expect(parseExportRequest({ rev: "p1", pace: "gentle" })).toMatchObject({ pace: "gentle" });
		expect(parseExportRequest({ rev: "p2", pace: "fast", format: "gif" })).toMatchObject({ pace: "fast" });
		expect(parseExportRequest({ rev: "p3" })).not.toHaveProperty("pace");
		expect(parseExportRequest({ rev: "p4", pace: "slow" })).toBe("pace must be gentle or fast");
		const rule = () => false;
		expect(exportMakeRoom("gentle", rule)?.()).toBe(true);
		expect(exportMakeRoom("gentle", undefined)?.()).toBe(true);
		expect(exportMakeRoom("fast", rule)).toBeUndefined();
		expect(exportMakeRoom(undefined, rule)).toBe(rule);
	});

	test("a loudness target in LUFS, within range and only with audio", () => {
		expect(parseExportRequest({ rev: "l1", loudness: -14 })).toMatchObject({ loudness: -14, includeAudio: true });
		expect(parseExportRequest({ rev: "l2" })).not.toHaveProperty("loudness");
		for (const loudness of [-41, -4, "-14", Number.NaN]) expect(parseExportRequest({ rev: "l3", loudness })).toContain("loudness must be -40 to -5 LUFS");
		expect(parseExportRequest({ rev: "l4", loudness: -14, includeAudio: false })).toContain("loudness needs the audio");
	});

	test("a part of the timeline from start to end, in seconds (#1987)", () => {
		expect(parseExportRequest({ rev: "r1", start: 3, end: 6.5 })).toMatchObject({ start: 3, end: 6.5 });
		expect(parseExportRequest({ rev: "r2", end: 6, format: "gif" })).toMatchObject({ end: 6 });
		expect(parseExportRequest({ rev: "r3" })).not.toHaveProperty("start");
		for (const start of [-1, "3", Number.NaN]) expect(parseExportRequest({ rev: "r4", start })).toBe("start must be a time on the timeline in seconds");
		expect(parseExportRequest({ rev: "r5", start: 3, end: 3 })).toBe("end must be after start");
		expect(parseExportRequest({ rev: "r6", end: 0 })).toBe("end must be after start");
	});

	test("a WAV is only the sound: a loudness and a part, but nothing about a picture (#1987)", () => {
		expect(parseExportRequest({ rev: "w1", format: "wav", loudness: -16, start: 2 })).toEqual({
			rev: "w1", format: "wav", quality: "very_high", includeAudio: true, allowMissing: false, loudness: -16, start: 2,
		});
		expect(parseExportRequest({ rev: "w2", format: "wav", size: 540, quality: "low" })).toBe("format wav is only the sound: leave size, quality out");
		expect(parseExportRequest({ rev: "w3", format: "wav", includeAudio: false })).toContain("leave includeAudio out");
		expect(parseExportRequest({ rev: "w4", format: "wav", gif: {} })).toBe("gif needs format gif");
	});

	test("a request read once reads the same again: a render job's goes to its page that way", () => {
		for (const request of [
			{ format: "gif", gif: { width: 320 }, start: 1 }, { format: "wav", loudness: -16, end: 4 }, { preview: true, subtitles: "srt" },
			{ format: "webm", quality: "low", fps: 60, size: 720, bitrate: 8, loudness: -14, sceneId: "main", pace: "gentle", start: 1, end: 2 },
		]) {
			const read = parseExportRequest({ rev: "a1", ...request });
			expect(read).toMatchObject({ rev: "a1" });
			expect(parseExportRequest(JSON.parse(JSON.stringify(read)))).toEqual(read);
		}
	});

	test("a GIF takes its size and frame rate from gif, and has no sound", () => {
		expect(parseExportRequest({ rev: "g1", format: "gif" })).toEqual({
			rev: "g1", format: "gif", quality: "very_high", includeAudio: false, allowMissing: false,
			gif: { width: 480, fps: 15, loop: true, colors: "smaller" },
		});
		expect(parseExportRequest({ rev: "g2", format: "gif", gif: { width: 320, loop: false, colors: "better" } }))
			.toMatchObject({ gif: { width: 320, fps: 15, loop: false, colors: "better" } });
		// The video's own size, frame rate and sound settings are refused, naming what to use instead.
		expect(parseExportRequest({ rev: "g3", format: "gif", size: 540, fps: 30, quality: "low" })).toBe("with format gif, set gif.width, gif.fps and gif.colors instead of size, fps, quality");
		expect(parseExportRequest({ rev: "g4", format: "gif", preview: true })).toContain("instead of preview");
		expect(parseExportRequest({ rev: "g5", format: "gif", includeAudio: true })).toContain("no sound");
		expect(parseExportRequest({ rev: "g6", gif: { width: 320 } })).toBe("gif needs format gif");
		expect(parseExportRequest({ rev: "g7", format: "gif", gif: { width: 32 } })).toContain("gif.width");
		expect(parseExportRequest({ rev: "g8", format: "gif", gif: { fps: 12.5 } })).toContain("gif.fps");
		expect(parseExportRequest({ rev: "g9", format: "gif", gif: { colors: "best" } })).toContain("gif.colors");
		expect(parseExportRequest({ rev: "g10", format: "gif", gif: [] })).toContain("gif must be an object");
	});

	test("a smaller video for reviews: size, or preview for 540 at low quality", () => {
		expect(parseExportRequest({ rev: "p1", preview: true })).toMatchObject({ size: 540, quality: "low" });
		expect(parseExportRequest({ rev: "p2", preview: true, size: 720, quality: "medium" })).toMatchObject({ size: 720, quality: "medium" });
		expect(parseExportRequest({ rev: "p3", size: 360 })).toMatchObject({ size: 360, quality: "very_high" });
		expect(parseExportRequest({ rev: "p4" })).not.toHaveProperty("size");
		for (const size of [100, 5000, 540.5, "540"]) expect(parseExportRequest({ rev: "p5", size })).toContain("size");
		expect(parseExportRequest({ rev: "p6", preview: "yes" })).toContain("preview");
	});

	test("the scaled video keeps the canvas shape with even sides", () => {
		expect(exportOutputSize({ canvas: { width: 1080, height: 1920 }, size: 540 })).toEqual({ width: 540, height: 960, scale: 0.5 });
		expect(exportOutputSize({ canvas: { width: 1920, height: 1080 }, size: 540 })).toEqual({ width: 960, height: 540, scale: 0.5 });
		// 4:5 at 540 would be 540 x 675: the nearest even pair is taken instead.
		const portrait = exportOutputSize({ canvas: { width: 1080, height: 1350 }, size: 540 });
		expect([portrait.width % 2, portrait.height % 2]).toEqual([0, 0]);
		expect(Math.abs(portrait.width / portrait.height - 1080 / 1350)).toBeLessThan(0.005);
		// Unset, or the canvas's own shorter side, means the canvas.
		expect(exportOutputSize({ canvas: { width: 1280, height: 720 } })).toEqual({ width: 1280, height: 720, scale: 1 });
		expect(exportOutputSize({ canvas: { width: 1280, height: 720 }, size: 720 })).toEqual({ width: 1280, height: 720, scale: 1 });
	});

	test("a size above the canvas draws the same layout larger", () => {
		expect(exportOutputSize({ canvas: { width: 1920, height: 1080 }, size: 1440 })).toEqual({ width: 2560, height: 1440, scale: 4 / 3 });
		expect(exportOutputSize({ canvas: { width: 1280, height: 720 }, size: 1080 })).toEqual({ width: 1920, height: 1080, scale: 1.5 });
		expect(exportOutputSize({ canvas: { width: 1080, height: 1920 }, size: 2160 })).toEqual({ width: 2160, height: 3840, scale: 2 });
		// Too large for the device: refused, never drawn smaller than asked.
		const big = exportOutputSize({ canvas: { width: 1920, height: 1080 }, size: 4320 });
		expect(exportSizeIssue(big, 4096)).toEqual({ kind: "sizeOverLimit", width: 7680, height: 4320, max: 4096 });
		expect(exportSizeIssue(exportOutputSize({ canvas: { width: 1920, height: 1080 }, size: 2160 }), 4096)).toBeUndefined();
		// A smaller copy never trips it, and an unknown limit is not guessed.
		expect(exportSizeIssue(exportOutputSize({ canvas: { width: 8000, height: 4500 }, size: 540 }), 4096)).toBeUndefined();
		expect(exportSizeIssue(big, undefined)).toBeUndefined();
		expect(parseExportRequest({ rev: "u1", size: 1440 })).toMatchObject({ size: 1440 });
	});

	test("presets follow the video size and the frame rate; the encoder holds the rate constant", () => {
		const at = (quality: "low" | "high" | "very_high", width: number, height: number, fps: number, codec: "avc" | "vp9" = "avc", bitrate?: number) =>
			exportVideoBitrate({ quality, codec, width, height, fps, bitrate });
		expect(at("very_high", 1920, 1080, 30)).toEqual({ bitrate: 12_000_000, mode: "constant" });
		expect(at("high", 1920, 1080, 30)).toEqual({ bitrate: 6_000_000, mode: "constant" });
		// 60 fps gets as many bits per frame as 30; 24 and 25 fps are not cut below the 30 fps rate.
		expect(at("very_high", 1920, 1080, 60).bitrate).toBe(24_000_000);
		expect(at("very_high", 1920, 1080, 24).bitrate).toBe(12_000_000);
		expect(at("very_high", 2560, 1440, 30).bitrate).toBeGreaterThan(20_000_000);
		expect(at("very_high", 1920, 1080, 30, "vp9").bitrate).toBe(7_200_000);
		expect(at("low", 1920, 1080, 60, "avc", 24)).toEqual({ bitrate: 24_000_000, mode: "constant" });
	});

	test("a larger size chosen before the canvas grew past it is dropped, not used to shrink the export", () => {
		const hd = { width: 1920, height: 1080 };
		expect(offeredExportSize(hd, 1440)).toBe(1440);
		expect(offeredExportSize(hd, undefined)).toBeUndefined();
		// The canvas grew to 4K: 1440 would be smaller than the canvas, and the choice is no longer shown.
		expect(offeredExportSize({ width: 3840, height: 2160 }, 1440)).toBeUndefined();
		expect(exportOutputSize({ canvas: { width: 3840, height: 2160 }, size: offeredExportSize({ width: 3840, height: 2160 }, 1440) })).toMatchObject({ width: 3840, height: 2160, scale: 1 });
		// To 1440p: only 4K is offered, so 1080 is dropped and 4K stays.
		expect(offeredExportSize({ width: 2560, height: 1440 }, 1080)).toBeUndefined();
		expect(offeredExportSize({ width: 2560, height: 1440 }, 2160)).toBe(2160);
		expect(offeredExportSize(undefined, 1440)).toBeUndefined();
	});

	test("the bitrate used is reported against the one given; below it, the export says why", () => {
		// 56 s at 24 Mbps requested; the encoder used 4.58 Mbps on flat graphics.
		const flat = videoBitrateReport({ requestedMbps: 24, targetBps: 24_000_000, encodedBytes: (4_580_000 * 56) / 8, seconds: 56 });
		expect(flat).toMatchObject({ requestedMbps: 24, targetMbps: 24, measuredMbps: 4.58 });
		expect(flat.note).toContain("needed fewer bits");
		// Detailed footage fills it; a preset has no requested rate.
		expect(videoBitrateReport({ targetBps: 12_000_000, encodedBytes: (11_900_000 * 10) / 8, seconds: 10 })).toEqual({ targetMbps: 12, measuredMbps: 11.9 });
		expect(videoBitrateReport({ targetBps: 12_000_000, encodedBytes: (11_900_000 * 10) / 8, seconds: 10, encoder: "software" }).encoder).toBe("software");
		expect(videoBitrateReport({ targetBps: 6_000_000, encodedBytes: 100, seconds: 0 })).toMatchObject({ measuredMbps: 0 });
	});

	test("a bitrate in Mbps: checked, and passed on", () => {
		expect(parseExportRequest({ rev: "b1", bitrate: 24 })).toMatchObject({ bitrate: 24 });
		expect(parseExportRequest({ rev: "b2" })).not.toHaveProperty("bitrate");
		for (const bitrate of [0.1, 500, "24", Number.NaN]) expect(parseExportRequest({ rev: "b3", bitrate })).toContain("bitrate");
	});

	test("the exporter draws at the scale it is given", async () => {
		await withCanvas(async () => {
			const exporter = new SceneExporter({ width: 1080, height: 1920, renderScale: 0.5, fps: { numerator: 30, denominator: 1 }, format: "mp4", quality: "low" });
			const renderer = (exporter as unknown as { renderer: { outputWidth: number; outputHeight: number } }).renderer;
			expect([renderer.outputWidth, renderer.outputHeight]).toEqual([540, 960]);
			// Larger than the canvas, with the bitrate for the size it draws and its frame rate.
			const sharper = new SceneExporter({ width: 1920, height: 1080, renderScale: 4 / 3, fps: { numerator: 60, denominator: 1 }, format: "mp4", quality: "very_high" });
			const drawn = (sharper as unknown as { renderer: { outputWidth: number; outputHeight: number } }).renderer;
			expect([drawn.outputWidth, drawn.outputHeight]).toEqual([2560, 1440]);
			expect(sharper.videoBitrate()).toEqual(exportVideoBitrate({ quality: "very_high", codec: "avc", width: 2560, height: 1440, fps: 60 }));
			const held = new SceneExporter({ width: 1920, height: 1080, fps: { numerator: 30, denominator: 1 }, format: "mp4", quality: "high", bitrate: 18 });
			expect(held.videoBitrate()).toEqual({ bitrate: 18_000_000, mode: "constant" });
		});
	});

	test("file names keep letters and digits (any language) and never name a folder or a device", () => {
		expect(safeName("Klip: lucu / banget?")).toBe("Klip- lucu - banget");
		expect(safeName("../../etc")).toBe("etc");
		expect(safeName("con")).toBe("con_");
		expect(safeName("NUL.backup")).toBe("NUL_.backup");
		expect(safeName("COM1")).toBe("COM1_");
		expect(safeName("console")).toBe("console");
		expect(defaultExportName("Ulang tahun", new Date(2026, 10, 20, 14, 5, 9))).toBe("Ulang tahun 2026-11-20 14-05-09");
	});
});

describe("saving an export", () => {
	const body = (text: string) => new Blob([text]).stream();
	async function inTempDir(run: (dir: string, fs: typeof import("node:fs").promises, path: typeof import("node:path")) => Promise<void>) {
		const os = await import("node:os");
		const fs = (await import("node:fs")).promises;
		const path = await import("node:path");
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "exports-"));
		try {
			await run(dir, fs, path);
		} finally {
			await fs.rm(dir, { recursive: true, force: true });
		}
	}

	test("streams into the exports folder and never overwrites an earlier export", () =>
		inTempDir(async (dir, fs, path) => {
			expect(await saveExport({ dir, name: "final", format: "mp4", body: body("one") })).toEqual({ file: "final.mp4", bytes: 3 });
			expect(await saveExport({ dir, name: "final", format: "mp4", body: body("two") })).toEqual({ file: "final (2).mp4", bytes: 3 });
			expect(await fs.readFile(path.join(dir, "final.mp4"), "utf8")).toBe("one");
			expect(await saveExport({ dir, name: "x", format: "mov", body: body("no") })).toMatchObject({ status: 400 });
			expect(await saveExport({ dir, name: "loop", format: "gif", body: body("gif") })).toEqual({ file: "loop.gif", bytes: 3 });
			expect((await fs.readdir(dir)).sort()).toEqual(["final (2).mp4", "final.mp4", "loop.gif"]);
		}));

	test("an export that arrives shorter or longer than its declared length is not saved", () =>
		inTempDir(async (dir, fs) => {
			expect(await saveExport({ dir, name: "cut", format: "mp4", body: body("one"), expectedBytes: 10_485_760 })).toEqual({ error: "The export arrived incomplete: 3 of 10485760 bytes", status: 400 });
			expect(await saveExport({ dir, name: "long", format: "mp4", body: body("one"), expectedBytes: 2 })).toMatchObject({ status: 400 });
			expect(await fs.readdir(dir)).toEqual([]);
			expect(await saveExport({ dir, name: "whole", format: "mp4", body: body("one"), expectedBytes: 3 })).toEqual({ file: "whole.mp4", bytes: 3 });
		}));

	test("two saves of one name at once both keep their own file", () =>
		inTempDir(async (dir, fs, path) => {
			const saved = await Promise.all([saveExport({ dir, name: "same", format: "mp4", body: body("a") }), saveExport({ dir, name: "same", format: "mp4", body: body("b") })]);
			const files = saved.map((s) => ("file" in s ? s.file : s.error)).sort();
			expect(files).toEqual(["same (2).mp4", "same.mp4"]);
			const contents = await Promise.all(files.map((f) => fs.readFile(path.join(dir, f), "utf8")));
			expect(contents.sort()).toEqual(["a", "b"]);
		}));

	test("a full disk says so, with the space left, and leaves no partial file", () =>
		inTempDir(async (dir, fs) => {
			const full = () => Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
			let sent = false;
			const failing = new ReadableStream<Uint8Array>({
				pull(controller) {
					if (!sent) { sent = true; controller.enqueue(new TextEncoder().encode("part")); }
					else controller.error(full());
				},
			});
			const saved = await saveExport({ dir, name: "final", format: "mp4", body: failing });
			expect(saved).toMatchObject({ status: 507 });
			expect("error" in saved && saved.error).toStartWith("The disk the exports folder is on is full");
			expect(await fs.readdir(dir)).toEqual([]);
			// Full while the finished file gets its name.
			const publishing = await saveExport({ dir, name: "final", format: "mp4", body: body("one"), beforePublish: async () => { throw full(); } });
			expect(publishing).toMatchObject({ status: 507 });
			expect(await fs.readdir(dir)).toEqual([]);
		}));

	test("refuses a body over the limit and leaves nothing behind", () =>
		inTempDir(async (dir, fs) => {
			expect(await saveExport({ dir, name: "big", format: "mp4", body: body("too long"), maxBytes: 3 })).toMatchObject({ status: 413 });
			expect(await fs.readdir(dir)).toEqual([]);
		}));

	test("refuses an exports folder that is a link", () =>
		inTempDir(async (dir, fs, path) => {
			const real = path.join(dir, "elsewhere");
			const link = path.join(dir, "exports");
			await fs.mkdir(real);
			await fs.symlink(real, link, "junction");
			expect(await saveExport({ dir: link, name: "x", format: "mp4", body: body("x") })).toMatchObject({ status: 403 });
			expect(await fs.readdir(real)).toEqual([]);
		}));

	test("works where hard links are not supported (FAT, exFAT, network drives)", async () => {
		const fsModule = await import("node:fs");
		const noLinks = spyOn(fsModule.promises, "link").mockImplementation(async () => {
			throw Object.assign(new Error("not supported"), { code: "EPERM" });
		});
		try {
			await inTempDir(async (dir, fs, path) => {
				expect(await saveExport({ dir, name: "f", format: "webm", body: body("one") })).toEqual({ file: "f.webm", bytes: 3 });
				expect(await saveExport({ dir, name: "f", format: "webm", body: body("two") })).toEqual({ file: "f (2).webm", bytes: 3 });
				expect(await fs.readFile(path.join(dir, "f.webm"), "utf8")).toBe("one");
				expect(await fs.readFile(path.join(dir, "f (2).webm"), "utf8")).toBe("two");
				expect((await fs.readdir(dir)).sort()).toEqual(["f (2).webm", "f.webm"]);
			});
		} finally {
			noLinks.mockRestore();
		}
	});

	test("request texts are limited while they are read", async () => {
		const post = (text: string, headers?: Record<string, string>) => new Request("http://x/", { method: "POST", body: text, headers });
		expect(await readTextLimited(post("hello"), 10)).toBe("hello");
		expect(await readTextLimited(post("x".repeat(20)), 10)).toBeNull();
		expect(await readTextLimited(post("hi", { "content-length": "99" }), 10)).toBeNull();
		const streamed = new Request("http://x/", { method: "POST", body: new Blob(["y".repeat(30)]).stream(), duplex: "half" } as RequestInit);
		expect(await readTextLimited(streamed, 10)).toBeNull();
	});
});

async function inTemp(run: (dir: string, fs: typeof import("node:fs").promises, path: typeof import("node:path")) => Promise<void>) {
	const os = await import("node:os");
	const fs = (await import("node:fs")).promises;
	const path = await import("node:path");
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "workspace-"));
	try {
		await run(dir, fs, path);
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
}

describe("the result file", () => {
	test("an expired export owner cannot report an error after a takeover", () =>
		inTemp(async (workspace, fs, path) => {
			const claim = { rev: "race", projectId: "p", tab: "a", status: "exporting" };
			await writeExportResult({ workspace, result: claim, now: Date.now() - CLAIM_MS });
			await writeExportResult({ workspace, result: { ...claim, tab: "b" } });
			const error = await handleExportResult(new Request("http://x/", {
				method: "POST", body: JSON.stringify({ ...claim, status: "error", error: "late error" }),
			}), workspace);
			expect(error.status).toBe(409);
			expect(await error.json()).toMatchObject({ claimed: true });
			expect(JSON.parse(await fs.readFile(path.join(workspace, "export-result.json"), "utf8")))
				.toMatchObject({ tab: "b", status: "exporting" });
		}));

	test("a stream that loses its export claim cannot publish a second file", () =>
		inTemp(async (workspace, fs, path) => {
			const claim = { rev: "race", projectId: "p", tab: "a", status: "exporting" };
			const started = Promise.withResolvers<void>();
			const finish = Promise.withResolvers<void>();
			const stream = new ReadableStream<Uint8Array>({ async pull(controller) {
				started.resolve();
				await finish.promise;
				controller.enqueue(new Uint8Array([1]));
				controller.close();
			} }, { highWaterMark: 0 });
			const upload = (tab: string, body: BodyInit) => handleExportFile(new Request(
				`http://x/?rev=race&projectId=p&tab=${tab}&name=final&format=mp4`,
				{ method: "POST", body, duplex: "half" } as RequestInit,
			), workspace);
			const t0 = Date.now();
			await writeExportResult({ workspace, result: claim, now: t0 });
			const first = upload("a", stream);
			await started.promise;
			try {
				await writeExportResult({ workspace, result: { ...claim, tab: "b" }, now: t0 + CLAIM_MS });
				expect((await upload("a", "stale")).status).toBe(409);
				expect((await upload("b", "winner")).status).toBe(200);
			} finally {
				finish.resolve();
			}
			expect((await first).status).toBe(409);
			expect(await fs.readdir(path.join(workspace, "exports"))).toEqual(["final.mp4"]);
			expect(await fs.readFile(path.join(workspace, "exports", "final.mp4"), "utf8")).toBe("winner");
		}));

	test("only the current tab can release its own revision and project", () =>
		inTemp(async (workspace) => {
			const write = (result: { rev: string; status: string; tab: string; projectId: string }, now?: number) =>
				writeExportResult({ workspace, result, now });
			const original = { rev: "owned", status: "exporting", tab: "a", projectId: "p" };
			await write(original, 1000);
			await write({ ...original, tab: "b" }, 1000 + CLAIM_MS);
			for (const release of [
				{ ...original, status: "release" },
				{ ...original, status: "release", tab: "b", projectId: "q" },
				{ ...original, status: "release", tab: "b", rev: "earlier" },
			]) {
				expect(await write(release)).toEqual({ ok: false, reason: "claimed" });
			}
			expect(await write({ ...original, status: "release", tab: "b" })).toEqual({ ok: true });
			expect(await write(original)).toEqual({ ok: true });
		}));

	test("a final answer is never replaced; a running export belongs to the tab that took it", () =>
		inTemp(async (workspace, fs, path) => {
			const t0 = 1_000_000;
			const write = (result: Record<string, unknown>, now?: number) => writeExportResult({ workspace, result: result as any, now });
			expect(await write({ rev: "e1", status: "exporting", tab: "a", progress: 0 }, t0)).toEqual({ ok: true });
			expect(await write({ rev: "e1", status: "exporting", tab: "b", progress: 0 }, t0 + 1000)).toEqual({ ok: false, reason: "claimed" });
			expect(await write({ rev: "e1", status: "exporting", tab: "a", progress: 0.5 }, t0 + 2000)).toEqual({ ok: true });
			// A tab that stopped reporting is taken to be gone.
			expect(await write({ rev: "e1", status: "exporting", tab: "b", progress: 0 }, t0 + 2000 + CLAIM_MS)).toEqual({ ok: true });
			expect(await write({ rev: "e1", status: "error", tab: "b", error: "x" }, t0 + 2000 + CLAIM_MS)).toEqual({ ok: true });
			expect(await write({ rev: "e1", status: "exporting", tab: "a", progress: 0.9 })).toEqual({ ok: false, reason: "answered" });
			expect(JSON.parse(await fs.readFile(path.join(workspace, "export-result.json"), "utf8"))).toMatchObject({ rev: "e1", status: "error", tab: "b" });
			// A new request starts over.
			expect(await write({ rev: "e2", status: "exporting", tab: "a" })).toEqual({ ok: true });
		}));

	test("a waiting note never replaces a running export or an answer, and the next claim replaces it", () =>
		inTemp(async (workspace, fs, path) => {
			const t0 = 1_000_000;
			const write = (result: Record<string, unknown>, now?: number) => writeExportResult({ workspace, result: result as any, now });
			const read = async () => JSON.parse(await fs.readFile(path.join(workspace, "export-result.json"), "utf8"));
			const note = { rev: "e1", projectId: "p", tab: "w", status: "waiting", graphics: "recovering", message: "restoring" };
			const request = (value: Record<string, unknown>) => fs.writeFile(path.join(workspace, "export-request.json"), JSON.stringify(value));
			await request({ rev: "e1" });
			expect(await write({ rev: "e1", projectId: "p", tab: "a", status: "exporting", progress: 0 }, t0)).toEqual({ ok: true });
			// Another tab exports this request, or an earlier one: the note waits.
			expect(await write(note, t0 + 1000)).toEqual({ ok: false, reason: "claimed" });
			expect(await write({ ...note, rev: "e2" }, t0 + 1000)).toEqual({ ok: false, reason: "claimed" });
			expect(await read()).toMatchObject({ rev: "e1", status: "exporting", tab: "a" });
			// A tab gone for a minute holds nothing.
			expect(await write(note, t0 + 1000 + CLAIM_MS)).toEqual({ ok: true });
			expect(await read()).toMatchObject({ rev: "e1", status: "waiting", graphics: "recovering", message: "restoring" });
			// The note is not a claim: the tab that wrote it cannot release it, and any tab can take the request.
			expect(await write({ ...note, status: "release" })).toEqual({ ok: false, reason: "claimed" });
			expect(await write({ rev: "e1", projectId: "p", tab: "b", status: "exporting", progress: 0 }, t0 + 2000 + CLAIM_MS)).toEqual({ ok: true });
			expect(await write({ rev: "e1", projectId: "p", tab: "b", status: "error", error: "x" }, t0 + 3000 + CLAIM_MS)).toEqual({ ok: true });
			expect(await write(note, t0 + 4000 + CLAIM_MS)).toEqual({ ok: false, reason: "answered" });
			expect(await read()).toMatchObject({ rev: "e1", status: "error", tab: "b" });
			// A note that arrives after its request was replaced, and the new one answered, leaves that answer.
			await request({ rev: "e2", projectId: "p" });
			expect(await write({ rev: "e2", projectId: "p", tab: "b", status: "exporting", progress: 0 }, t0 + 5000 + CLAIM_MS)).toEqual({ ok: true });
			expect(await write({ rev: "e2", projectId: "p", tab: "b", status: "error", error: "y" }, t0 + 6000 + CLAIM_MS)).toEqual({ ok: true });
			expect(await write({ ...note, rev: "e1x" }, t0 + 7000 + CLAIM_MS)).toEqual({ ok: false, reason: "replaced" });
			expect(await write({ ...note, rev: "e2", projectId: "q" }, t0 + 7000 + CLAIM_MS)).toEqual({ ok: false, reason: "answered" });
			await request({ rev: "e3", projectId: "p" });
			expect(await write({ ...note, rev: "e3", projectId: "q" }, t0 + 8000 + CLAIM_MS)).toEqual({ ok: false, reason: "replaced" });
			expect(await read()).toMatchObject({ rev: "e2", status: "error", error: "y" });
			expect(await write({ ...note, rev: "e3" }, t0 + 8000 + CLAIM_MS)).toEqual({ ok: true });
			// The same note from any tab leaves the file as it is; a changed one replaces it.
			const stored = await read();
			expect(await write({ ...note, rev: "e3", tab: "w2" }, t0 + 9000 + CLAIM_MS)).toEqual({ ok: true });
			expect(await read()).toEqual(stored);
			expect(await write({ ...note, rev: "e3", graphics: "unavailable", message: "gone" }, t0 + 9000 + CLAIM_MS)).toEqual({ ok: true });
			expect(await read()).toMatchObject({ rev: "e3", graphics: "unavailable", message: "gone" });
			// Two tabs whose notes differ do not take turns rewriting the file: another tab's note replaces a
			// fresh one only when its graphics are closer to ready, and anyone's after a minute unchanged.
			const t1 = t0 + 9000 + CLAIM_MS;
			const other = { ...note, rev: "e3", tab: "w2" };
			expect(await write({ ...other, graphics: "unavailable", message: "other cause" }, t1 + 100)).toEqual({ ok: false, reason: "noted" });
			expect(await write({ ...other, graphics: "starting", message: "starting" }, t1 + 200)).toEqual({ ok: true });
			expect(await write({ ...note, rev: "e3", graphics: "unavailable", message: "gone" }, t1 + 300)).toEqual({ ok: false, reason: "noted" });
			expect(await write({ ...note, rev: "e3", graphics: "starting", message: "starting here" }, t1 + 300)).toEqual({ ok: false, reason: "noted" });
			expect(await read()).toMatchObject({ tab: "w2", graphics: "starting" });
			expect(await write({ ...other, graphics: "recovering", message: "restoring" }, t1 + 400)).toEqual({ ok: true });
			expect(await write({ ...note, rev: "e3", graphics: "unavailable", message: "gone" }, t1 + 400 + CLAIM_MS)).toEqual({ ok: true });
			expect(await read()).toMatchObject({ tab: "w", graphics: "unavailable", message: "gone" });
		}));

	test("the video and its final answer are written in one request; a finished request is not saved again", () =>
		inTemp(async (workspace, fs, path) => {
			const video = { requestedMbps: 24, targetMbps: 24, measuredMbps: 4.58 };
			const query = (rev: string) => new URLSearchParams({ rev, projectId: "p", tab: "a", name: "final", format: "mp4", result: JSON.stringify({ width: 1080, status: "exporting", file: "x", video }) });
			const post = (rev: string) => new Request(`http://x/api/agent/export-file?${query(rev)}`, { method: "POST", body: "video" });
			expect((await handleExportFile(post("e1"), workspace)).status).toBe(409);
			await writeExportResult({ workspace, result: { rev: "e1", projectId: "p", tab: "a", status: "exporting" } });
			const first = await handleExportFile(post("e1"), workspace);
			expect(first.status).toBe(200);
			expect(await first.json()).toEqual({ file: "exports/final.mp4", bytes: 5 });
			expect(JSON.parse(await fs.readFile(path.join(workspace, "export-result.json"), "utf8"))).toMatchObject({ rev: "e1", projectId: "p", tab: "a", status: "done", file: "exports/final.mp4", bytes: 5, width: 1080, video });
			const again = await handleExportFile(post("e1"), workspace);
			expect(again.status).toBe(409);
			expect(await again.json()).toMatchObject({ answered: true });
			expect(await fs.readdir(path.join(workspace, "exports"))).toEqual(["final.mp4"]);
			// "done" only comes with the video.
			expect((await handleExportResult(new Request("http://x/", { method: "POST", body: JSON.stringify({ rev: "e2", status: "done" }) }), workspace)).status).toBe(400);
			expect((await handleExportResult(new Request("http://x/", { method: "POST", body: "{" }), workspace)).status).toBe(400);
		}));
});

describe("one export at a time", () => {
	afterEach(() => EditorCore.reset());

	test("the renderer refuses a second export while one runs", async () => {
		EditorCore.reset();
		const editor = EditorCore.getInstance();
		(editor.renderer as any).exportRunning = true;
		const result = await editor.renderer.exportProject({ options: { format: "mp4", quality: "high" } });
		expect(result.success).toBe(false);
		expect(result.error).toContain("Another export is running");
	});

	test("a screen wake lock is held while it exports and let go after, also when the export throws", async () => {
		EditorCore.reset();
		const editor = EditorCore.getInstance();
		const release = mock(() => {});
		const awake = spyOn(wakeLock, "keepScreenAwake").mockReturnValue(release);
		const heldDuring: boolean[] = [];
		let fail = false;
		(editor.renderer as any).runExport = async () => {
			heldDuring.push(awake.mock.calls.length === release.mock.calls.length + 1);
			if (fail) throw new Error("Encoder failed");
			return { success: false, error: "x" };
		};
		try {
			await editor.renderer.exportProject({ options: { format: "mp4", quality: "high" } });
			fail = true;
			await expect(editor.renderer.exportProject({ options: { format: "mp4", quality: "high" } })).rejects.toThrow("Encoder failed");
		} finally {
			awake.mockRestore();
		}
		expect(heldDuring).toEqual([true, true]);
		expect(release).toHaveBeenCalledTimes(2);
	});

	test("while it exports, the editor hears of it and media URLs stay usable", async () => {
		EditorCore.reset();
		const editor = EditorCore.getInstance();
		const revoked: string[] = [];
		const revoke = spyOn(URL, "revokeObjectURL").mockImplementation((url: string) => {
			revoked.push(url);
		});
		let heard = 0;
		const unsubscribe = editor.renderer.subscribe(() => heard++);
		let during: Record<string, unknown> = {};
		(editor.renderer as any).runExport = async () => {
			during = { running: editor.renderer.isExportRunning(), heard };
			revokeMediaUrl("blob:removed-meanwhile");
			during.revoked = [...revoked];
			return { success: false, error: "x" };
		};
		try {
			await editor.renderer.exportProject({ options: { format: "mp4", quality: "high" } });
		} finally {
			unsubscribe();
			revoke.mockRestore();
		}
		expect(during).toEqual({ running: true, heard: 1, revoked: [] });
		expect(revoked).toEqual(["blob:removed-meanwhile"]);
		expect(heard).toBe(2);
		expect(editor.renderer.isExportRunning()).toBe(false);
	});

	test("media URLs are revoked once no export holds them", () => {
		const revoked: string[] = [];
		const revoke = spyOn(URL, "revokeObjectURL").mockImplementation((url: string) => {
			revoked.push(url);
		});
		try {
			revokeMediaUrl("blob:a");
			expect(revoked).toEqual(["blob:a"]);
			const first = holdMediaUrls();
			const second = holdMediaUrls();
			revokeMediaUrl("blob:b");
			first();
			first(); // a release counts once
			expect(revoked).toEqual(["blob:a"]);
			second();
			expect(revoked).toEqual(["blob:a", "blob:b"]);
		} finally {
			revoke.mockRestore();
		}
	});

	test("an exception in an export-start listener releases the slot", async () => {
		const { renderer } = EditorCore.getInstance();
		const unsubscribe = renderer.subscribe(() => {
			if (renderer.isExportRunning()) throw new Error("Listener failed");
		});
		try {
			await expect(renderer.exportProject({ options: { format: "mp4", quality: "high" } })).rejects.toThrow("Listener failed");
			expect(renderer.isExportRunning()).toBe(false);
		} finally {
			unsubscribe();
		}
	});
});

describe("the export poller", () => {
	const verifyVideoFile = videoProbe.verifyVideoFile;
	let restoreVideoProbe = () => {};
	beforeEach(() => {
		const probe = spyOn(videoProbe, "verifyVideoFile").mockResolvedValue(undefined);
		restoreVideoProbe = () => probe.mockRestore();
	});
	afterEach(() => {
		restoreVideoProbe();
		EditorCore.reset();
	});

	const clip = (seconds: number): VideoElement => ({ id: "v", agentId: "v", type: "video", name: "Clip", mediaId: "m", startTime: T(0), duration: T(seconds), trimStart: T(0), trimEnd: T(0), params: {} });
	const sceneWith = (id: string, element: VideoElement | CompoundElement): TScene => ({
		id, name: id, isMain: id === "main", bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
		tracks: { main: { id: `track-${id}`, name: "Main", type: "video", muted: false, hidden: false, elements: [element] }, overlay: [], audio: [] },
	});
	const videoAsset: MediaAsset = { id: "m", name: "Clip", type: "video", file: new File(["video"], "clip.mp4"), url: "blob:video" };
	const open = (id: string, seconds = 2, { width = 1080, missing = false, nested = false } = {}) => {
		const editor = EditorCore.getInstance();
		const video = clip(seconds);
		const compound = (sceneId: string): CompoundElement => ({
			id: `to-${sceneId}`, name: sceneId, type: "compound", sceneId, params: {},
			startTime: video.startTime, duration: video.duration, trimStart: video.trimStart, trimEnd: video.trimEnd,
		});
		const scenes: TScene[] = nested
			? [sceneWith("main", compound("outer")), { ...sceneWith("outer", compound("inner")), kind: "compound" }, { ...sceneWith("inner", video), kind: "compound" }]
			: [sceneWith("main", video)];
		const project: TProject = {
			metadata: { id, name: "My clip", duration: video.duration, createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main", version: 1,
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width, height: 1920 }, background: { type: "color", color: "#000000" } },
		};
		editor.project.setActiveProject({ project });
		editor.scenes.setScenes({ scenes, activeSceneId: "main" });
		(editor.project as any).isLoading = false;
		editor.media.setAssets({ assets: missing ? [] : [videoAsset] });
		editor.media.markProjectMediaLoaded({ projectId: id });
		return editor;
	};

	type Log = { exports: any[]; posts: any[]; uploads: number; gets: number; workspace: string; result: () => Promise<any> };
	type Server = { request: unknown; onRequest?: (headers: Headers) => void; onClaim?: () => void; onPost?: (post: Record<string, unknown>) => void; onRenewal?: () => void; result?: Record<string, unknown>; replyLost?: boolean; duringExport?: () => void; duringUpload?: () => Promise<void>; useRenderer?: boolean };
	/** A fresh editor with one project, a fake export, and the real server handlers on a temporary workspace. */
	const withServer = (server: Server, run: (log: Log) => Promise<void>) =>
		inTemp(async (workspace, fs, path) => {
			EditorCore.reset();
			const editor = EditorCore.getInstance();
			editor.save.stop();
			open("p");
			if (server.result) await fs.writeFile(path.join(workspace, "export-result.json"), JSON.stringify(server.result));
			// What the server checks a waiting note against.
			if (server.request) await fs.writeFile(path.join(workspace, "export-request.json"), JSON.stringify(server.request));
			const log: Log = {
				exports: [],
				posts: [],
				uploads: 0,
				gets: 0,
				workspace,
				result: async () => {
					try {
						return JSON.parse(await fs.readFile(path.join(workspace, "export-result.json"), "utf8"));
					} catch {
						return null;
					}
				},
			};
			if (!server.useRenderer) (editor.renderer as any).exportProject = async ({ options, onProgress, signal }: { options: { sceneId: string }; onProgress: (p: { progress: number }) => void; signal?: AbortSignal }) => {
				// What the real export reads at its start: the scene and its clip's length.
				const scene = editor.scenes.getScenes().find((s) => s.id === options.sceneId);
				log.exports.push({ options, duration: scene?.tracks.main.elements[0]?.duration });
				onProgress({ progress: 0.5 });
				const sessionSignal = editor.project.getSessionSignal();
				server.duringExport?.();
				if (signal?.aborted || sessionSignal.aborted) return { success: false, cancelled: true };
				return { success: true, file: new Blob([new Uint8Array(10)]) };
			};
			const store = new Map<string, string>();
			const previousStorage = (globalThis as any).localStorage;
			(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
			const realFetch = globalThis.fetch;
			globalThis.fetch = (async (url: string, init?: { body?: unknown; headers?: HeadersInit }) => {
				const u = String(url);
				if (u === "/api/agent/export-request") {
					log.gets++;
					server.onRequest?.(new Headers(init?.headers));
					return new Response(JSON.stringify(server.request));
				}
				if (u === "/api/agent/export-result") {
					const post = JSON.parse(String(init?.body));
					log.posts.push(post);
					if (post.status === "exporting" && log.posts.filter(({ status }) => status === "exporting").length === 1) server.onClaim?.();
					const response = await handleExportResult(new Request("http://x/", { method: "POST", body: String(init?.body) }), workspace);
					server.onPost?.(post);
					if (post.renew && response.ok) server.onRenewal?.();
					return response;
				}
				if (u.startsWith("/api/agent/export-file")) {
					log.uploads++;
					await server.duringUpload?.();
					const response = await handleExportFile(new Request(`http://x${u}`, { method: "POST", body: init?.body as ArrayBuffer }), workspace);
					if (server.replyLost) throw new TypeError("network error");
					return response;
				}
				return new Response("{}");
			}) as typeof fetch;
			Object.defineProperty(rendererDevice, "status", { configurable: true, value: { state: "ready" } });
			const graphics = spyOn(rendererDevice, "requireReady").mockReturnValue(rendererDevice.signal);
			try {
				await run(log);
			} finally {
				graphics.mockRestore();
				Reflect.deleteProperty(rendererDevice, "status");
				globalThis.fetch = realFetch;
				(globalThis as any).localStorage = previousStorage;
			}
		});

	test("the answer names the used online videos that were still light as the export began (#2053)", async () => {
		const light = { url: "https://youtu.be/abc", larger: { width: 1920, height: 1080 } };
		const media = () => EditorCore.getInstance().media as unknown as { assets: MediaAsset[] };
		await withServer({ request: { rev: "light" }, onClaim: () => {
			const used = EditorCore.getInstance().scenes.getScenes()[0].tracks.main.elements[0] as { mediaId?: string };
			media().assets = [{ id: used.mediaId, name: "A trip.mp4", type: "video", light }, { id: "unused", name: "Other.mp4", type: "video", light }] as MediaAsset[];
			// The full version came during the export: the video still shows the light one.
		}, duringExport: () => { media().assets = []; } }, async (log) => {
			await pollExport();
			expect(await log.result()).toMatchObject({ status: "done", rev: "light", lightMedia: ["A trip.mp4"] });
		});
	});

	test("a folder export renews its claim during upload", async () => {
		const uploading = Promise.withResolvers<void>();
		const finish = Promise.withResolvers<void>();
		const renewed = Promise.withResolvers<void>();
		const intervals = spyOn(globalThis, "setInterval");
		try {
			await withServer({ request: { rev: "renew-with-upload" }, duringUpload: () => {
				uploading.resolve();
				return finish.promise;
			}, onRenewal: renewed.resolve }, async (log) => {
				const saving = pollExport();
				try {
					await uploading.promise;
					const tick = intervals.mock.calls.find(([, delay]) => delay === 10_000)?.[0];
					if (typeof tick !== "function") throw new Error("Expected an export heartbeat");
					tick();
					await renewed.promise;
					expect(log.posts.at(-1)).toMatchObject({ status: "exporting", renew: true, tab: log.posts[0].tab });
				} finally {
					finish.resolve();
					await saving;
				}
				expect(await log.result()).toMatchObject({ status: "done", rev: "renew-with-upload" });
			});
		} finally {
			intervals.mockRestore();
		}
	});

	test("an expired CLI answer does not block the next direct-file export", async () => {
		await withServer({ request: { rev: "legacy-next" } }, async (log) => {
			const fetchLegacy = globalThis.fetch;
			const fetchCli = (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
				const url = String(input);
				if (url.includes("action=watch")) return new Promise<Response>(() => {});
				if (url.includes("action=export-file")) return Promise.resolve(new Response(null, { status: 404 }));
				if (url.includes("action=export-result")) {
					const body = JSON.parse(String(init?.body));
					return Promise.resolve(new Response(null, { status: body.status === "exporting" ? 200 : 404 }));
				}
				return fetchLegacy(input, init);
			};
			const report = spyOn(globalThis, "fetch").mockImplementation(Object.assign(fetchCli, { preconnect: fetchLegacy.preconnect }));
			try {
				await pollExport(Response.json({ rev: "cli-expired" }, { headers: { "x-bopencut-render-token": "expired" } }));
				await pollExport();
				expect(log.gets).toBe(1);
				expect((await log.result())?.rev).toBe("legacy-next");
			} finally {
				report.mockRestore();
			}
		});
	});

	test.each([false, true])("a CLI export error is retried while its lease is alive (hidden: %s)", async (hidden) => {
		await withServer({ request: null }, async () => {
			const fetchLegacy = globalThis.fetch;
			let attempts = 0;
			const fetchCli = (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
				const url = String(input);
				if (url.includes("action=watch")) return new Promise<Response>(() => {});
				if (url.includes("action=export-result")) return Promise.resolve(new Response(null, { status: ++attempts === 1 ? 500 : 200 }));
				return fetchLegacy(input, init);
			};
			const report = spyOn(globalThis, "fetch").mockImplementation(Object.assign(fetchCli, { preconnect: fetchLegacy.preconnect }));
			try {
				const headers = { "x-bopencut-render-token": "live", ...(hidden && { "x-bopencut-render-kind": "export" }) };
				await pollExport(Response.json({ rev: "cli-transient", format: "bad" }, { headers }));
				if (!hidden) await pollExport();
				expect(attempts).toBe(2);
			} finally {
				report.mockRestore();
			}
		});
	});

	test.each([false, true])("a CLI export this browser cannot encode goes to the hidden browser (hidden page: %s)", async (hidden) => {
		await withServer({ request: null }, async () => {
			const editor = EditorCore.getInstance();
			const unsupported: ExportResult = {
				success: false,
				issue: { kind: "encoderUnsupported", format: "mp4", width: 1920, height: 1080 },
				error: "This browser cannot encode MP4 video at 1920 × 1080. Choose another format or a smaller size, or export in Chrome or Edge.",
			};
			const render = spyOn(editor.renderer, "exportProject").mockResolvedValue(unsupported);
			const fetchLegacy = globalThis.fetch;
			const sent: { status: string; error?: string }[] = [];
			const report = spyOn(globalThis, "fetch").mockImplementation(Object.assign((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
				const url = String(input);
				if (url.includes("action=watch")) return new Promise<Response>(() => {});
				if (url.includes("action=export-result")) {
					sent.push(JSON.parse(String(init?.body)));
					return Promise.resolve(Response.json({ ok: true }));
				}
				return fetchLegacy(input, init);
			}, { preconnect: fetchLegacy.preconnect }));
			if (hidden) Object.defineProperty(editor, "renderOnly", { value: true, configurable: true });
			try {
				const headers = { "x-bopencut-render-token": "live", ...(hidden && { "x-bopencut-render-kind": "export" }) };
				await pollExport(Response.json({ rev: `cli-encoder-${hidden}` }, { headers }));
				expect(render).toHaveBeenCalledTimes(1);
				// An editor tab hands the job back, and the server starts its hidden browser (an installed Chrome or Edge).
				// The hidden page has no one to hand it to: it answers the error as it is.
				expect(sent.map(({ status }) => status)).toEqual(["exporting", hidden ? "error" : "release"]);
				if (hidden) expect(sent[1].error).toBe(unsupported.error);
			} finally {
				Reflect.deleteProperty(editor, "renderOnly");
				report.mockRestore();
				render.mockRestore();
			}
		});
	});

	test("a folder export this browser cannot encode answers the error", async () => {
		await withServer({ request: { rev: "folder-encoder" } }, async (log) => {
			const editor = EditorCore.getInstance();
			const render = spyOn(editor.renderer, "exportProject").mockResolvedValue({
				success: false,
				issue: { kind: "encoderUnsupported", format: "webm", width: 1080, height: 1920 },
				error: "This browser cannot encode WEBM video at 1080 × 1920.",
			});
			try {
				await pollExport();
				expect(log.posts.map(({ status }) => status)).toEqual(["exporting", "error"]);
				expect(await log.result()).toMatchObject({ rev: "folder-encoder", status: "error", error: "This browser cannot encode WEBM video at 1080 × 1920." });
			} finally {
				render.mockRestore();
			}
		});
	});

	test("browser export uses the parent in the breadcrumb for nested compound clips", async () => {
		const editor = open("p", 2, { nested: true });
		editor.save.stop();
		const [main, outer] = editor.scenes.getScenes();
		const alternate = sceneWith("alternate", main.tracks.main.elements[0] as CompoundElement);
		editor.scenes.setScenes({ scenes: [...editor.scenes.getScenes(), alternate], activeSceneId: alternate.id });
		await editor.scenes.enterCompound({
			trackId: alternate.tracks.main.id,
			elementId: alternate.tracks.main.elements[0].id,
		});
		await editor.scenes.enterCompound({
			trackId: outer.tracks.main.id,
			elementId: outer.tracks.main.elements[0].id,
		});
		const render = spyOn(editor.renderer, "exportProject").mockResolvedValue({ success: true });
		try {
			await editor.project.export({ options: { format: "mp4", quality: "high" } });
			expect(render.mock.calls[0][0].options.sceneId).toBe(alternate.id);
		} finally {
			render.mockRestore();
		}
	});

	test("browser export retries the same scene after navigation and a new export uses the new scene", async () => {
		const editor = open("p", 2, { nested: true });
		editor.save.stop();
		const [main] = editor.scenes.getScenes();
		const alternate = sceneWith("alternate", { ...clip(3), id: "alternate-clip" });
		editor.scenes.setScenes({ scenes: [...editor.scenes.getScenes(), alternate], activeSceneId: "main" });
		await editor.scenes.switchToScene({ sceneId: "inner" });

		const failure = { success: false, missingMedia: [{ id: "m", name: "Clip", error: "Missing" }] };
		const render = spyOn(editor.renderer, "exportProject")
			.mockResolvedValueOnce(failure)
			.mockResolvedValueOnce({ success: true })
			.mockResolvedValue({ success: true });
		try {
			const options = { format: "mp4", quality: "high" } as const;
			const failed = await editor.project.export({ options });
			await editor.scenes.switchToScene({ sceneId: alternate.id });
			await editor.project.export({ options: { ...options, allowMissing: true }, retryResult: failed });
			render.mockResolvedValueOnce({ ...failure });
			const failedInAlternate = await editor.project.export({ options });
			expect(render.mock.calls.map(([request]) => request.options.sceneId)).toEqual([main.id, main.id, alternate.id]);

			open("other");
			expect(await editor.project.export({ options, retryResult: failedInAlternate })).toEqual({ success: false, cancelled: true });
			expect(render).toHaveBeenCalledTimes(3);
		} finally {
			render.mockRestore();
		}
	});

	test("a browser retry abandons the encode when the project changes during a missing-media read", async () => {
		const editor = open("p");
		editor.save.stop();
		const failure = { success: false, missingMedia: [{ id: "old-file", name: "Old file", error: "Missing" }] };
		const render = spyOn(editor.renderer, "exportProject")
			.mockResolvedValueOnce(failure)
			.mockResolvedValueOnce({ success: true });
		const pending = Promise.withResolvers<MediaAsset | null>();
		const read = spyOn(storageService, "loadMediaAsset").mockImplementation(() => pending.promise);
		try {
			const options = { format: "mp4", quality: "high" } as const;
			const failed = await editor.project.export({ options });
			const retry = editor.project.export({ options, retryResult: failed, restoreMissingMedia: true });
			await Promise.resolve();
			expect(read).toHaveBeenCalledWith({ projectId: "p", id: "old-file" });
			open("q");
			pending.resolve(videoAsset);
			expect(await retry).toEqual({ success: false, cancelled: true });
			expect(editor.project.getExportState().result).toBeNull();
			expect(render).toHaveBeenCalledTimes(1);
			expect(editor.media.getMissingMedia()).toEqual([]);
		} finally {
			pending.resolve(null);
			read.mockRestore();
			render.mockRestore();
		}
	});

	test("a browser retry from a previous project never reads or marks its files missing in the new project", async () => {
		const editor = open("p");
		editor.save.stop();
		const failure = { success: false, missingMedia: [{ id: "old-file", name: "Old file", error: "Missing" }] };
		const render = spyOn(editor.renderer, "exportProject").mockResolvedValueOnce(failure);
		const read = spyOn(storageService, "loadMediaAsset").mockResolvedValue(null);
		try {
			const options = { format: "mp4", quality: "high" } as const;
			const failed = await editor.project.export({ options });
			open("q");
			const retry = await editor.project.export({ options, retryResult: failed, restoreMissingMedia: true });
			expect(retry).toEqual({ success: false, cancelled: true });
			expect(editor.project.getExportState().result).toBeNull();
			expect(read).not.toHaveBeenCalled();
			expect(editor.media.getMissingMedia()).toEqual([]);
			expect(render).toHaveBeenCalledTimes(1);
		} finally {
			read.mockRestore();
			render.mockRestore();
		}
	});

	test("a stale export completion cannot restore a result after a project switch", async () => {
		const editor = open("p");
		editor.save.stop();
		const render = spyOn(editor.renderer, "exportProject").mockImplementation(async ({ onProgress }) => {
			open("q");
			onProgress?.({ progress: 0.9 });
			return { success: true, file: new Blob([new Uint8Array(1)]) };
		});
		try {
			const result = await editor.project.export({ options: { format: "mp4", quality: "high" } });
			expect(result).toEqual({ success: false, cancelled: true });
			expect(editor.project.getExportState()).toEqual({ result: null, progress: 0, isExporting: false });
		} finally {
			render.mockRestore();
		}
	});

	test("browser export reports nested missing media and accepts an explicit override", () =>
		withCanvas(async () => {
			const editor = open("p", 2, { missing: true, nested: true });
			editor.save.stop();
			const encode = spyOn(SceneExporter.prototype, "export").mockResolvedValue(new Blob([new Uint8Array(10)]));
			const readMedia = spyOn(storageService, "loadMediaAsset").mockResolvedValue(videoAsset);
			try {
				const options = { format: "mp4", quality: "high" } as const;
				const blocked = await editor.project.export({ options });
				expect(blocked).toMatchObject({ success: false, missingMedia: [{ id: "m", name: "Clip" }] });
				expect(encode).not.toHaveBeenCalled();
				const allowed = await editor.project.export({ options: { ...options, allowMissing: true } });
				expect(allowed.success).toBe(true);
				expect(encode).toHaveBeenCalledTimes(1);
				await editor.media.retryMissingMedia({ projectId: "p", failures: blocked.missingMedia });
				expect(readMedia).toHaveBeenCalledWith({ projectId: "p", id: "m" });
				expect((await editor.project.export({ options })).success).toBe(true);
			} finally {
				readMedia.mockRestore();
				encode.mockRestore();
			}
		}));

	test("browser export waits for a pending media load", () =>
		withCanvas(async () => {
			const editor = open("p", 2, { missing: true });
			editor.save.stop();
			const source = Promise.withResolvers<MediaAsset[]>();
			const load = spyOn(storageService, "loadAllMediaAssets").mockReturnValue(source.promise);
			const encode = spyOn(SceneExporter.prototype, "export").mockResolvedValue(new Blob([new Uint8Array(10)]));
			try {
				const loading = editor.media.loadProjectMedia({ projectId: "p" });
				const exporting = editor.project.export({ options: { format: "mp4", quality: "high" } });
				await Promise.resolve();
				expect(encode).not.toHaveBeenCalled();
				source.resolve([videoAsset]);
				await loading;
				expect((await exporting).success).toBe(true);
				expect(encode).toHaveBeenCalledTimes(1);
			} finally {
				source.resolve([videoAsset]);
				encode.mockRestore();
				load.mockRestore();
			}
		}));

	test("cancelling a browser export releases its slot while the media read is pending", async () => {
		const editor = open("p", 2, { missing: true });
		editor.save.stop();
		const source = Promise.withResolvers<MediaAsset[]>();
		const load = spyOn(storageService, "loadAllMediaAssets").mockReturnValue(source.promise);
		const loading = editor.media.loadProjectMedia({ projectId: "p" });
		const exporting = editor.project.export({ options: { format: "mp4", quality: "high" } });
		try {
			expect(editor.renderer.isExportRunning()).toBe(true);
			editor.project.cancelExport();
			const result = await Promise.race([exporting, Bun.sleep(0).then(() => "waiting for media")]);
			expect(result).toEqual({ success: false, cancelled: true });
			// A stopped export is not kept as a failed one for the Export panel to show (#1140).
			expect(editor.project.getExportState()).toEqual({ isExporting: false, progress: 0, result: null });
			expect(editor.renderer.isExportRunning()).toBe(false);
			expect(editor.media.isLoadingMedia()).toBe(true);
		} finally {
			source.resolve([]);
			await loading;
			await exporting;
			load.mockRestore();
		}
	});

	test("export cancellation uses the caller signal without starting an interval", async () => {
		const editor = open("p");
		editor.save.stop();
		const pending = Promise.withResolvers<MediaAsset[]>();
		const load = spyOn(storageService, "loadAllMediaAssets").mockReturnValue(pending.promise);
		const loading = editor.media.loadProjectMedia({ projectId: "p" });
		const interval = spyOn(globalThis, "setInterval");
		const controller = new AbortController();
		const exporting = editor.renderer.exportProject({
			options: { format: "mp4", quality: "high" },
			signal: controller.signal,
		});
		try {
			expect(interval).not.toHaveBeenCalled();
			controller.abort();
			const result = await Promise.race([exporting, Bun.sleep(0).then(() => "waiting for media")]);
			expect(result).toEqual({ success: false, cancelled: true });
		} finally {
			controller.abort();
			pending.resolve([]);
			await loading;
			await exporting;
			interval.mockRestore();
			load.mockRestore();
		}
	});

	test("a throwing renderer listener resets the browser export state", async () => {
		const editor = open("p");
		editor.save.stop();
		const unsubscribe = editor.renderer.subscribe(() => {
			if (editor.renderer.isExportRunning()) throw new Error("Listener failed");
		});
		try {
			const result = await editor.project.export({ options: { format: "mp4", quality: "high" } }).catch(() => null);
			expect(editor.project.getExportState().isExporting).toBe(false);
			expect(editor.renderer.isExportRunning()).toBe(false);
			expect(result).toEqual({ success: false, error: "Listener failed" });
			expect(editor.project.getExportState().result).toBe(result);
		} finally {
			unsubscribe();
		}
	});

	test("an unavailable library sound is reported before encoding unless explicitly allowed", () =>
		withCanvas(async () => {
			const editor = open("p");
			editor.save.stop();
			editor.media.setAssets({ assets: [{ ...videoAsset, hasAudio: false }] });
			const [scene] = editor.scenes.getScenes();
			const sound: LibraryAudioElement = {
				id: "sound", type: "audio", sourceType: "library", sourceUrl: "/library/sound.mp3", name: "Library sound",
				startTime: T(0), duration: T(1), trimStart: T(0), trimEnd: T(0), params: {},
			};
			scene.tracks.audio = [{ id: "audio", name: "Audio", type: "audio", muted: false, elements: [sound] }];
			const fetchSound = spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 404 }));
			const encode = spyOn(SceneExporter.prototype, "export").mockResolvedValue(new Blob([new Uint8Array(10)]));
			try {
				const options = { format: "mp4", quality: "high", includeAudio: true } as const;
				expect(await editor.project.export({ options })).toMatchObject({
					success: false,
					missingMedia: [{ name: sound.name, sourceUrl: sound.sourceUrl, error: expect.stringContaining("404") }],
				});
				expect(encode).not.toHaveBeenCalled();
				expect((await editor.project.export({ options: { ...options, allowMissing: true } })).success).toBe(true);
				expect(encode).toHaveBeenCalledTimes(1);
				expect(fetchSound.mock.calls.map(([url]) => url).filter((url) => !String(url).startsWith("/api/agent/export-room?"))).toEqual([sound.sourceUrl, sound.sourceUrl]);
			} finally {
				encode.mockRestore();
				fetchSound.mockRestore();
			}
		}));

	test("cancelling mixdown aborts a pending library fetch and releases the export slot", () =>
		withCanvas(async () => {
			const editor = open("p");
			editor.save.stop();
			editor.media.setAssets({ assets: [{ ...videoAsset, hasAudio: false }] });
			const [scene] = editor.scenes.getScenes();
			const sound: LibraryAudioElement = {
				id: "sound", type: "audio", sourceType: "library", sourceUrl: "/library/pending.mp3", name: "Pending sound",
				startTime: T(0), duration: T(1), trimStart: T(0), trimEnd: T(0), params: {},
			};
			scene.tracks.audio = [{ id: "audio", name: "Audio", type: "audio", muted: false, elements: [sound] }];
			const pending = Promise.withResolvers<Response>();
			const fetching = Promise.withResolvers<void>();
			const fetchSound = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (input: Parameters<typeof fetch>[0]) => {
				// The check of the disk space comes first.
				if (String(input).startsWith("/api/agent/export-room?")) return Response.json({ missing: null });
				fetching.resolve();
				return pending.promise;
			}, { preconnect: fetch.preconnect }));
			const exporting = editor.project.export({ options: { format: "mp4", quality: "high", includeAudio: true } });
			try {
				await Promise.race([fetching.promise, exporting.then(() => { throw new Error("Export did not reach mixdown"); })]);
				const signal = fetchSound.mock.calls.find(([url]) => url === sound.sourceUrl)?.[1]?.signal;
				signal?.addEventListener("abort", () => pending.reject(signal.reason), { once: true });
				editor.project.cancelExport();
				const result = await Promise.race([exporting, Bun.sleep(0).then(() => "waiting for audio")]);
				expect(result).toEqual({ success: false, cancelled: true });
				expect(signal?.aborted).toBe(true);
				expect(editor.renderer.isExportRunning()).toBe(false);
			} finally {
				pending.resolve(new Response(null, { status: 404 }));
				await exporting;
				fetchSound.mockRestore();
			}
		}));

	test("preflight leaves out a hidden track's clips, their sound too (a hidden track is silent)", () => {
		const editor = open("p", 2, { missing: true });
		editor.save.stop();
		const scenes = editor.scenes.getScenes();
		const scene = scenes[0];
		const track = scene.tracks.main;
		track.hidden = true;
		const video = { ...clip(2), isSourceAudioEnabled: true };
		track.elements = [video];
		const request = { format: "mp4", scene, scenes, canvasSize: { width: 1080, height: 1920 } } as const;
		expect(editor.renderer.checkExport({ ...request, includeAudio: false })).toBeNull();
		expect(editor.renderer.checkExport({ ...request, includeAudio: true })).toBeNull();
		track.hidden = false;
		expect(editor.renderer.checkExport({ ...request, includeAudio: true })).toMatchObject({
			missingMedia: [{ id: video.mediaId }],
		});
	});

	test("preflight names a LUT that is gone, on a clip that shows and unless it is off (#1809)", () => {
		const editor = open("p", 2);
		editor.save.stop();
		const scenes = editor.scenes.getScenes();
		const [scene] = scenes;
		const effect = { id: "fx", type: "lut", params: { mediaId: "look", strength: 60 }, enabled: true };
		scene.tracks.main.elements = [{ ...clip(2), effects: [effect] }];
		const request = { format: "mp4", includeAudio: false, scene, scenes, canvasSize: { width: 1080, height: 1920 } } as const;
		expect(editor.renderer.checkExport(request)).toMatchObject({ success: false, missingMedia: [{ id: "look" }] });
		expect(editor.renderer.checkExport({ ...request, allowMissing: true })).toBeNull();
		scene.tracks.main.elements = [{ ...clip(2), effects: [{ ...effect, enabled: false }] }];
		expect(editor.renderer.checkExport(request)).toBeNull();
		scene.tracks.main.elements = [{ ...clip(2), effects: [effect] }];
		editor.media.setAssets({ assets: [videoAsset, { id: "look", name: "film.cube", type: "lut", file: new File(["LUT_1D_SIZE 2"], "film.cube") }] });
		expect(editor.renderer.checkExport(request)).toBeNull();
	});

	test("missing video marked silent in storage is excluded from audio preflight", async () => {
		const editor = open("silent", 2, { missing: true });
		editor.save.stop();
		const scenes = editor.scenes.getScenes();
		const [scene] = scenes;
		scene.tracks.main.hidden = true;
		scene.tracks.main.elements = [{ ...clip(2), isSourceAudioEnabled: true }];
		const fetchMedia = spyOn(globalThis, "fetch")
			.mockResolvedValueOnce(Response.json([{
				id: videoAsset.id, name: videoAsset.name, type: "video", hasAudio: false,
				fileName: "clip.mp4", fileType: "video/mp4", size: 10, lastModified: 0,
			}]))
			.mockResolvedValue(new Response(null, { status: 404 }));
		try {
			await editor.media.loadProjectMedia({ projectId: "silent" });
			const request = { format: "mp4", includeAudio: true, scene, scenes, canvasSize: { width: 1080, height: 1920 } } as const;
			expect(editor.renderer.checkExport(request)).toBeNull();
			scene.tracks.main.hidden = false;
			expect(editor.renderer.checkExport(request)).toMatchObject({
				missingMedia: [{ id: videoAsset.id, hasAudio: false }],
			});
		} finally {
			fetchMedia.mockRestore();
		}
	});

	test.each(["upload", "video"] as const)("an unreadable %s audio source requires an explicit override", (source) =>
		withCanvas(async () => {
			const editor = open("p");
			editor.save.stop();
			const soundAsset: MediaAsset = { id: "sound", name: "Uploaded sound", type: "audio", file: new File(["bad"], "sound.wav") };
			const [scene] = editor.scenes.getScenes();
			const sound: UploadAudioElement = {
				id: "audio", type: "audio", sourceType: "upload", mediaId: soundAsset.id, name: soundAsset.name,
				startTime: T(0), duration: T(1), trimStart: T(0), trimEnd: T(0), params: {},
			};
			if (source === "upload") {
				scene.tracks.audio = [{ id: "audio", name: "Audio", type: "audio", muted: false, elements: [sound] }];
			}
			editor.media.setAssets({ assets: [{ ...videoAsset, hasAudio: source === "video" }, soundAsset] });
			const encode = spyOn(SceneExporter.prototype, "export").mockResolvedValue(new Blob([new Uint8Array(10)]));
			const expected = source === "upload" ? soundAsset : videoAsset;
			try {
				const options = { format: "mp4", quality: "high", includeAudio: true } as const;
				const blocked = await editor.project.export({ options });
				expect(blocked).toMatchObject({
					success: false,
					missingMedia: [{ id: expected.id, name: expected.name }],
				});
				expect(encode).not.toHaveBeenCalled();
				const read = spyOn(storageService, "loadMediaAsset").mockResolvedValue(expected);
				try {
					await editor.media.retryMissingMedia({ projectId: "p", failures: blocked.missingMedia });
					expect(read).toHaveBeenCalledWith({ projectId: "p", id: expected.id });
				} finally {
					read.mockRestore();
				}
				expect((await editor.project.export({ options: { ...options, allowMissing: true } })).success).toBe(true);
			} finally {
				encode.mockRestore();
			}
		}));

	test("visible references must resolve to a source of the correct type", () => {
		const editor = open("p");
		editor.save.stop();
		editor.media.setAssets({ assets: [{ ...videoAsset, type: "image" }] });
		const scenes = editor.scenes.getScenes();
		expect(editor.renderer.checkExport({
			format: "mp4", scene: scenes[0], scenes, canvasSize: { width: 1080, height: 1920 },
		})).toMatchObject({ missingMedia: [{ id: videoAsset.id }] });
	});

	test("preview yields the compositor during export and resumes afterwards", () =>
		withCanvas(async () => {
			const editor = open("p", 0.1);
			editor.save.stop();
			const entered = Promise.withResolvers<void>();
			const encoding = Promise.withResolvers<Blob>();
			const encode = spyOn(SceneExporter.prototype, "export").mockImplementation(() => {
				entered.resolve();
				return encoding.promise;
			});
			const renderer = new CanvasRenderer({ width: 4, height: 4, fps: { numerator: 30, denominator: 1 } });
			const render = spyOn(renderer, "render").mockResolvedValue(undefined);
			const frame = {
				renderer, node: new RootNode({ duration: T(1) }), time: T(0.5),
				signal: editor.project.getSessionSignal(),
			};
			const exporting = editor.renderer.exportProject({ options: { format: "mp4", quality: "high", includeAudio: false } });
			try {
				await entered.promise;
				expect(editor.renderer.renderPreview(frame)).toBeUndefined();
				expect(render).not.toHaveBeenCalled();
				encoding.resolve(new Blob([new Uint8Array(10)]));
				expect(await exporting).toMatchObject({ success: true });
				await editor.renderer.renderPreview(frame);
				expect(render).toHaveBeenCalledTimes(1);
			} finally {
				encoding.resolve(new Blob([new Uint8Array(10)]));
				await exporting;
				encode.mockRestore();
				render.mockRestore();
			}
		}));

	test("frames are kept for continuing only with room for them and every font in", () =>
		withCanvas(async () => {
			const editor = open("p", 0.1);
			editor.save.stop();
			const encode = spyOn(SceneExporter.prototype, "export").mockImplementation(async () => new Blob([new Uint8Array(10)]));
			const fonts = spyOn(editor.project, "loadSceneFonts").mockResolvedValue(true);
			const check = spyOn(room, "checkExportRoom").mockResolvedValue({ keep: true });
			const keep = spyOn(keptFrames.KeptFrames, "open").mockResolvedValue(null);
			const taken = spyOn(keptFrames, "keptBytes").mockResolvedValue(700);
			const forget = spyOn(keptFrames, "forgetKeptFrames").mockResolvedValue(undefined);
			const run = () => editor.renderer.exportProject({ options: { format: "mp4", quality: "high", includeAudio: false } });
			try {
				expect(await run()).toMatchObject({ success: true });
				expect(keep).toHaveBeenCalledTimes(1);
				expect(check.mock.lastCall?.[0]).toMatchObject({ kept: 700 });
				fonts.mockResolvedValue(false);
				expect(await run()).toMatchObject({ success: true });
				fonts.mockResolvedValue(true);
				check.mockResolvedValue({ keep: false });
				expect(await run()).toMatchObject({ success: true });
				expect(keep).toHaveBeenCalledTimes(1);
				expect(forget).not.toHaveBeenCalled();
				// No room for the video: what stopped exports left goes first.
				check.mockRejectedValueOnce(new room.NoExportRoom({ needed: 900, free: 300 })).mockResolvedValueOnce({ keep: true });
				expect(await run()).toMatchObject({ success: true });
				expect(forget).toHaveBeenCalledTimes(1);
				expect(check.mock.lastCall?.[0]).toMatchObject({ kept: 0 });
				check.mockRejectedValue(new room.NoExportRoom({ needed: 900, free: 300 }));
				expect(await run()).toMatchObject({ success: false, issue: { kind: "noRoom" } });
			} finally {
				for (const spy of [encode, fonts, check, keep, taken, forget]) spy.mockRestore();
			}
		}));

	/** Resolve real scene nodes while substituting the compositor and browser encoder. */
	const withFrameResolution = (
		run: (stubs: { cancel: typeof Output.prototype.cancel; finalize: typeof Output.prototype.finalize }) => Promise<void>,
		extraGlobals?: Record<string, unknown>,
	) => withCanvas(async () => {
		const render = spyOn(CanvasRenderer.prototype, "render").mockImplementation(function (this: InstanceType<typeof CanvasRenderer>, { node, time, signal }) {
			const work = resolveRenderTree({ node, time, signal, renderer: this })
				.finally(() => this.videoCache.finishFrame());
			return waitWithAbort(work, signal);
		});
		const start = spyOn(Output.prototype, "start").mockResolvedValue(undefined);
		const cancel = spyOn(Output.prototype, "cancel").mockResolvedValue(undefined);
		const finalize = spyOn(Output.prototype, "finalize").mockImplementation(async function (this: Output) {
			Object.defineProperty(this.target, "buffer", { value: new ArrayBuffer(10) });
		});
		const add = spyOn(CanvasSource.prototype, "add").mockResolvedValue(undefined);
		const close = spyOn(CanvasSource.prototype, "close").mockImplementation(() => {});
		try {
			await run({ cancel, finalize });
		} finally {
			close.mockRestore();
			add.mockRestore();
			finalize.mockRestore();
			cancel.mockRestore();
			start.mockRestore();
			render.mockRestore();
		}
	}, extraGlobals);

	test("a video decoder failure reports the asset and requires an override", () =>
		withFrameResolution(async ({ cancel, finalize }) => {
			const editor = open("p", 0.1);
			editor.save.stop();
			const decode = spyOn(VideoCache.prototype, "getFrameAt").mockImplementation(async ({ throwOnSeekError }) => {
				if (throwOnSeekError) throw new Error("Invalid video packet");
				return null;
			});

			try {
				const options = { format: "mp4", quality: "high" } as const;
				expect(await editor.project.export({ options })).toMatchObject({
					success: false, missingMedia: [{ id: videoAsset.id, error: "Invalid video packet" }],
				});
				expect(cancel).toHaveBeenCalledTimes(1);
				expect(finalize).not.toHaveBeenCalled();
				expect(editor.renderer.isExportRunning()).toBe(false);
				expect((await editor.project.export({ options: { ...options, allowMissing: true } })).success).toBe(true);
				expect(decode).toHaveBeenCalledTimes(2);
			} finally {
				decode.mockRestore();
			}
		}));

	test("preflight reports a corrupt nested video before mixdown or encoding and can omit it", () =>
		withFrameResolution(async ({ cancel, finalize }) => {
			const editor = open("p", 0.1, { nested: true });
			editor.save.stop();
			const probe = spyOn(videoProbe, "verifyVideoFile").mockImplementation(verifyVideoFile);
			const decode = spyOn(VideoCache.prototype, "getFrameAt");
			const progress = mock(() => {});
			const stages: string[] = [];
			try {
				const options = { format: "mp4", quality: "high", includeAudio: true } as const;
				expect(await editor.renderer.exportProject({ options, onProgress: progress })).toMatchObject({
					success: false,
					missingMedia: [{ id: videoAsset.id, name: videoAsset.name, unreadable: true }],
				});
				expect(progress).not.toHaveBeenCalled();
				expect(cancel).not.toHaveBeenCalled();
				expect(finalize).not.toHaveBeenCalled();
				expect(editor.renderer.isExportRunning()).toBe(false);
				const onStage = (stage: Parameters<typeof exportStageText>[0]) => stages.push(exportStageText(stage));
				expect((await editor.renderer.exportProject({ options: { ...options, allowMissing: true }, onStage })).success).toBe(true);
				expect(finalize).toHaveBeenCalledTimes(1);
				expect(decode).not.toHaveBeenCalled();
				expect(probe).toHaveBeenCalledTimes(2);
				// The stages, in the words the agent's export result uses.
				expect(stages[0]).toMatch(/^checking video \d+\/\d+$/);
				expect(stages.slice(-3)).toEqual(["mixing audio", "starting encoding", "finalizing video"]);
			} finally {
				decode.mockRestore();
			}
		}));

	test("graphics loss during encoding fails the export and releases its slot", () =>
		withFrameResolution(async ({ cancel, finalize }) => {
			const editor = open("p", 0.1);
			editor.save.stop();
			const generation = new AbortController();
			const decode = spyOn(VideoCache.prototype, "getFrameAt").mockResolvedValue(null);
			const entered = Promise.withResolvers<void>();
			const encoder = Promise.withResolvers<void>();
			const add = spyOn(CanvasSource.prototype, "add").mockImplementation(() => {
				entered.resolve();
				return encoder.promise;
			});
			Object.defineProperty(rendererDevice, "signal", { configurable: true, value: generation.signal });
			const options = { format: "mp4", quality: "high", includeAudio: false } as const;
			const exporting = editor.renderer.exportProject({ options });
			try {
				await Promise.race([entered.promise, exporting.then(() => { throw new Error("Export did not reach encoding"); })]);
				generation.abort(new GraphicsDeviceError("graphicsLost", "Graphics device was lost"));
				expect(await exporting).toEqual({
					success: false,
					error: "Graphics device was lost",
					issue: { kind: "graphicsLost" },
				});
				expect(cancel).toHaveBeenCalledTimes(1);
				expect(finalize).not.toHaveBeenCalled();
				expect(editor.renderer.isExportRunning()).toBe(false);
			} finally {
				encoder.resolve();
				await exporting;
				Reflect.deleteProperty(rendererDevice, "signal");
				add.mockRestore();
				decode.mockRestore();
			}
		}));

	test("a cancelled frame read releases the slot before the decoder settles", () =>
		withFrameResolution(async ({ cancel }) => {
			const editor = open("p", 0.1);
			editor.save.stop();
			const pending = Promise.withResolvers<null>();
			const reading = Promise.withResolvers<void>();
			const decode = spyOn(VideoCache.prototype, "getFrameAt").mockImplementationOnce(() => {
				reading.resolve();
				return pending.promise;
			}).mockResolvedValue(null);
			const options = { format: "mp4", quality: "high" } as const;
			const exporting = editor.project.export({ options });
			try {
				await reading.promise;
				editor.project.cancelExport();
				const result = await Promise.race([exporting, Bun.sleep(0).then(() => "waiting for frame")]);
				expect(result).toEqual({ success: false, cancelled: true });
				expect(decode.mock.calls[0]?.[0].signal?.aborted).toBe(true);
				expect(cancel).toHaveBeenCalledTimes(1);
				expect(editor.renderer.isExportRunning()).toBe(false);
				expect((await editor.project.export({ options })).success).toBe(true);
			} finally {
				pending.resolve(null);
				await exporting;
				decode.mockRestore();
			}
		}));

	test("cancelling while the file is finalized releases the slot at once and drops the late file", () =>
		withFrameResolution(async ({ cancel, finalize }) => {
			const editor = open("p", 0.1);
			editor.save.stop();
			const decode = spyOn(VideoCache.prototype, "getFrameAt").mockResolvedValue(null);
			const finalizing = Promise.withResolvers<void>();
			const finished = Promise.withResolvers<void>();
			// As the encoder library does: once finalizing, the output can no longer be cancelled and runs to its end.
			(finalize as unknown as Mock<typeof Output.prototype.finalize>).mockImplementationOnce(async function (this: Output) {
				Object.defineProperty(this, "state", { configurable: true, value: "finalizing" });
				finalizing.resolve();
				await finished.promise;
				Object.defineProperty(this.target, "buffer", { value: new ArrayBuffer(10) });
			});
			const options = { format: "mp4", quality: "high" } as const;
			const exporting = editor.project.export({ options });
			try {
				await finalizing.promise;
				editor.project.cancelExport();
				expect(await Promise.race([exporting, Bun.sleep(0).then(() => "waiting for the file")])).toEqual({ success: false, cancelled: true });
				expect(cancel).not.toHaveBeenCalled();
				expect(editor.renderer.isExportRunning()).toBe(false);
				// The next export starts while the cancelled one's file is still being finished.
				expect((await editor.project.export({ options })).success).toBe(true);
			} finally {
				finished.resolve();
				await exporting;
				decode.mockRestore();
			}
		}));

	class UnreadableImage {
		onerror?: () => void;
		set src(_url: string) {
			queueMicrotask(() => this.onerror?.());
		}
	}

	test.each(["color", "blur"] as const)("an unreadable image reports the asset and can be skipped with a %s background", (background) =>
		withFrameResolution(async ({ cancel, finalize }) => {
			const editor = open("p", 0.1);
			editor.save.stop();
			const [scene] = editor.scenes.getScenes();
			const image: MediaAsset = { id: "image", name: "Unreadable image", type: "image", file: new File(["invalid"], "photo.png"), url: "blob:unreadable-" + background };
			scene.tracks.main.elements = [{ ...clip(0.1), type: "image", mediaId: image.id }];
			if (background === "blur") {
				editor.project.getActive().settings.background = { type: "blur", blurIntensity: 5 };
			}
			editor.media.setAssets({ assets: [image] });
			const options = { format: "mp4", quality: "high" } as const;
			expect(await editor.project.export({ options })).toMatchObject({
				success: false,
				missingMedia: [{ id: image.id, name: image.name, error: "Image load failed", unreadable: true }],
			});
			expect(cancel).toHaveBeenCalledTimes(1);
			expect(finalize).not.toHaveBeenCalled();
			expect((await editor.project.export({ options: { ...options, allowMissing: true } })).success).toBe(true);
			expect(finalize).toHaveBeenCalledTimes(1);
		}, { Image: UnreadableImage }));

	test("a WAV is the mix of its part, brought to its loudness, without a frame or graphics; silence is refused (#1987)", () =>
		withCanvas(async () => {
			const editor = open("p", 4, { width: 1081 });
			editor.save.stop();
			const encode = spyOn(SceneExporter.prototype, "export").mockResolvedValue(null);
			const graphics = spyOn(rendererDevice, "requireReady").mockImplementation(() => { throw new GraphicsDeviceError("graphicsUnavailable", "none"); });
			const check = spyOn(room, "checkExportRoom").mockResolvedValue({ keep: true });
			const asked: { rangeStart?: number; duration: number }[] = [];
			let silent = false;
			// One second of the mix at a time: a steady tone, quiet enough for the limiter to leave it.
			const mix = spyOn(audioMixdown, "mixTimelineAudio").mockImplementation(async function* ({ rangeStart = 0, duration, gain = 1, onMixed }) {
				asked.push({ rangeStart, duration });
				if (silent) return;
				for (let at = rangeStart; at < duration; at += T(1)) {
					const tone = (level: number) => {
						const block = new TestAudioBuffer({ numberOfChannels: 2, length: audioMixdown.EXPORT_SAMPLE_RATE, sampleRate: audioMixdown.EXPORT_SAMPLE_RATE });
						for (const channel of [0, 1]) block.getChannelData(channel).forEach((_, i, samples) => { samples[i] = level * Math.sin((2 * Math.PI * 997 * i) / block.sampleRate); });
						return block;
					};
					onMixed?.(tone(0.05));
					yield tone(0.05 * gain);
				}
			});
			const run = (options = {}) => editor.renderer.exportProject({ options: { format: "wav", quality: "high", range: { start: T(1), end: T(3) }, ...options } });
			try {
				const result = await run({ loudness: -20 });
				expect(result.success).toBe(true);
				expect(asked.every(({ rangeStart, duration }) => rangeStart === T(1) && duration === T(3))).toBe(true);
				expect(result.loudness).toMatchObject({ target: -20 });
				expect(Math.abs(result.loudness!.after! + 20)).toBeLessThan(0.2);
				const input = new Input({ source: new BlobSource(result.file!), formats: ALL_FORMATS });
				expect(await input.computeDuration()).toBeCloseTo(2, 6);
				expect((await input.getPrimaryAudioTrack())?.codec).toBe("pcm-s16");
				expect(encode).not.toHaveBeenCalled();
				expect(check.mock.lastCall?.[0].bytes).toBeGreaterThan(2 * audioMixdown.EXPORT_SAMPLE_RATE * 4);
				expect(await run({ range: { start: T(9) } })).toMatchObject({ success: false, issue: { kind: "emptyRange" } });
				silent = true;
				expect(await run()).toMatchObject({ success: false, issue: { kind: "silent" } });
			} finally {
				for (const spy of [mix, check, graphics, encode]) spy.mockRestore();
			}
		}));

	test("a GIF is drawn into a silent video at its size and rate, made on the editor's server, and that video let go (#1710)", () =>
		withCanvas(async () => {
			const editor = open("p", 2);
			editor.save.stop();
			const outputFile = await import("@/export/output-file");
			const released = spyOn(outputFile, "releaseExportFile");
			const video = new Blob([new Uint8Array(10)], { type: "video/mp4" });
			const drawn: Record<string, unknown>[] = [];
			const encode = spyOn(SceneExporter.prototype, "export").mockImplementation(async function (this: any) {
				drawn.push({ format: this.format, quality: this.quality, bitrate: this.bitrate, audio: this.audio, fps: this.renderer.fps, width: this.renderer.outputWidth, height: this.renderer.outputHeight });
				return video;
			});
			const asked: { url: string; body?: unknown }[] = [];
			let ffmpeg = true;
			const fetching = spyOn(globalThis, "fetch").mockImplementation((async (url: string, init?: RequestInit) => {
				asked.push({ url: String(url), body: init?.body });
				if (String(url) === "/api/agent/video-convert") {
					return ffmpeg ? Response.json({ ok: true }) : Response.json({ error: "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG." }, { status: 503 });
				}
				return new Response("GIF89a", { headers: { "Content-Type": "image/gif" } });
			}) as typeof fetch);
			const stages: string[] = [];
			try {
				const result = await editor.renderer.exportProject({
					options: { format: "gif", quality: "low", includeAudio: true, loudness: -14, size: 2160, gif: { width: 320, fps: 12, loop: false, colors: "better" } },
					onStage: (stage) => stages.push(stage.kind),
				});
				expect(result.success).toBe(true);
				expect(result.file?.type).toBe("image/gif");
				expect(await result.file?.text()).toBe("GIF89a");
				// The 1080 × 1920 canvas at 320 wide, at the GIF's rate, without sound, sharp: the video's own settings do not count.
				expect(drawn).toEqual([{ format: "mp4", quality: "very_high", bitrate: undefined, audio: undefined, fps: { numerator: 12, denominator: 1 }, width: 320, height: 568 }]);
				expect(asked.map(({ url }) => url)).toEqual(["/api/agent/video-convert", "/api/agent/gif-export?fps=12&loop=0&colors=better"]);
				expect(asked[1].body).toBe(video);
				expect(stages.at(-1)).toBe("making-gif");
				expect(released).toHaveBeenCalledWith({ file: video });

				// Without FFmpeg it says so before a frame is drawn.
				ffmpeg = false;
				const refused = await editor.renderer.exportProject({ options: { format: "gif", quality: "high" } });
				expect(refused).toMatchObject({ success: false, error: "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG." });
				expect(encode).toHaveBeenCalledTimes(1);
			} finally {
				encode.mockRestore();
				fetching.mockRestore();
				released.mockRestore();
			}
		}));

	test("preflight checks only media used by the selected export", () =>
		withCanvas(async () => {
			const editor = open("p", 2, { nested: true });
			editor.save.stop();
			const [root, outer, inner] = editor.scenes.getScenes();
			const missingClip = { ...clip(1), mediaId: "trimmed-video" };
			inner.tracks.main.elements = [missingClip];
			// Outer shows the second half of inner. The missing clip ends exactly at the trim.
			outer.tracks.main.elements = outer.tracks.main.elements.map((element) => ({
				...element, duration: T(1), trimStart: T(1),
			}));
			root.tracks.main.elements.push({ ...clip(2), id: "hidden", mediaId: "hidden-clip", hidden: true, isSourceAudioEnabled: false });
			root.tracks.overlay.push({
				...root.tracks.main, id: "hidden-track", hidden: true,
				elements: [{ ...clip(2), mediaId: "hidden-track-video", isSourceAudioEnabled: false }],
			});
			const audio: UploadAudioElement = {
				id: "sound", type: "audio", sourceType: "upload", mediaId: "missing-audio", name: "Uploaded sound",
				startTime: T(0), duration: T(1), trimStart: T(0), trimEnd: T(0), params: {},
			};
			root.tracks.audio = [{ id: "audio", name: "Audio", type: "audio", muted: false, elements: [audio] }];
			inner.tracks.audio = [{
				...root.tracks.audio[0], id: "nested-audio",
				elements: [{ ...audio, mediaId: "trimmed-audio" }],
			}];
			const encode = spyOn(SceneExporter.prototype, "export").mockResolvedValue(new Blob([new Uint8Array(10)]));
			try {
				const options = { format: "mp4", quality: "high" } as const;
				expect((await editor.project.export({ options: { ...options, includeAudio: false } })).success).toBe(true);
				expect((await editor.project.export({ options: { ...options, includeAudio: true } })).missingMedia?.map(({ id }) => id))
					.toEqual(["missing-audio"]);
				expect(encode).toHaveBeenCalledTimes(1);
			} finally {
				encode.mockRestore();
			}
		}));

	test("the retry helper can restore references listed only in the folder export result", () =>
		withCanvas(async () => {
			const server = { useRenderer: true, request: { rev: "e1", includeAudio: false } };
			const read = spyOn(storageService, "loadMediaAsset").mockResolvedValue(videoAsset);
			const encode = spyOn(SceneExporter.prototype, "export").mockResolvedValue(new Blob([new Uint8Array(10)]));
			try {
				await withServer(server, async (log) => {
					const editor = open("p", 2, { missing: true });
					expect(editor.media.getMissingMedia()).toEqual([]);
					await pollExport();
					const { missingMedia } = await log.result();
					expect(missingMedia).toMatchObject([{ id: videoAsset.id }]);
					await retryMissingMedia(missingMedia);
					expect(read).toHaveBeenCalledWith({ projectId: "p", id: videoAsset.id });
					server.request = { ...server.request, rev: "e2" };
					await pollExport();
					expect(await log.result()).toMatchObject({ status: "done", rev: "e2" });
				});
			} finally {
				encode.mockRestore();
				read.mockRestore();
			}
		}));

	test("folder export reports missing references before claiming the request, and honors an override", () =>
		withCanvas(async () => {
			const encode = spyOn(SceneExporter.prototype, "export").mockResolvedValue(new Blob([new Uint8Array(10)]));
			const server = { useRenderer: true, request: { rev: "e1", includeAudio: false, allowMissing: false } };
			try {
				await withServer(server, async (log) => {
					open("p", 2, { missing: true, nested: true });
					await pollExport();
					expect(log.posts.map((post) => post.status)).toEqual(["error"]);
					expect(await log.result()).toMatchObject({ status: "error", missingMedia: [{ id: "m" }] });
					expect(encode).not.toHaveBeenCalled();
					server.request = { ...server.request, rev: "e2", allowMissing: true };
					await pollExport();
					expect(await log.result()).toMatchObject({ status: "done", rev: "e2" });
					expect(log.uploads).toBe(1);
				});
			} finally {
				encode.mockRestore();
			}
		}));

	test("both export entry points refuse odd MP4 canvas dimensions before audio preparation", () =>
		withCanvas(async () => {
			const encode = spyOn(SceneExporter.prototype, "export").mockResolvedValue(new Blob([new Uint8Array(10)]));
			const server = { request: { rev: "e1", format: "mp4", includeAudio: true }, useRenderer: true };
			try {
				await withServer(server, async (log) => {
					const editor = open("p", 2, { width: 1081 });
					const result = await editor.project.export({ options: { format: "mp4", quality: "high", includeAudio: true } });
					expect(result).toMatchObject({ success: false, error: expect.stringContaining("Choose WebM") });
					expect(editor.project.getExportState().progress).toBe(0);
					await pollExport();
					expect(log.posts.map((post) => post.status)).toEqual(["error"]);
					// The error says the size it would have written.
					const refused = await log.result();
					expect(refused).toMatchObject({ status: "error", error: result.error, width: 1081 });
					expect(refused.height).toBe(editor.project.getActive().settings.canvasSize.height);
					expect(log.uploads).toBe(0);
					expect(encode).not.toHaveBeenCalled();
					server.request = { rev: "e2", format: "webm", includeAudio: false };
					await pollExport();
					expect(await log.result()).toMatchObject({ status: "done", format: "webm", width: 1081 });
					// A scaled MP4 of the odd canvas has even sides: the agent's preflight checks that size, not the canvas.
					server.request = { rev: "e3", format: "mp4", includeAudio: false, preview: true } as typeof server.request;
					await pollExport();
					const scaled = await log.result();
					expect(scaled).toMatchObject({ status: "done", format: "mp4" });
					expect([scaled.width % 2, scaled.height % 2]).toEqual([0, 0]);
				});
			} finally {
				encode.mockRestore();
			}
		}));

	test("exports the root timeline once per rev; the file and its answer land in the workspace", () =>
		withServer({ request: { rev: "e1", name: "final" } }, async (log) => {
			await pollExport();
			await pollExport(); // once per rev
			expect(log.exports.length).toBe(1);
			expect(log.exports[0].options).toMatchObject({ format: "mp4", quality: "very_high", includeAudio: true, sceneId: "main" });
			expect(log.uploads).toBe(1);
			expect(log.posts[0]).toMatchObject({ rev: "e1", projectId: "p", status: "exporting", progress: 0 });
			expect(await log.result()).toMatchObject({ rev: "e1", projectId: "p", status: "done", file: "exports/final.mp4", bytes: 10, width: 1080, height: 1920, fps: 30, duration: 2 });
		}));

	test("a part of the timeline: the export makes it, and the answer has its length and place (#1987)", () =>
		withServer({ request: { rev: "e1", name: "part", start: 0.5, end: 1.51 } }, async (log) => {
			await pollExport();
			expect(log.exports[0].options.range).toEqual({ start: T(0.5), end: T(1.51) });
			// On whole frames: 1.51 s is nearest to frame 45.
			expect(await log.result()).toMatchObject({ status: "done", duration: 1, range: { from: 0.5, to: 1.5 } });
		}));

	test("a part past the end answers an error before the export starts, with how long the timeline is", () =>
		withServer({ request: { rev: "e1", start: 5 } }, async (log) => {
			await pollExport();
			expect(log.exports).toEqual([]);
			expect(await log.result()).toMatchObject({ status: "error", error: "start and end leave no frame of the timeline, which is 2 s long" });
		}));

	test("a WAV lands in the workspace without a video's size, frame rate or quality", () =>
		withServer({ request: { rev: "e1", name: "sound", format: "wav" } }, async (log) => {
			await pollExport();
			const result = await log.result();
			expect(result).toMatchObject({ status: "done", file: "exports/sound.wav", format: "wav", duration: 2, includeAudio: true });
			for (const key of ["width", "height", "fps", "quality", "range"]) expect(result).not.toHaveProperty(key);
		}));

	test("an fps of 29.97 in a request exports on the NTSC frame grid", () =>
		withServer({ request: { rev: "e1", fps: 29.97 } }, async (log) => {
			await pollExport();
			expect(log.exports[0].options.fps).toEqual({ numerator: 30000, denominator: 1001 });
		}));

	test("takes the editor as it is once the request has arrived", () =>
		withServer({ request: { rev: "e1" }, onRequest: () => open("p", 5) }, async (log) => {
			// The clip grew while the request was read: the export and the answer both use the new length.
			await pollExport();
			expect(log.exports[0].duration).toBe(T(5));
			expect(await log.result()).toMatchObject({ status: "done", duration: 5 });
		}));

	test("an export read during an unfinished edit tells the server so, and is taken when the edit ends", () => {
		// What each read of the request says about an edit in progress.
		const reads: (string | null)[] = [];
		return withServer({ request: { rev: "e1" }, onRequest: (headers) => reads.push(headers.get("x-bopencut-editing")) }, async (log) => {
			const editor = EditorCore.getInstance();
			// A field being typed in, or a drag: the timeline shows a change that is not made yet.
			editor.timeline.previewElements({ updates: [{ trackId: "track-main", elementId: "v", updates: { duration: T(1) } }] });
			await pollExport();
			expect(reads).toEqual(["1"]);
			expect(log.exports.length).toBe(0);
			expect(await log.result()).toBeNull();

			editor.timeline.discardPreview();
			// The file says done a moment before the tab is: the next test's export would be passed over until then.
			for (let i = 0; i < 100 && ((await log.result())?.status !== "done" || isExportBusy()); i++) await Bun.sleep(10);
			expect(reads.at(-1)).toBeNull();
			expect(log.exports.length).toBe(1);
			expect(log.exports[0].duration).toBe(T(2));
		});
	});

	test("a request waits for graphics; its asker is told why (the file changes once per state), and the tab takes it when they are ready", () => {
		let status: Record<string, unknown> = { state: "starting" };
		let loseOnRead = false;
		return withServer({ request: { rev: "graphics-wait" }, onRequest: () => { if (loseOnRead) status = { state: "recovering" }; } }, async (log) => {
			Object.defineProperty(rendererDevice, "status", { configurable: true, get: () => status });
			try {
				await pollExport();
				expect(await log.result()).toMatchObject({ rev: "graphics-wait", projectId: "p", status: "waiting", graphics: "starting", message: expect.stringContaining("starting") });
				// The same note again is not written again (its tab and time would change).
				const first = await log.result();
				await pollExport();
				expect(await log.result()).toEqual(first);
				status = { state: "unavailable", detail: "No adapter." };
				await pollExport();
				expect(await log.result()).toMatchObject({ status: "waiting", graphics: "unavailable", message: expect.stringContaining("No adapter. Choose Retry graphics") });
				// Ready when the request was asked for, lost by the time it came.
				status = { state: "ready" };
				loseOnRead = true;
				await pollExport();
				expect(await log.result()).toMatchObject({ status: "waiting", graphics: "recovering" });
				expect(log.posts.map((post) => post.status)).toEqual(["waiting", "waiting", "waiting", "waiting"]);
				expect(log.exports).toEqual([]);
				loseOnRead = false;
				status = { state: "ready" };
				await pollExport();
				expect(log.posts.map((post) => post.status)).toEqual(["waiting", "waiting", "waiting", "waiting", "exporting"]);
				expect(log.exports).toHaveLength(1);
				expect(await log.result()).toMatchObject({ rev: "graphics-wait", status: "done" });
				// Its answer stands: no note replaces it.
				status = { state: "recovering" };
				await pollExport();
				expect(await log.result()).toMatchObject({ rev: "graphics-wait", status: "done" });
			} finally {
				Reflect.deleteProperty(rendererDevice, "status");
			}
		});
	});

	test("a note another tab's claim refused is posted again once that tab let go of the request", () =>
		withServer({ request: { rev: "held" }, result: { rev: "held", projectId: "p", tab: "other", status: "exporting", updatedAt: new Date().toISOString() } }, async (log) => {
			Object.defineProperty(rendererDevice, "status", { configurable: true, value: { state: "recovering" } });
			await pollExport();
			expect(await log.result()).toMatchObject({ status: "exporting", tab: "other" });
			// The other tab released it before exporting.
			await handleExportResult(new Request("http://x/", { method: "POST", body: JSON.stringify({ rev: "held", projectId: "p", tab: "other", status: "release" }) }), log.workspace);
			await pollExport();
			expect(await log.result()).toMatchObject({ rev: "held", status: "waiting", graphics: "recovering" });
			expect(log.posts.map((post) => post.status)).toEqual(["waiting", "waiting"]);
		}));

	test("graphics that come back while a note is posted are acted on when that read ends", () => {
		let status = { state: "starting" };
		return withServer({ request: { rev: "back" }, onPost: (post) => { if (post.status === "waiting") { status = { state: "ready" }; exportGraphicsChanged(); } } }, async (log) => {
			Object.defineProperty(rendererDevice, "status", { configurable: true, get: () => status });
			await pollExport();
			expect(log.posts.map((post) => post.status)).toEqual(["waiting", "exporting"]);
			expect(await log.result()).toMatchObject({ rev: "back", status: "done" });
		});
	});

	test("a note a claim replaced is posted again once that claim is released, in the same graphics state", () =>
		withServer({ request: { rev: "again" } }, async (log) => {
			Object.defineProperty(rendererDevice, "status", { configurable: true, value: { state: "recovering" } });
			await pollExport();
			const post = (body: Record<string, unknown>) => handleExportResult(new Request("http://x/", { method: "POST", body: JSON.stringify({ rev: "again", projectId: "p", tab: "other", ...body }) }), log.workspace);
			expect((await post({ status: "exporting", progress: 0 })).ok).toBe(true);
			expect((await post({ status: "release" })).ok).toBe(true);
			expect(await log.result()).toBeNull();
			await pollExport();
			expect(await log.result()).toMatchObject({ rev: "again", status: "waiting", graphics: "recovering" });
		}));

	test("a timed read during a read is not repeated after it; a graphics change is", () => {
		let during: (() => void) | null = () => void pollExport();
		return withServer({ request: { rev: "slow" }, onRequest: () => { const run = during; during = null; run?.(); } }, async (log) => {
			Object.defineProperty(rendererDevice, "status", { configurable: true, value: { state: "starting" } });
			await pollExport();
			expect(log.gets).toBe(1);
			during = exportGraphicsChanged;
			await pollExport();
			expect(log.gets).toBe(3);
		});
	});

	test("a project switch while a request is read without graphics posts no note", () =>
		withServer({ request: { rev: "e1", projectId: "p" }, onRequest: () => open("q") }, async (log) => {
			Object.defineProperty(rendererDevice, "status", { configurable: true, value: { state: "starting" } });
			await pollExport();
			expect(log.posts).toEqual([]);
			expect(await log.result()).toBeNull();
		}));

	test("takes the editor as it is once the request is taken", () =>
		withServer({ request: { rev: "e1" }, onClaim: () => open("p", 7) }, async (log) => {
			await pollExport();
			expect(log.exports[0].duration).toBe(T(7));
			expect(await log.result()).toMatchObject({ status: "done", duration: 7 });
		}));

	test.each(["recovering", "unavailable"])("releases a claim when graphics becomes %s before the export", (next) => {
		let state: string = next;
		return withServer({ request: { rev: "release-on-recovery" }, onClaim: () => { state = next; } }, async (log) => {
			Object.defineProperty(rendererDevice, "status", { configurable: true, get: () => ({ state, detail: "No adapter." }) });
			try {
				await pollExport();
				expect(await log.result()).toMatchObject({ status: "waiting", graphics: next });
				state = "ready";
				await pollExport();
				expect(log.exports).toHaveLength(0);
				expect(await log.result()).toBeNull();
				// Its asker is told again why the request waits.
				await pollExport();
				expect(await log.result()).toMatchObject({ status: "waiting", graphics: next });
				state = "ready";
				await pollExport();
				expect(log.exports).toHaveLength(1);
				expect(await log.result()).toMatchObject({ rev: "release-on-recovery", status: "done" });
			} finally {
				Reflect.deleteProperty(rendererDevice, "status");
			}
		});
	});

	test("a project switch while the request is read leaves the request alone", () =>
		withServer({ request: { rev: "e1", projectId: "p" }, onRequest: () => open("q") }, async (log) => {
			await pollExport();
			expect(log.exports.length).toBe(0);
			expect(log.posts.length).toBe(0);
			expect(await log.result()).toBeNull();
		}));

	test("waits while another export runs", () =>
		withServer({ request: { rev: "e1" } }, async (log) => {
			(EditorCore.getInstance().renderer as any).isExportRunning = () => true;
			await pollExport();
			expect(log.gets).toBe(0);
			expect(log.exports.length).toBe(0);
		}));

	test("leaves a request another tab is exporting; takes it over once that tab is gone", async () => {
		await withServer({ request: { rev: "e1" }, result: { rev: "e1", status: "exporting", tab: "other", updatedAt: new Date().toISOString() } }, async (log) => {
			await pollExport();
			expect(log.exports.length).toBe(0);
			expect(await log.result()).toMatchObject({ tab: "other" });
		});
		await withServer({ request: { rev: "e1" }, result: { rev: "e1", status: "exporting", tab: "other", updatedAt: new Date(Date.now() - CLAIM_MS - 1000).toISOString() } }, async (log) => {
			await pollExport();
			expect(log.exports.length).toBe(1);
			expect(await log.result()).toMatchObject({ status: "done" });
		});
	});

	test("a request answered before (for example before a reload) is not exported again", () =>
		withServer({ request: { rev: "e1" }, result: { rev: "e1", status: "done", file: "exports/old.mp4" } }, async (log) => {
			await pollExport();
			await pollExport();
			expect(log.exports.length).toBe(0);
			expect(log.posts.length).toBe(1); // refused once, then known as answered
			expect(await log.result()).toMatchObject({ status: "done", file: "exports/old.mp4" });
		}));

	test("a lost reply after the video was saved keeps its answer and is not exported again", () =>
		withServer({ request: { rev: "e1", name: "final" }, replyLost: true }, async (log) => {
			await pollExport();
			await pollExport();
			expect(log.exports.length).toBe(1);
			expect(log.uploads).toBe(1);
			expect(log.posts.map((p) => p.status)).toEqual(["exporting", "error"]); // the error is refused
			expect(await log.result()).toMatchObject({ status: "done", file: "exports/final.mp4" });
		}));

	test("closing or reopening the project during the export stops it", () =>
		withServer({ request: { rev: "e1" }, duringExport: () => open("q") }, async (log) => {
			await pollExport();
			expect(log.uploads).toBe(0);
			expect(await log.result()).toMatchObject({ status: "error", error: expect.stringContaining("cancelled") });
		}));
});
