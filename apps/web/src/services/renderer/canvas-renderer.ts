import type { FrameRate } from "opencut-wasm";
import type { AnyBaseNode } from "./nodes/base-node";
import { renderTargetSize } from "./scale";
import { buildFrameDescriptor } from "./compositor/frame-descriptor";
import type { FrameDescriptor } from "./compositor/types";
import { wasmCompositor } from "./compositor/wasm-compositor";
import { isPlainFrame, PlainFrames } from "./compositor/plain-frame";
import { resolveRenderTree } from "./resolve";
import { takeOffBackground } from "./see-through";
import type { ProxyInfo } from "@/services/proxies/mapping";
import { waitWithAbort } from "@/utils/abort";
import { createFrameQueue, frameDeadline } from "./render-queue";
import { VideoCache } from "@/services/video-cache/service";
import { MIN_GPU_CANVAS_DIMENSION, previewCanvasSize } from "@/canvas/sizes";
import { canvasSizeError, checkGraphicsContext, getRendererLimits, rendererDevice, rendersInSoftware, rethrowGraphicsFailure } from "./renderer-device";
import {
	measureSpanAsync,
	measureSpanSync,
	onRenderPerfFrameComplete,
} from "@/diagnostics/render-perf";
import type { MediaFile } from "@/media/media-file";

export type CanvasRendererParams = {
	width: number;
	height: number;
	fps: FrameRate;
	/** Preview target scale; project coordinates remain unchanged. */
	renderScale?: number;
	/**
	 * Keep video textures at source resolution up to the device limit.
	 */
	exactFrames?: boolean;
	/** Exports and snapshots must match the requested size. */
	requireFullSize?: boolean;
	/** Where nothing is drawn the frame is see-through instead of black. It is drawn twice: for pictures, not for playing. */
	transparent?: boolean;
	strictVideoDecoding?: boolean;
	/** Export reports source decode failures in its missing-media result. */
	onMediaFailure?: (mediaId: string, error: unknown) => void;
};

// The WASM compositor and its textures are shared by all renderers: one frame at a time (see
// HUNG_FRAME_MS in render-queue.ts for the one exception).
const queueFrame = createFrameQueue();
type PreviewRender = {
	proxies?: ReadonlyMap<string, { info: ProxyInfo; file: MediaFile }>;
	onProxyUnavailable?: (key: string) => void;
	originals?: VideoCache;
	valid: () => boolean;
};
type RenderOptions = {
	signal?: AbortSignal;
	preview?: PreviewRender;
	/** Playing or scrubbing: motion blur is drawn from fewer moments (see `reducedMotion`). */
	quick?: boolean;
};

function checkPreviewTarget(preview?: PreviewRender) {
	if (preview && !preview.valid()) throw new DOMException("Scrub target changed", "AbortError");
}

export class CanvasRenderer {
	width: number;
	height: number;
	fps: FrameRate;
	private requestedScale: number;
	private target: { width: number; height: number; scale: number };
	private outputCanvas: HTMLCanvasElement;
	private requireFullSize: boolean;
	private readonly transparent: boolean;
	/** This renderer's frame drawing now: a hung frame let go of (see HUNG_FRAME_MS) no longer is. */
	private drawing: object | null = null;

	readonly exactFrames: boolean;
	readonly strictVideoDecoding: boolean;
	readonly onMediaFailure?: CanvasRendererParams["onMediaFailure"];
	readonly failedMediaIds = new Set<string>();
	readonly videoCache = new VideoCache();
	private readonly plainFrames = new PlainFrames();
	/** Whether the last frame was drawn `quick` with fewer moments than it gets otherwise. */
	reducedMotion = false;

	constructor({ width, height, fps, renderScale = 1, exactFrames = false, requireFullSize = false, transparent = false, strictVideoDecoding = false, onMediaFailure }: CanvasRendererParams) {
		this.transparent = transparent;
		this.exactFrames = exactFrames;
		this.strictVideoDecoding = strictVideoDecoding;
		this.onMediaFailure = onMediaFailure;
		const size = requireFullSize ? { width, height } : previewCanvasSize({ width, height });
		this.width = size.width;
		this.height = size.height;
		this.fps = fps;
		this.requestedScale = renderScale;
		this.requireFullSize = requireFullSize;
		const { maxSurfaceDimension } = getRendererLimits();
		this.target = this.getRenderTarget(maxSurfaceDimension);
		this.outputCanvas = document.createElement("canvas");
		if (maxSurfaceDimension !== undefined || Math.max(this.outputWidth, this.outputHeight) <= MIN_GPU_CANVAS_DIMENSION) {
			this.resizeOutputCanvas();
		}
	}

	/**
	 * Renders at another scale from the next frame on (preview quality, a resized panel). The renderer and
	 * its decoded video stay: frames are sized when they are drawn. True when the output size changes.
	 */
	setRenderScale(scale: number): boolean {
		if (!Number.isFinite(scale) || scale <= 0 || scale === this.requestedScale) return false;
		const before = this.target;
		this.requestedScale = scale;
		this.target = this.getRenderTarget(getRendererLimits().maxSurfaceDimension);
		return this.target.width !== before.width || this.target.height !== before.height;
	}

	get renderScale() { return this.target.scale; }
	get outputWidth() { return this.target.width; }
	get outputHeight() { return this.target.height; }

	private getRenderTarget(max = Infinity) {
		const { width, height } = this;
		if (this.requireFullSize) {
			const error = canvasSizeError({ width, height }, max);
			if (error) throw new Error(error);
		}
		const scale = Math.min(this.requestedScale, max / Math.max(width, height));
		return { ...renderTargetSize({ width, height, scale }), scale };
	}

	private resizeOutputCanvas() {
		if (this.outputCanvas.width !== this.outputWidth) this.outputCanvas.width = this.outputWidth;
		if (this.outputCanvas.height !== this.outputHeight) this.outputCanvas.height = this.outputHeight;
	}

	getOutputCanvas(): HTMLCanvasElement {
		return this.outputCanvas;
	}

	async render({ node, time, signal, preview, quick }: { node: AnyBaseNode; time: number } & RenderOptions) {
		try {
			return await this.renderToCanvas({ node, time, signal, preview, quick, targetCanvas: this.outputCanvas });
		} finally {
			preview?.originals?.clear();
		}
	}

	private async renderFrame({
		node,
		time,
		signal,
		targetCanvas,
		preview,
		quick,
	}: {
		node: AnyBaseNode;
		time: number;
		signal: AbortSignal;
		targetCanvas: HTMLCanvasElement;
	} & Omit<RenderOptions, "signal">) {
		checkPreviewTarget(preview);
		if (preview?.originals) this.videoCache.takePreparedSources(preview.originals);
		const { maxSurfaceDimension, maxTextureDimension } = getRendererLimits();
		this.target = this.getRenderTarget(maxSurfaceDimension);
		if (targetCanvas !== this.outputCanvas) {
			const error = canvasSizeError(targetCanvas, maxSurfaceDimension);
			if (error) throw new Error(error);
		}
		let reduced = false;
		await measureSpanAsync({
			name: "resolve",
			fn: () => resolveRenderTree({ node, renderer: this, time, signal, proxies: preview?.proxies,
				onProxyUnavailable: preview?.onProxyUnavailable, quick, onReduced: () => { reduced = true; } }),
		});
		this.reducedMotion = reduced;
		signal.throwIfAborted();
		checkPreviewTarget(preview);
		checkGraphicsContext();
		const { frame, textures } = await measureSpanAsync({
			name: "buildFrame",
			fn: () => buildFrameDescriptor({ node, renderer: this, signal }),
		});
		signal.throwIfAborted();
		checkPreviewTarget(preview);
		checkGraphicsContext();
		// Without a graphics card, frames that need no shader skip the compositor (see plain-frame.ts).
		if (rendersInSoftware() && !this.transparent && isPlainFrame(frame, textures)) {
			if (targetCanvas === this.outputCanvas) this.resizeOutputCanvas();
			const ctx = targetCanvas.getContext("2d");
			if (!ctx) throw new Error("Failed to get target canvas context");
			measureSpanSync({ name: "drawPlain", fn: () => this.plainFrames.draw(ctx, frame, textures) });
			rendererDevice.markFramePresented();
			onRenderPerfFrameComplete();
			return;
		}
		this.plainFrames.clear();
		wasmCompositor.ensureInitialized({
			width: this.outputWidth,
			height: this.outputHeight,
		});
		measureSpanSync({
			name: "syncTextures",
			fn: () => wasmCompositor.syncTextures(textures, { maxTextureDimension }),
		});
		if (targetCanvas === this.outputCanvas) this.resizeOutputCanvas();
		const ctx = targetCanvas.getContext("2d");
		if (!ctx) throw new Error("Failed to get target canvas context");
		const present = (shown: FrameDescriptor) => {
			measureSpanSync({
				name: "renderFrame",
				fn: () => wasmCompositor.render(shown),
			});

			// WebGL effects share the staging surface. Present and copy without yielding.
			checkGraphicsContext();
			measureSpanSync({
				name: "drawImage",
				fn: () => ctx.drawImage(wasmCompositor.getCanvas(), 0, 0, targetCanvas.width, targetCanvas.height),
			});
		};
		present(frame);
		if (this.transparent) {
			const pixels = () => ctx.getImageData(0, 0, targetCanvas.width, targetCanvas.height);
			const picture = pixels();
			present({ ...frame, clear: { color: [1, 1, 1, 1] } });
			takeOffBackground(picture.data, pixels().data);
			ctx.putImageData(picture, 0, 0);
		}
		rendererDevice.markFramePresented();
		onRenderPerfFrameComplete();
	}

	async renderToCanvas({
		node,
		time,
		targetCanvas,
		preview,
		quick,
		signal,
	}: {
		node: AnyBaseNode;
		time: number;
		targetCanvas: HTMLCanvasElement;
	} & RenderOptions) {
		signal?.throwIfAborted();
		const generation = rendererDevice.requireReady();
		const deadline = frameDeadline(signal);
		const frameSignal = AbortSignal.any([deadline.signal, generation]);
		const frame = {};
		const task = queueFrame(() => (async () => {
			deadline.start();
			this.drawing = frame;
			frameSignal.throwIfAborted();
			checkGraphicsContext();
			await this.renderFrame({ node, time, signal: frameSignal, targetCanvas, preview, quick });
		})().catch((error: unknown) => {
			frameSignal.throwIfAborted();
			rethrowGraphicsFailure(error);
		}).finally(() => {
			deadline.stop();
			// A hung frame let go of finishes late: the video cache is the frame's drawing now.
			if (this.drawing !== frame) return;
			this.drawing = null;
			// A frame superseded while scrubbing keeps the files that decode in software, so a phone does not
			// ask for its busy hardware decoder again on every frame. A lost graphics device starts over.
			if (frameSignal.aborted) this.videoCache.clear({ keepSoftwareFiles: !generation.aborted });
			else this.videoCache.finishFrame();
		}), frameSignal);
		return waitWithAbort(task, frameSignal);
	}
}
