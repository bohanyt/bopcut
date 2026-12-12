import { resolveStickerId } from "@/stickers";
import {
	VisualNode,
	type ResolvedVisualSourceNodeState,
	type VisualNodeParams,
} from "./visual-node";

export interface StickerNodeParams extends VisualNodeParams {
	stickerId: string;
	intrinsicWidth?: number;
	intrinsicHeight?: number;
}

interface CachedStickerSource {
	source: HTMLImageElement;
	width: number;
	height: number;
}

/**
 * The stickers decoded last, most recently asked for last. Each one keeps its decoded picture (about
 * 160 KB at 200 × 200), so a long session that tries hundreds of stickers would keep them all: past this
 * many, those asked for longest ago are dropped, but never one in use (see IN_USE_MS).
 */
export const STICKER_CACHE_LIMIT = 64;
/**
 * A sticker asked for this recently is in use (its clip is at the time a frame draws, in the preview or
 * an export) and is never dropped, so a frame with more stickers than the limit does not load them all
 * again every frame. Images keep theirs the same way (image-node.ts).
 */
const IN_USE_MS = 2000;
const stickerSourceCache = new Map<string, Promise<CachedStickerSource>>();
/** When each sticker was last asked for (performance.now()). */
const stickerUsed = new Map<string, number>();

/** How many stickers are kept decoded (for tests). */
export const cachedStickerCount = () => stickerSourceCache.size;

export function loadStickerSource({
	stickerId,
}: {
	stickerId: string;
}): Promise<CachedStickerSource> {
	const now = performance.now();
	const cached = stickerSourceCache.get(stickerId);
	if (cached) {
		// Asked for again: it moves to the end, the last to be dropped.
		stickerUsed.set(stickerId, now);
		stickerSourceCache.delete(stickerId);
		stickerSourceCache.set(stickerId, cached);
		return cached;
	}

	const promise = (async (): Promise<CachedStickerSource> => {
		const url = resolveStickerId({
			stickerId,
			options: { width: 200, height: 200 },
		});

		const image = new Image();

		await new Promise<void>((resolve, reject) => {
			image.onload = () => resolve();
			image.onerror = () =>
				reject(new Error(`Failed to load sticker: ${stickerId}`));
			image.src = url;
		});

		return {
			source: image,
			width: image.naturalWidth,
			height: image.naturalHeight,
		};
	})();

	stickerSourceCache.set(stickerId, promise);
	stickerUsed.set(stickerId, now);
	// Oldest first: once one is in use, every one after it was asked for later and is in use too.
	for (const oldest of stickerSourceCache.keys()) {
		if (stickerSourceCache.size <= STICKER_CACHE_LIMIT || now - (stickerUsed.get(oldest) ?? 0) < IN_USE_MS) break;
		stickerSourceCache.delete(oldest);
		stickerUsed.delete(oldest);
	}
	// A failed load (offline for a moment) is tried again on a later frame instead of staying failed.
	void promise.catch(() => {
		if (stickerSourceCache.get(stickerId) !== promise) return;
		stickerSourceCache.delete(stickerId);
		stickerUsed.delete(stickerId);
	});
	return promise;
}

export class StickerNode extends VisualNode<
	StickerNodeParams,
	ResolvedVisualSourceNodeState
> {}
