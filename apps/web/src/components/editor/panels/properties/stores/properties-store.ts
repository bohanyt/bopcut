import { create } from "zustand";

interface PropertiesState {
	activeTabPerType: Record<string, string>;
	setActiveTab: (args: { elementType: string; tabId: string }) => void;
	/** The last part asked for from outside the panel (the timeline's effects badge); `at` tells two asks apart. */
	request: { elementType: string; tabId: string; at: number } | null;
	/** Ask the panel to show a part: the tab opens, or the one list scrolls to it, even when it was the stored one. */
	openTab: (args: { elementType: string; tabId: string }) => void;
	/** The track whose sound effects show while no clip is selected; null for none. */
	soundTrackId: string | null;
	showTrackSound: (trackId: string | null) => void;
	isTransformScaleLocked: boolean;
	setTransformScaleLocked: (args: { locked: boolean }) => void;
}

export const usePropertiesStore = create<PropertiesState>()((set) => ({
	activeTabPerType: {},
	setActiveTab: ({ elementType, tabId }) =>
		set((state) => ({
			activeTabPerType: { ...state.activeTabPerType, [elementType]: tabId },
		})),
	request: null,
	openTab: ({ elementType, tabId }) =>
		set((state) => ({
			activeTabPerType: { ...state.activeTabPerType, [elementType]: tabId },
			request: { elementType, tabId, at: (state.request?.at ?? 0) + 1 },
		})),
	soundTrackId: null,
	showTrackSound: (soundTrackId) => set({ soundTrackId }),
	isTransformScaleLocked: false,
	setTransformScaleLocked: ({ locked }) =>
		set({ isTransformScaleLocked: locked }),
}));
