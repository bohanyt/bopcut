import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { DEFAULT_WORDS_PER_CAPTION } from "@/transcription/caption-defaults";

/** The most words a made caption holds, as the Captions panel offers it: short captions take a bigger font. */
export const WORDS_PER_CAPTION_CHOICES = [1, 2, 3, 4, 5, 6] as const;

const isChoice = (value: unknown): value is number => WORDS_PER_CAPTION_CHOICES.some((choice) => choice === value);

/** The saved count when bopcut still offers it, else the default. */
export function readWordsPerCaption(saved: unknown): number {
	const value = saved && typeof saved === "object" && "wordsPerCaption" in saved ? saved.wordsPerCaption : undefined;
	return isChoice(value) ? value : DEFAULT_WORDS_PER_CAPTION;
}

interface CaptionChoicesState {
	wordsPerCaption: number;
	setWordsPerCaption: (count: number) => void;
}

/** What the person last chose in the Captions panel, for every project. Written only when it changes. */
export const createCaptionChoicesStore = (
	getStorage: () => StateStorage = () => window.localStorage,
) => create<CaptionChoicesState>()(
	persist(
		(set, get) => ({
			wordsPerCaption: DEFAULT_WORDS_PER_CAPTION,
			setWordsPerCaption: (count) => {
				const wordsPerCaption = readWordsPerCaption({ wordsPerCaption: count });
				// The same count writes nothing.
				if (wordsPerCaption !== get().wordsPerCaption) set({ wordsPerCaption });
			},
		}),
		{
			name: "caption-choices",
			version: 1,
			storage: createJSONStorage(getStorage),
			partialize: ({ wordsPerCaption }) => ({ wordsPerCaption }),
			merge: (persisted, current) => ({ ...current, wordsPerCaption: readWordsPerCaption(persisted) }),
		},
	),
);

export const useCaptionChoicesStore = createCaptionChoicesStore();
