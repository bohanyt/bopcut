import { create } from "zustand";

/**
 * Posing a model clip's parts in the preview. While `elementId` is set, a click on that clip's model
 * picks the part under the pointer, and a drag turns the picked part about its pivot (in the screen's
 * plane; with Shift, like a trackball). `part` is also the part shown in the Parts section.
 */
export const usePoseStore = create<{
	elementId: string | null;
	part: string | null;
	start: (elementId: string, part?: string | null) => void;
	stop: () => void;
	setPart: (part: string | null) => void;
}>((set) => ({
	elementId: null,
	part: null,
	start: (elementId, part = null) => set({ elementId, part }),
	stop: () => set({ elementId: null }),
	setPart: (part) => set({ part }),
}));
