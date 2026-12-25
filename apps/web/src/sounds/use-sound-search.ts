import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useSoundsStore } from "@/sounds/sounds-store";
import type { SoundEffect } from "@/sounds/types";

/** The error the Sounds tab keeps when this server has no sound search set up. */
export const SOUNDS_NOT_SET_UP = "Sound search is not set up on this server";

/** The error to keep for a failed search response. The route names the settings it lacks in `missing`. */
export async function soundSearchFailure({ response, failed }: { response: Response; failed: string }): Promise<string> {
	const body: unknown = response.status === 503 ? await response.json().catch(() => null) : null;
	return body !== null && typeof body === "object" && "missing" in body ? SOUNDS_NOT_SET_UP : `${failed}: ${response.status}`;
}

type Listing = { query: string; commercialOnly: boolean };

/** The request for a page of a search, or of the top sounds without a query. Every page of a list asks for the same page size and order. */
export function soundsPageUrl({ query, commercialOnly, page }: Listing & { page: number }): string {
	const params = new URLSearchParams({ type: "effects", page: String(page), commercial_only: String(commercialOnly) });
	if (query.trim()) params.set("q", query);
	else {
		params.set("page_size", "50");
		params.set("sort", "downloads");
	}
	return `/api/sounds/search?${params.toString()}`;
}

/** Adds one more fetched page to the search results (with a query) or to the top sounds, unless that list is not the one asked for any more. */
export function appendSoundsPage({ data, query, commercialOnly, page }: Listing & {
	data: { results: SoundEffect[]; next?: string | null };
	page: number;
}): void {
	const store = useSoundsStore.getState();
	if (store.showCommercialOnly !== commercialOnly) return;
	const added = { results: data.results, page, hasNext: !!data.next };
	if (!query.trim()) store.appendTopSounds(added);
	else if (store.lastSearchQuery === query) store.appendSearchResults(added);
}

export function useSoundSearch({ query, commercialOnly }: Listing) {
	const searching = !!query.trim();
	// Only what is shown: the store also keeps unrelated state (the saved sounds, the scroll position).
	const { searchResults, isSearching, searchError, page, hasNextPage, isLoadingMore } =
		useSoundsStore(useShallow((state) => ({
			searchResults: state.searchResults,
			isSearching: state.isSearching,
			searchError: state.searchError,
			page: searching ? state.currentPage : state.topPage,
			hasNextPage: searching ? state.hasNextPage : state.topHasNextPage,
			isLoadingMore: state.isLoadingMore,
		})));
	const [attempt, setAttempt] = useState(0);

	const loadMore = async () => {
		if (isLoadingMore || !hasNextPage) return;
		const { setLoadingMore, setSearchError } = useSoundsStore.getState();
		// Another search or the other filter since then: a failure of this page is not theirs.
		const isShown = () => {
			const now = useSoundsStore.getState();
			return now.showCommercialOnly === commercialOnly && now.searchQuery === query;
		};
		try {
			setLoadingMore({ loading: true });
			setSearchError({ error: null });
			const response = await fetch(soundsPageUrl({ query, commercialOnly, page: page + 1 }));
			if (response.ok) {
				appendSoundsPage({ data: await response.json(), query, commercialOnly, page: page + 1 });
			} else {
				const error = await soundSearchFailure({ response, failed: "Load more failed" });
				if (isShown()) setSearchError({ error });
			}
		} catch (err) {
			if (isShown()) setSearchError({ error: err instanceof Error ? err.message : "Load more failed" });
		} finally {
			setLoadingMore({ loading: false });
		}
	};

	useEffect(() => {
		const { lastSearchQuery, setSearchResults, setSearching, setSearchError, setLastSearchQuery } = useSoundsStore.getState();
		if (!query.trim()) {
			setSearchResults({ results: [] });
			setSearchError({ error: null });
			setLastSearchQuery({ query: "" });
			return;
		}

		// Already searched (returning to the tab); a failed or stopped search leaves none.
		if (query === lastSearchQuery) {
			return;
		}

		let ignore = false;

		const timeoutId = setTimeout(async () => {
			const failed = (error: string) => {
				if (ignore) return;
				// The results of the previous query are not results for this one.
				setSearchResults({ results: [] });
				setSearchError({ error });
			};
			try {
				setSearching({ searching: true });
				setSearchError({ error: null });
				// From here on the list is not that of the query before: going back to it searches again.
				setLastSearchQuery({ query: "" });

				const response = await fetch(soundsPageUrl({ query, commercialOnly, page: 1 }));
				if (!response.ok) {
					failed(await soundSearchFailure({ response, failed: "Search failed" }));
					return;
				}
				const data = await response.json();
				if (ignore) return;
				setSearchResults({ results: data.results, hasNext: !!data.next });
				setLastSearchQuery({ query });
			} catch (err) {
				failed(err instanceof Error ? err.message : "Search failed");
			} finally {
				if (!ignore) setSearching({ searching: false });
			}
		}, 300);

		return () => {
			clearTimeout(timeoutId);
			ignore = true;
			setSearching({ searching: false });
		};
	}, [query, commercialOnly, attempt]);

	return {
		results: searchResults,
		isLoading: isSearching,
		error: searchError,
		/** Runs the failed search again. */
		retry: () => setAttempt((count) => count + 1),
		loadMore,
		hasNextPage,
		isLoadingMore,
	};
}
