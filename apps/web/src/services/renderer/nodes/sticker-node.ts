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
 * The stickers decoded last, most recently drawn last. Each one keeps its decoded picture (about 160 KB at
 * 200 × 200), so a long session that tries hundreds of stickers would keep them all: past this many, the
 * one drawn longest ago is dropped (stickers on screen are drawn every frame, so they stay).
 */
export const STICKER_CACHE_LIMIT = 64;
const stickerSourceCache = new Map<string, Promise<CachedStickerSource>>();

/** How many stickers are kept decoded (for tests). */
export const cachedStickerCount = () => stickerSourceCache.size;

export function loadStickerSource({
	stickerId,
}: {
	stickerId: string;
}): Promise<CachedStickerSource> {
	const cached = stickerSourceCache.get(stickerId);
	if (cached) {
		// Drawn again: it moves to the end, the last to be dropped.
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
	for (const oldest of stickerSourceCache.keys()) {
		if (stickerSourceCache.size <= STICKER_CACHE_LIMIT) break;
		stickerSourceCache.delete(oldest);
	}
	// A failed load (offline for a moment) is tried again on a later frame instead of staying failed.
	void promise.catch(() => {
		if (stickerSourceCache.get(stickerId) === promise) stickerSourceCache.delete(stickerId);
	});
	return promise;
}

export class StickerNode extends VisualNode<
	StickerNodeParams,
	ResolvedVisualSourceNodeState
> {}
