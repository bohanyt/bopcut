import { create } from "zustand";

/**
 * Posing a model clip's parts in the preview. While `elementId` is set, a click on that clip's model
 * picks the part under the pointer, and a drag turns the picked part about its pivot (in the screen's
 * plane; with Shift, like a trackball). `part` is also the part shown in the Parts section. With `isChosen`
 * it was picked in that section's list: a drag anywhere on the model turns that one, and a click picks another.
 */
export const usePoseStore = create<{
	elementId: string | null;
	part: string | null;
	isChosen: boolean;
	start: (elementId: string, part?: string | null, isChosen?: boolean) => void;
	stop: () => void;
	setPart: (part: string | null) => void;
}>((set) => ({
	elementId: null,
	part: null,
	isChosen: false,
	start: (elementId, part = null, isChosen = false) => set({ elementId, part, isChosen }),
	stop: () => set({ elementId: null, isChosen: false }),
	setPart: (part) => set({ part }),
}));
