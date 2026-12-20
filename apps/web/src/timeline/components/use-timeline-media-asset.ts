import { useCallback, useSyncExternalStore } from "react";
import { useEditor } from "@/editor/use-editor";
import type { MediaAsset } from "@/media/types";

const mediaIndexes = new WeakMap<
	readonly MediaAsset[],
	Map<string, MediaAsset>
>();

/** A file in Media by its id, read anew only when Media changed. */
export function useTimelineMediaAsset(id: string | null) {
	const { media } = useEditor();
	const subscribe = useCallback(
		(listener: () => void) => media.subscribe(listener),
		[media],
	);
	const getSnapshot = useCallback(() => {
		if (id === null) return undefined;
		const assets = media.getAssets();
		let index = mediaIndexes.get(assets);
		if (!index) {
			index = new Map(assets.map((asset) => [asset.id, asset]));
			mediaIndexes.set(assets, index);
		}
		return index.get(id);
	}, [id, media]);
	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
