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

/** The saved caption style: a text preset's name, or null for the default text preset (#1723). */
export function readCaptionStyle(saved: unknown): string | null {
	const value = saved && typeof saved === "object" && "captionStyle" in saved ? saved.captionStyle : undefined;
	// Preset names are kept trimmed.
	return typeof value === "string" && value.trim() ? value.trim() : null;
}

interface CaptionChoicesState {
	wordsPerCaption: number;
	setWordsPerCaption: (count: number) => void;
	/** The text preset the made or imported captions take, by name; null for the default one (#1723). */
	captionStyle: string | null;
	setCaptionStyle: (name: string | null) => void;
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
			captionStyle: null,
			setCaptionStyle: (name) => {
				const captionStyle = readCaptionStyle({ captionStyle: name });
				if (captionStyle !== get().captionStyle) set({ captionStyle });
			},
		}),
		{
			name: "caption-choices",
			version: 1,
			storage: createJSONStorage(getStorage),
			partialize: ({ wordsPerCaption, captionStyle }) => ({ wordsPerCaption, captionStyle }),
			merge: (persisted, current) => ({
				...current,
				wordsPerCaption: readWordsPerCaption(persisted),
				captionStyle: readCaptionStyle(persisted),
			}),
		},
	),
);

export const useCaptionChoicesStore = createCaptionChoicesStore();

/** The sounds the person ticked or left out for captions, by project and media ID (a copy of a project has the same media), until the page is reloaded. */
export const useCaptionSoundsStore = create<{ choices: Record<string, Record<string, boolean> | undefined>; hear: (projectId: string, id: string, heard: boolean) => void }>()((set) => ({
	choices: {},
	hear: (projectId, id, heard) => set(({ choices }) => ({ choices: { ...choices, [projectId]: { ...choices[projectId], [id]: heard } } })),
}));
