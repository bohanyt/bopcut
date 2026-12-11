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
let cachedImageBytes = 0;
const cacheKeyOf = (url: string, maxSourceSize?: number) => `${url}::${maxSourceSize ?? "full"}`;
const MIB = 1024 * 1024;

/**
 * Bytes of decoded images kept: 48 MiB per GiB of device memory, from 96 MiB to 384 MiB. A few large
 * photos at an export's full size are enough to fill it on a phone, so the least recently drawn go first.
 */
function imageCacheBudget(): number {
	const memory = typeof navigator === "undefined" ? undefined : (navigator as { deviceMemory?: number }).deviceMemory;
	return Math.min(384 * MIB, Math.max(96 * MIB, (memory ?? 8) * 48 * MIB));
}

function forgetImageSource(key: string): void {
	imageSourceCache.delete(key);
	const bytes = imageSourceBytes.get(key);
	if (bytes === undefined) return;
	imageSourceBytes.delete(key);
	cachedImageBytes -= bytes;
}

/** Lets go of the least recently used loaded images until the cache fits its budget; `keep` stays. */
function trimImageSources(keep: string): void {
	const budget = imageCacheBudget();
	for (const key of imageSourceCache.keys()) {
		if (cachedImageBytes <= budget) return;
		if (key !== keep && imageSourceBytes.has(key)) forgetImageSource(key);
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
			trimImageSources(cacheKey);
		},
		() => {
			if (imageSourceCache.get(cacheKey) === promise) imageSourceCache.delete(cacheKey);
		},
	);
	return promise;
}

export class ImageNode extends VisualNode<
	ImageNodeParams,
	ResolvedVisualSourceNodeState & { source: CachedImageSource["source"] }
> {}
