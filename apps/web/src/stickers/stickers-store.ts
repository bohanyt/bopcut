import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
	browseAll,
	browseCategory,
	searchAll,
	searchStickers as searchStickersFromProviders,
	withRecentStickers,
} from "@/stickers";
import type { StickerBrowseResult, StickerSearchResult } from "@/stickers";
import { STICKER_CATEGORIES } from "@/stickers/categories";
import type { StickerCategory } from "@/stickers/types";
import { registerDefaultStickerProviders } from "@/stickers/providers";
import { stickersRegistry } from "@/stickers/registry";
import { parseStickerId } from "@/stickers/sticker-id";

const MAX_RECENT_STICKERS = 50;
let browseRequestVersion = 0;
// A slower earlier search must not replace the results of the latest one.
let searchRequestVersion = 0;

/** How long typing pauses before a search runs: one provider round-trip per word, not per letter. */
export const STICKER_SEARCH_DELAY_MS = 300;

function isValidStickerId(value: unknown): value is string {
	if (typeof value !== "string") {
		return false;
	}

	try {
		const parsed = parseStickerId({ stickerId: value });
		return stickersRegistry.has(parsed.providerId);
	} catch {
		return false;
	}
}

function sanitizeRecentStickers({
	recentStickers,
}: {
	recentStickers: unknown;
}): string[] {
	registerDefaultStickerProviders({});

	if (!Array.isArray(recentStickers)) {
		return [];
	}

	const sanitized: string[] = [];
	for (const stickerId of recentStickers) {
		if (!isValidStickerId(stickerId)) {
			continue;
		}
		if (sanitized.includes(stickerId)) {
			continue;
		}
		sanitized.push(stickerId);
		if (sanitized.length >= MAX_RECENT_STICKERS) {
			break;
		}
	}

	return sanitized;
}

type ViewMode = "search" | "browse";

interface StickersStore {
	searchQuery: string;
	selectedCategory: StickerCategory;
	viewMode: ViewMode;
	searchResults: StickerSearchResult | null;
	browseContent: StickerBrowseResult | null;
	recentStickers: string[];
	isSearching: boolean;
	/** The latest search failed: its results are unknown, not empty. */
	searchFailed: boolean;
	isBrowsing: boolean;
	/** The latest browse failed: what the category holds is unknown, not nothing. */
	browseFailed: boolean;

	setSearchQuery: ({ query }: { query: string }) => void;
	setSelectedCategory: ({ category }: { category: StickerCategory }) => void;
	searchStickers: ({ query }: { query: string }) => Promise<void>;
	browseStickers: () => Promise<void>;
	addToRecentStickers: ({ stickerId }: { stickerId: string }) => void;
	clearRecentStickers: () => void;
}

export const useStickersStore = create<StickersStore>()(
	persist(
		(set, get) => {
		// A sticker added or the Recent row cleared changes only that row: the providers' rows are not fetched again.
		const refreshRecentRow = () => {
			const { viewMode, selectedCategory, browseContent, recentStickers } = get();
			if (viewMode !== "browse" || selectedCategory !== "all") return;
			if (browseContent) set({ browseContent: withRecentStickers({ browse: browseContent, recentStickers }) });
			else void get().browseStickers();
		};
		return {
			searchQuery: "",
			selectedCategory: "all",
			viewMode: "browse",

			searchResults: null,
			browseContent: null,
			recentStickers: [],

			isSearching: false,
			searchFailed: false,
			isBrowsing: false,
			browseFailed: false,

			setSearchQuery: ({ query }) => set({ searchQuery: query }),

		setSelectedCategory: ({ category }) => {
			set({
				selectedCategory: category in STICKER_CATEGORIES ? category : "all",
				browseContent: null,
			});

			const query = get().searchQuery.trim();
			if (query) {
				void get().searchStickers({ query });
				return;
			}

			void get().browseStickers();
		},

			searchStickers: async ({ query }: { query: string }) => {
				const trimmedQuery = query.trim();
				const version = ++searchRequestVersion;
				if (!trimmedQuery) {
					set({ searchResults: null, searchFailed: false, isSearching: false, viewMode: "browse" });
					await get().browseStickers();
					return;
				}

				const category = get().selectedCategory;
				const selectedCategory =
					category in STICKER_CATEGORIES ? category : "all";

				set({ isSearching: true, searchFailed: false, viewMode: "search" });
				try {
					if (selectedCategory === "all") {
						const browseContent = await searchAll({ query: trimmedQuery });
						if (version !== searchRequestVersion) return;
						set({ browseContent, searchResults: null });
					} else {
						const results = await searchStickersFromProviders({
							query: trimmedQuery,
							category: selectedCategory,
							limit: 100,
						});
						if (version !== searchRequestVersion) return;
						set({ searchResults: results });
					}
				} catch (error) {
					if (version !== searchRequestVersion) return;
					console.error("Search failed:", error);
					// The All tab keeps its sections in browseContent: they are not this search's results.
					set({ searchResults: null, searchFailed: true });
				} finally {
					if (version === searchRequestVersion) set({ isSearching: false });
				}
			},

		browseStickers: async () => {
			const version = ++browseRequestVersion;
			const category = get().selectedCategory;
			const selectedCategory =
				category in STICKER_CATEGORIES ? category : "all";

			set({ isBrowsing: true, browseFailed: false, viewMode: "browse" });
			try {
				const browseContent =
					selectedCategory === "all"
						? await browseAll({
								recentStickers: get().recentStickers,
							})
						: await browseCategory({
								category: selectedCategory,
							});

				if (version !== browseRequestVersion) return;
				set({ browseContent });
			} catch (error) {
				if (version !== browseRequestVersion) return;
				console.error("Browse failed:", error);
				set({ browseContent: null, browseFailed: true });
			} finally {
				if (version === browseRequestVersion) {
					set({ isBrowsing: false });
				}
			}
		},

		addToRecentStickers: ({ stickerId }: { stickerId: string }) => {
			const sanitizedStickerIds = sanitizeRecentStickers({
				recentStickers: [stickerId],
			});
			if (sanitizedStickerIds.length === 0) {
				return;
			}

			set((state) => {
				const recent = [
					sanitizedStickerIds[0],
					...state.recentStickers.filter((s) => s !== sanitizedStickerIds[0]),
				];
				return {
					recentStickers: recent.slice(0, MAX_RECENT_STICKERS),
				};
			});

			refreshRecentRow();
		},

			clearRecentStickers: () => {
				set({ recentStickers: [] });
				refreshRecentRow();
			},
		};
		},
		{
			name: "stickers-settings",
			version: 1,
			migrate: (persistedState) => {
				if (
					typeof persistedState === "object" &&
					persistedState !== null &&
					"selectedCategory" in persistedState
				) {
					const typedState = persistedState as {
						selectedCategory?: string;
						recentStickers?: string[];
					};
					const category = typedState.selectedCategory ?? "all";
					return {
						...typedState,
						selectedCategory:
							category in STICKER_CATEGORIES
								? (category as StickerCategory)
								: "all",
						recentStickers: sanitizeRecentStickers({
							recentStickers: typedState.recentStickers ?? [],
						}),
					};
				}
				return persistedState;
			},
			partialize: (state) => ({
				selectedCategory: state.selectedCategory,
				recentStickers: state.recentStickers,
			}),
		},
	),
);
