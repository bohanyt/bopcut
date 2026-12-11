import {
	VisualNode,
	type ResolvedVisualSourceNodeState,
	type VisualNodeParams,
} from "./visual-node";
import { fitSurfaceSize } from "../scale";
import { onMediaUrlRevoked } from "@/media/url-release";

export interface ImageNodeParams extends VisualNodeParams {
	mediaId: string;
	url: string;
	maxSourceSize?: number;
}

export interface CachedImageSource {
	source: HTMLImageElement | OffscreenCanvas;
	width: number;
	height: number;
	naturalWidth: number;
	naturalHeight: number;
}

/** Decoded images by URL and size, least recently used first. */
const imageSourceCache = new Map<string, Promise<CachedImageSource>>();
/** The decoded size in bytes of each loaded entry (one still loading has none yet). */
const imageSourceBytes = new Map<string, number>();
/** When each entry was last asked for (performance.now()). */
const imageSourceUsed = new Map<string, number>();
let cachedImageBytes = 0;
let trimTimer: ReturnType<typeof setTimeout> | undefined;
const cacheKeyOf = (url: string, maxSourceSize?: number) => `${url}::${maxSourceSize ?? "full"}`;
const MIB = 1024 * 1024;
/**
 * An image asked for this recently is in use (on screen, or in the frames an export is drawing) and is
 * never let go, so drawing more images than the budget holds does not decode them again every frame.
 * The time is when it was asked for, not when it was drawn: a frame whose other images take longer than
 * this to decode may let it go before drawing it (it still draws; the next frame decodes it again).
 */
const IN_USE_MS = 2000;

/**
 * Bytes of decoded images kept: 48 MiB per GiB of device memory, from 96 MiB to 384 MiB. Browsers that
 * do not tell their memory get 192 MiB. A few large photos at an export's full size are enough to fill
 * it on a phone, so the least recently drawn go first.
 */
function imageCacheBudget(): number {
	const memory = typeof navigator === "undefined" ? undefined : (navigator as { deviceMemory?: number }).deviceMemory;
	return Math.min(384 * MIB, Math.max(96 * MIB, (memory ?? 4) * 48 * MIB));
}

function forgetImageSource(key: string): void {
	imageSourceCache.delete(key);
	imageSourceUsed.delete(key);
	const bytes = imageSourceBytes.get(key);
	if (bytes === undefined) return;
	imageSourceBytes.delete(key);
	cachedImageBytes -= bytes;
}

/**
 * Lets go of the least recently used loaded images not in use until the cache fits its budget. When
 * images in use keep it over, it looks again `IN_USE_MS` later, once they may have gone out of use.
 */
function trimImageSources(): void {
	const budget = imageCacheBudget();
	const now = performance.now();
	for (const key of imageSourceCache.keys()) {
		if (cachedImageBytes <= budget) return;
		if (!imageSourceBytes.has(key) || now - (imageSourceUsed.get(key) ?? 0) < IN_USE_MS) continue;
		forgetImageSource(key);
	}
	if (cachedImageBytes > budget && trimTimer === undefined) {
		trimTimer = setTimeout(() => {
			trimTimer = undefined;
			trimImageSources();
		}, IN_USE_MS);
	}
}

// A revoked URL can never load again, so its decoded (and resized) pixels are dropped with it: on a
// project switch or when the image is removed. Undo gives the restored image a new URL.
onMediaUrlRevoked((url) => {
	const prefix = `${url}::`;
	for (const key of imageSourceCache.keys()) if (key.startsWith(prefix)) forgetImageSource(key);
});

/** How many decoded image sources are kept, and their bytes (for tests). */
export const cachedImageSourceCount = () => imageSourceCache.size;
export const cachedImageSourceBytes = () => cachedImageBytes;

export function loadImageSource({
	url,
	maxSourceSize,
}: {
	url: string;
	maxSourceSize?: number;
}): Promise<CachedImageSource> {
	const cacheKey = cacheKeyOf(url, maxSourceSize);

	const cached = imageSourceCache.get(cacheKey);
	imageSourceUsed.set(cacheKey, performance.now());
	if (cached) {
		// Used again: moved to the end, so it is let go last.
		imageSourceCache.delete(cacheKey);
		imageSourceCache.set(cacheKey, cached);
		return cached;
	}

	const promise = (async (): Promise<CachedImageSource> => {
		const image = new Image();

		await new Promise<void>((resolve, reject) => {
			image.onload = () => resolve();
			image.onerror = () => reject(new Error("Image load failed"));
			image.src = url;
		});

		const naturalWidth = image.naturalWidth;
		const naturalHeight = image.naturalHeight;
		if (!naturalWidth || !naturalHeight) throw new Error("Image has no drawable dimensions");
		const { width, height } = fitSurfaceSize(naturalWidth, naturalHeight, maxSourceSize ?? Infinity);
		if (width !== naturalWidth || height !== naturalHeight) {
			const offscreen = new OffscreenCanvas(width, height);
			const ctx = offscreen.getContext("2d");
			if (!ctx) throw new Error("Failed to create a canvas for resizing the image");
			ctx.drawImage(image, 0, 0, width, height);
			return { source: offscreen, width, height, naturalWidth, naturalHeight };
		}

		return { source: image, width, height, naturalWidth, naturalHeight };
	})();

	imageSourceCache.set(cacheKey, promise);
	void promise.then(
		({ width, height }) => {
			if (imageSourceCache.get(cacheKey) !== promise) return;
			const bytes = width * height * 4;
			imageSourceBytes.set(cacheKey, bytes);
			cachedImageBytes += bytes;
			trimImageSources();
		},
		() => {
			if (imageSourceCache.get(cacheKey) === promise) forgetImageSource(cacheKey);
		},
	);
	return promise;
}

export class ImageNode extends VisualNode<
	ImageNodeParams,
	ResolvedVisualSourceNodeState & { source: CachedImageSource["source"] }
> {}
