import { beforeEach, expect, spyOn, test } from "bun:test";
import { parseSoundSearchParams } from "@/sounds/search-params";
import { storageService } from "@/services/storage/service";
import { useSoundsStore } from "@/sounds/sounds-store";
import type { SoundEffect } from "@/sounds/types";
import { appendSoundsPage, soundsPageUrl } from "@/sounds/use-sound-search";

const sound = (id: number) => ({ id, name: `Sound ${id}` }) as SoundEffect;

beforeEach(() => {
	useSoundsStore.setState({ topSoundEffects: [sound(1)], searchResults: [sound(10)], searchQuery: "boom", lastSearchQuery: "boom", showCommercialOnly: true, currentPage: 1, hasNextPage: true, topPage: 1, topHasNextPage: true });
});

test("loading the next page appends to the top sounds or the search results", () => {
	appendSoundsPage({ data: { results: [sound(1), sound(2)], next: "page=3" }, query: "", commercialOnly: true, page: 2 });
	// Each list has its own pages, and lists a sound that moved to the next page once.
	expect(useSoundsStore.getState()).toMatchObject({ topPage: 2, topHasNextPage: true, currentPage: 1 });
	expect(useSoundsStore.getState().topSoundEffects.map(({ id }) => id)).toEqual([1, 2]);
	appendSoundsPage({ data: { results: [sound(11)], next: null }, query: "boom", commercialOnly: true, page: 2 });
	expect(useSoundsStore.getState().searchResults.map(({ id }) => id)).toEqual([10, 11]);
	expect(useSoundsStore.getState()).toMatchObject({ currentPage: 2, hasNextPage: false, topPage: 2, topHasNextPage: true });
});

test("a page that arrives after another search or the other filter is not added", () => {
	appendSoundsPage({ data: { results: [sound(11)], next: null }, query: "rain", commercialOnly: true, page: 2 });
	appendSoundsPage({ data: { results: [sound(11)], next: null }, query: "boom", commercialOnly: false, page: 2 });
	appendSoundsPage({ data: { results: [sound(2)], next: null }, query: "", commercialOnly: false, page: 2 });
	expect(useSoundsStore.getState()).toMatchObject({ searchResults: [{ id: 10 }], topSoundEffects: [{ id: 1 }], currentPage: 1, hasNextPage: true, topPage: 1, topHasNextPage: true });
});

test("every page of a list asks for the same page size and order", () => {
	const asked = (query: string, page: number) => parseSoundSearchParams(new URL(soundsPageUrl({ query, commercialOnly: false, page }), "http://localhost").searchParams).data;
	expect(asked("", 1)).toMatchObject({ page: 1, page_size: 50, sort: "downloads", commercial_only: false });
	expect(asked("", 2)).toMatchObject({ page: 2, page_size: 50, sort: "downloads" });
	expect(asked("boom & bang", 3)).toMatchObject({ q: "boom & bang", page: 3, page_size: 20 });
});

test("the commercial-only setting is read from the request, and false means false", () => {
	const parse = (query: string) => parseSoundSearchParams(new URLSearchParams(query));
	expect(parse("commercial_only=false").data?.commercial_only).toBe(false);
	expect(parse("commercial_only=true").data?.commercial_only).toBe(true);
	expect(parse("").data?.commercial_only).toBe(true);
	expect(parse("commercial_only=maybe").success).toBe(false);
});

test("switching the commercial-only filter loads the top sounds and the current search again", () => {
	useSoundsStore.setState({ showCommercialOnly: true, hasLoaded: true, lastSearchQuery: "boom" });
	useSoundsStore.getState().toggleCommercialFilter();
	expect(useSoundsStore.getState()).toMatchObject({ showCommercialOnly: false, hasLoaded: false, lastSearchQuery: "" });
});

test("a sound that could not be saved or removed leaves the saved ones on show", async () => {
	useSoundsStore.setState({ savedSounds: [], isSavedSoundsLoaded: true, savedSoundsError: null });
	const away = async () => { throw new Error("The server is away"); };
	const spies = [spyOn(storageService, "saveSoundEffect").mockImplementation(away), spyOn(storageService, "removeSavedSound").mockImplementation(away), spyOn(storageService, "clearSavedSounds").mockImplementation(away), spyOn(console, "error").mockImplementation(() => {})];
	try {
		await useSoundsStore.getState().saveSoundEffect({ soundEffect: sound(1) });
		await useSoundsStore.getState().removeSavedSound({ soundId: 1 });
		await useSoundsStore.getState().clearSavedSounds();
		expect(useSoundsStore.getState().savedSoundsError).toBeNull();
	} finally {
		for (const spy of spies) spy.mockRestore();
	}
});
