import {
	getCompositorCanvas,
	getLastFrameProfile,
	initCompositor,
	releaseEffectTable,
	releaseTexture,
	renderFrame,
	renderFrameToTexture,
	resizeCompositor,
	uploadEffectTable,
	uploadTexture,
} from "opencut-wasm";
import {
	incrementCounter,
	isRenderPerfEnabled,
	recordWasmFrameProfile,
} from "@/diagnostics/render-perf";
import type {
	ExternalTextureDescriptor,
	FrameDescriptor,
	RenderedTextureDescriptor,
	TableDescriptor,
	TextureUploadDescriptor,
} from "./types";
import { drawRenderedTexture } from "./draw-rendered-texture";
import { clearCompoundPictures, dropCompoundPicture } from "./compound-pictures";
import { fitSurfaceSize } from "../scale";
import { withOutlineOpacity } from "./outline-opacity";

/**
 * One slot in the derived-texture cache. The OffscreenCanvas is persistent —
 * we reuse and redraw into it across frames, which is the change that takes
 * the WebGL upload path off the per-frame critical path for static content.
 */
type RenderedCacheEntry = {
	kind: "rendered";
	canvas: OffscreenCanvas;
	contentHash: string;
	width: number;
	height: number;
};

type ExternalCacheEntry = {
	kind: "external";
	source: CanvasImageSource;
	width: number;
	height: number;
	version?: number | string;
};

/** A texture the compositor drew itself; kept here so it is released once no frame uses it. */
type CompositedCacheEntry = {
	kind: "composited";
};

/** A table of colors effect passes look up. Its id stands for its colors, so it is uploaded once. */
type TableCacheEntry = {
	kind: "table";
};

class WasmCompositor {
	private canvas: HTMLCanvasElement | null = null;
	private initializedSize: { width: number; height: number } | null = null;
	private cache = new Map<string, RenderedCacheEntry | ExternalCacheEntry | CompositedCacheEntry | TableCacheEntry>();

	reset() {
		this.canvas = null;
		this.initializedSize = null;
		this.cache.clear();
		clearCompoundPictures();
	}

	ensureInitialized({ width, height }: { width: number; height: number }) {
		if (!this.canvas) {
			initCompositor(width, height);
			this.canvas = getCompositorCanvas();
			this.initializedSize = { width, height };
			return;
		}

		if (
			!this.initializedSize ||
			this.initializedSize.width !== width ||
			this.initializedSize.height !== height
		) {
			resizeCompositor(width, height);
			this.initializedSize = { width, height };
		}
	}

	getCanvas(): HTMLCanvasElement {
		if (!this.canvas) {
			throw new Error("Compositor is not initialized");
		}
		return this.canvas;
	}

	syncTextures(
		textures: TextureUploadDescriptor[],
		{ releaseUnused = true, maxTextureDimension = Infinity }: {
			releaseUnused?: boolean;
			maxTextureDimension?: number;
		} = {},
	) {
		if (releaseUnused) {
			const nextIds = new Set(textures.map((texture) => texture.id));
			for (const [previousId, { kind }] of this.cache) {
				if (!nextIds.has(previousId)) {
					if (kind === "table") releaseEffectTable(previousId);
					else releaseTexture(previousId);
					this.cache.delete(previousId);
					dropCompoundPicture(previousId);
				}
			}
		}

		for (const texture of textures) {
			// Drawn on the GPU when its frame was built (`renderToTexture`): nothing to upload.
			if (texture.kind === "composited") continue;
			if (texture.kind === "table") {
				this.syncTable(texture);
				continue;
			}
			if (texture.kind === "external") {
				const sized = Math.max(texture.width, texture.height) > maxTextureDimension
					? { ...texture, ...fitSurfaceSize(texture.width, texture.height, maxTextureDimension) }
					: texture;
				this.syncExternalTexture(sized);
			} else {
				this.syncRenderedTexture(texture);
			}
		}
	}

	render(frame: FrameDescriptor) {
		renderFrame(withOutlineOpacity(frame));
		if (isRenderPerfEnabled()) {
			recordWasmFrameProfile(
				getLastFrameProfile() as Array<{ name: string; durationMs: number }>,
			);
		}
	}

	/**
	 * Composites `frame` on the GPU into texture `id`, which later frames draw as a layer: the picture of a
	 * compound clip. It stays on the GPU; the shared compositor canvas is not touched.
	 */
	renderToTexture(frame: FrameDescriptor, id: string) {
		renderFrameToTexture(id, withOutlineOpacity(frame));
		this.cache.set(id, { kind: "composited" });
	}

	private syncTable({ id, table }: TableDescriptor) {
		if (this.cache.has(id)) return;
		uploadEffectTable(id, table.width, table.height, table.depth, table.values);
		this.cache.set(id, { kind: "table" });
	}

	private syncExternalTexture(texture: ExternalTextureDescriptor) {
		const previous = this.cache.get(texture.id);
		if (
			previous?.kind === "external" &&
			previous.source === texture.source &&
			previous.version === texture.version &&
			previous.width === texture.width &&
			previous.height === texture.height
		) {
			incrementCounter({ name: "textureCacheHit" });
			return;
		}

		incrementCounter({ name: "textureUpload" });
		incrementCounter({
			name: "textureUploadPixels",
			by: texture.width * texture.height,
		});
		uploadTexture({
			id: texture.id,
			source: ensureOffscreenCanvas({
				source: texture.source,
				width: texture.width,
				height: texture.height,
				label: `texture upload ${texture.id}`,
			}),
			width: texture.width,
			height: texture.height,
		});
		this.cache.set(texture.id, {
			kind: "external",
			source: texture.source,
			width: texture.width,
			height: texture.height,
			version: texture.version,
		});
	}

	private syncRenderedTexture(texture: RenderedTextureDescriptor) {
		const previous = this.cache.get(texture.id);
		if (
			previous?.kind === "rendered" &&
			previous.contentHash === texture.contentHash &&
			previous.width === texture.width &&
			previous.height === texture.height
		) {
			incrementCounter({ name: "textureCacheHit" });
			return;
		}

		const canvas =
			previous?.kind === "rendered" &&
			previous.width === texture.width &&
			previous.height === texture.height
				? previous.canvas
				: createBackingCanvas({
						width: texture.width,
						height: texture.height,
					});

		const ctx = canvas.getContext("2d");
		if (!ctx) {
			throw new Error(`Failed to get 2d context for texture ${texture.id}`);
		}
		drawRenderedTexture(ctx, texture);

		incrementCounter({ name: "textureUpload" });
		incrementCounter({
			name: "textureUploadPixels",
			by: texture.width * texture.height,
		});
		uploadTexture({
			id: texture.id,
			source: canvas,
			width: texture.width,
			height: texture.height,
			isMask: texture.isMask,
		});
		this.cache.set(texture.id, {
			kind: "rendered",
			canvas,
			contentHash: texture.contentHash,
			width: texture.width,
			height: texture.height,
		});
	}
}

export const wasmCompositor = new WasmCompositor();

function createBackingCanvas({
	width,
	height,
}: {
	width: number;
	height: number;
}): OffscreenCanvas {
	if (typeof OffscreenCanvas === "undefined") {
		throw new Error("OffscreenCanvas is not supported in this environment");
	}
	return new OffscreenCanvas(width, height);
}

function ensureOffscreenCanvas({
	source,
	width,
	height,
	label,
}: {
	source: CanvasImageSource;
	width: number;
	height: number;
	label: string;
}): OffscreenCanvas {
	if (source instanceof OffscreenCanvas && source.width === width && source.height === height) {
		return source;
	}

	if (typeof OffscreenCanvas === "undefined") {
		throw new Error(`OffscreenCanvas is required for ${label}`);
	}

	const canvas = new OffscreenCanvas(width, height);
	const context = canvas.getContext("2d");
	if (!context) {
		throw new Error(`Failed to get 2d context for ${label}`);
	}
	context.clearRect(0, 0, width, height);
	context.drawImage(source, 0, 0, width, height);
	return canvas;
}
