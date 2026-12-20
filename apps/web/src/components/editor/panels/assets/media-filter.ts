import { isModelFile } from "@/media/media-utils";
import type { MediaAsset, MediaType } from "@/media/types";

/** A 3D model is kept as an image, and is a type of its own here. */
export type MediaTypeFilter = MediaType | "model" | "all";

/**
 * The Media bin's search and type filter, for the project it was set in, with the files the bin held when
 * it was set (a file added later is new to the person, see hidesAdded).
 */
export type MediaFilter = { projectId: string | null; query: string; type: MediaTypeFilter; knownIds: readonly string[] };

export const NO_MEDIA_FILTER: MediaFilter = { projectId: null, query: "", type: "all", knownIds: [] };

/** The filter as it applies in `projectId`: one set in another project shows everything. */
export function mediaFilterIn({ filter, projectId }: { filter: MediaFilter; projectId: string }): MediaFilter {
	return filter.projectId === projectId ? filter : NO_MEDIA_FILTER;
}

export function isFiltering(filter: MediaFilter): boolean {
	return filter.query.trim() !== "" || filter.type !== "all";
}

/**
 * What the Media panel shows: the drop area (an empty bin, or files dragged over it), a note that the
 * filter hides every file, or the list; with the search row above a bin of more than one file (or one
 * that is filtered, so the filter can be undone).
 */
export function mediaBinView({ isDragOver, binCount, shownCount, filtering }: {
	isDragOver: boolean;
	binCount: number;
	shownCount: number;
	filtering: boolean;
}): { filterBar: boolean; content: "empty" | "noMatch" | "list" } {
	const content = isDragOver || binCount === 0 ? "empty" : shownCount === 0 ? "noMatch" : "list";
	return { filterBar: !isDragOver && (binCount > 1 || filtering), content };
}

/** A file to reveal that is in the bin but hidden by the filter. */
export function hidesRevealed({ revealId, shownIds, binItems, filtering }: {
	revealId: string | null;
	shownIds: readonly string[];
	binItems: readonly MediaAsset[];
	filtering: boolean;
}): boolean {
	return !!revealId && filtering && !shownIds.includes(revealId) && binItems.some((item) => item.id === revealId);
}

/**
 * A file added to the bin since the filter was set (from Sounds, a paste, a drop on the timeline) that the
 * filter hides: it would seem lost, so the filter goes.
 */
export function hidesAdded({ filter, binItems, shownIds }: {
	filter: MediaFilter;
	binItems: readonly MediaAsset[];
	shownIds: readonly string[];
}): boolean {
	if (!isFiltering(filter)) return false;
	const known = new Set(filter.knownIds);
	const shown = new Set(shownIds);
	return binItems.some((item) => !known.has(item.id) && !shown.has(item.id));
}

const isModel = (item: MediaAsset) => item.type === "image" && isModelFile(item.file);

/** Whether the 3D type is offered: the bin has a model, or it is the one chosen. */
export const offersModels = ({ items, filter }: { items: readonly MediaAsset[]; filter: MediaFilter }): boolean =>
	filter.type === "model" || items.some(isModel);

/** The bin's items of the chosen type whose name holds the search, in any case. */
export function filterMediaItems<T extends MediaAsset>({ items, filter }: { items: T[]; filter: MediaFilter }): T[] {
	if (!isFiltering(filter)) return items;
	const needle = filter.query.trim().toLocaleLowerCase();
	return items.filter((item) =>
		(filter.type === "all" || filter.type === (isModel(item) ? "model" : item.type)) &&
		(needle === "" || item.name.toLocaleLowerCase().includes(needle)));
}
