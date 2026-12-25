import { localizeErrorDetail } from "@/i18n/error-details";
import { getBrowserTranslator } from "@/i18n/browser";
import { create } from "zustand";
import type { SoundEffect, SavedSound } from "@/sounds/types";
import { storageService } from "@/services/storage/service";
import { toast } from "sonner";
import { EditorCore } from "@/core";
import { buildLibraryAudioElement } from "@/timeline/element-utils";
import { mediaTimeFromSeconds } from "@/wasm";
import { decodeAudioBuffer } from "@/media/audio";

type SoundsPage = { results: SoundEffect[]; page: number; hasNext: boolean };

/** Pages can overlap when the ranking changed between them: a sound is listed once. */
const withPage = (listed: SoundEffect[], page: SoundEffect[]) => {
	const ids = new Set(listed.map(({ id }) => id));
	return [...listed, ...page.filter(({ id }) => !ids.has(id))];
};

interface SoundsStore {
	topSoundEffects: SoundEffect[];
	isLoading: boolean;
	error: string | null;
	hasLoaded: boolean;
	showCommercialOnly: boolean;
	toggleCommercialFilter: () => void;
	searchQuery: string;
	searchResults: SoundEffect[];
	isSearching: boolean;
	searchError: string | null;
	lastSearchQuery: string;
	scrollPosition: number;
	/** The last page fetched of the search, and of the top sounds: each list has its own. */
	currentPage: number;
	hasNextPage: boolean;
	topPage: number;
	topHasNextPage: boolean;
	isLoadingMore: boolean;
	savedSounds: SavedSound[];
	isSavedSoundsLoaded: boolean;
	isLoadingSavedSounds: boolean;
	savedSoundsError: string | null;

	addSoundToTimeline: ({ sound }: { sound: SoundEffect }) => Promise<boolean>;
	/** The first page of the top sounds. */
	setTopSoundEffects: ({ sounds, hasNext }: { sounds: SoundEffect[]; hasNext: boolean }) => void;
	setLoading: ({ loading }: { loading: boolean }) => void;
	setError: ({ error }: { error: string | null }) => void;
	setHasLoaded: ({ loaded }: { loaded: boolean }) => void;
	setSearchQuery: ({ query }: { query: string }) => void;
	/** The first page of a search; none and no more pages without `hasNext`. */
	setSearchResults: ({ results, hasNext }: { results: SoundEffect[]; hasNext?: boolean }) => void;
	setSearching: ({ searching }: { searching: boolean }) => void;
	setSearchError: ({ error }: { error: string | null }) => void;
	setLastSearchQuery: ({ query }: { query: string }) => void;
	setScrollPosition: ({ position }: { position: number }) => void;
	setLoadingMore: ({ loading }: { loading: boolean }) => void;
	appendSearchResults: (page: SoundsPage) => void;
	appendTopSounds: (page: SoundsPage) => void;
	loadSavedSounds: () => Promise<void>;
	saveSoundEffect: ({
		soundEffect,
	}: {
		soundEffect: SoundEffect;
	}) => Promise<void>;
	removeSavedSound: ({ soundId }: { soundId: number }) => Promise<void>;
	isSoundSaved: ({ soundId }: { soundId: number }) => boolean;
	toggleSavedSound: ({
		soundEffect,
	}: {
		soundEffect: SoundEffect;
	}) => Promise<void>;
	clearSavedSounds: () => Promise<void>;
}

export const useSoundsStore = create<SoundsStore>((set, get) => ({
	topSoundEffects: [],
	isLoading: false,
	error: null,
	hasLoaded: false,
	showCommercialOnly: true,

	toggleCommercialFilter: () => {
		// Results were fetched for the other setting: load the top sounds and the current search again.
		set((state) => ({ showCommercialOnly: !state.showCommercialOnly, hasLoaded: false, lastSearchQuery: "" }));
	},

	searchQuery: "",
	searchResults: [],
	isSearching: false,
	searchError: null,
	lastSearchQuery: "",
	scrollPosition: 0,
	currentPage: 1,
	hasNextPage: false,
	topPage: 1,
	topHasNextPage: false,
	isLoadingMore: false,
	savedSounds: [],
	isSavedSoundsLoaded: false,
	isLoadingSavedSounds: false,
	savedSoundsError: null,

	setTopSoundEffects: ({ sounds, hasNext }) => set({ topSoundEffects: sounds, topPage: 1, topHasNextPage: hasNext }),
	setLoading: ({ loading }) => set({ isLoading: loading }),
	setError: ({ error }) => set({ error }),
	setHasLoaded: ({ loaded }) => set({ hasLoaded: loaded }),
	setSearchQuery: ({ query }) => set({ searchQuery: query }),
	setSearchResults: ({ results, hasNext = false }) =>
		set({ searchResults: results, currentPage: 1, hasNextPage: hasNext }),
	setSearching: ({ searching }) => set({ isSearching: searching }),
	setSearchError: ({ error }) => set({ searchError: error }),
	setLastSearchQuery: ({ query }) => set({ lastSearchQuery: query }),
	setScrollPosition: ({ position }) => set({ scrollPosition: position }),
	setLoadingMore: ({ loading }) => set({ isLoadingMore: loading }),

	appendSearchResults: ({ results, page, hasNext }) =>
		set((state) => ({
			searchResults: withPage(state.searchResults, results), currentPage: page, hasNextPage: hasNext,
		})),

	appendTopSounds: ({ results, page, hasNext }) =>
		set((state) => ({
			topSoundEffects: withPage(state.topSoundEffects, results), topPage: page, topHasNextPage: hasNext,
		})),

	loadSavedSounds: async () => {
		if (get().isSavedSoundsLoaded) return;

		try {
			set({ isLoadingSavedSounds: true, savedSoundsError: null });
			const savedSoundsData = await storageService.loadSavedSounds();
			set({
				savedSounds: savedSoundsData.sounds,
				isSavedSoundsLoaded: true,
				isLoadingSavedSounds: false,
			});
		} catch (error) {
			const errorMessage =
				error instanceof Error ? error.message : "Failed to load saved sounds";
			set({
				savedSoundsError: errorMessage,
				isLoadingSavedSounds: false,
			});
			console.error("Failed to load saved sounds:", error);
		}
	},

	saveSoundEffect: async ({ soundEffect }) => {
		try {
			await storageService.saveSoundEffect({ soundEffect });

			const savedSoundsData = await storageService.loadSavedSounds();
			set({ savedSounds: savedSoundsData.sounds });
		} catch (error) {
			toast.error(getBrowserTranslator()("sounds.saveFailed"));
			console.error("Failed to save sound:", error);
		}
	},

	removeSavedSound: async ({ soundId }) => {
		try {
			await storageService.removeSavedSound({ soundId });

			set((state) => ({
				savedSounds: state.savedSounds.filter((sound) => sound.id !== soundId),
			}));
		} catch (error) {
			toast.error(getBrowserTranslator()("sounds.removeFailed"));
			console.error("Failed to remove sound:", error);
		}
	},

	isSoundSaved: ({ soundId }) => {
		const { savedSounds } = get();
		return savedSounds.some((sound) => sound.id === soundId);
	},

	toggleSavedSound: async ({ soundEffect }) => {
		const { isSoundSaved, saveSoundEffect, removeSavedSound } = get();

		if (isSoundSaved({ soundId: soundEffect.id })) {
			await removeSavedSound({ soundId: soundEffect.id });
		} else {
			await saveSoundEffect({ soundEffect });
		}
	},

	clearSavedSounds: async () => {
		try {
			await storageService.clearSavedSounds();
			set({
				savedSounds: [],
				savedSoundsError: null,
			});
		} catch (error) {
			toast.error(getBrowserTranslator()("sounds.clearFailed"));
			console.error("Failed to clear saved sounds:", error);
		}
	},

	addSoundToTimeline: async ({ sound }) => {
		const audioUrl = sound.previewUrl;
		if (!audioUrl) {
			toast.error(getBrowserTranslator()("sounds.fileUnavailable"));
			return false;
		}

		const editor = EditorCore.getInstance();
		// The download can outlast a switch to another project or scene: the sound must not land there.
		const session = editor.media.startImport();
		if (!session) return false;
		const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
		try {
			const currentTime = editor.playback.getCurrentTime();

			const response = await fetch(audioUrl, { signal: session.signal });
			if (!response.ok)
				throw new Error(`Failed to download audio: ${response.statusText}`);

			const arrayBuffer = await response.arrayBuffer();
			const buffer = await decodeAudioBuffer({ arrayBuffer });
			if (session.signal.aborted || editor.scenes.getActiveSceneOrNull()?.id !== sceneId) return false;

			const element = buildLibraryAudioElement({
				sourceUrl: audioUrl,
				name: sound.name,
				duration: mediaTimeFromSeconds({ seconds: sound.duration }),
				startTime: currentTime,
				buffer,
			});

			editor.timeline.insertElement({
				placement: { mode: "auto", trackType: "audio" },
				element,
			});
			return true;
		} catch (error) {
			if (session.signal.aborted) return false;
			console.error("Failed to add sound to timeline:", error);
			toast.error(
				error instanceof Error
					? localizeErrorDetail(error.message, getBrowserTranslator())
					: getBrowserTranslator()("sounds.addFailed"),
				{ id: `sound-${sound.id}` },
			);
			return false;
		}
	},
}));
