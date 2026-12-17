import { create } from "zustand";

/** Which property's *Moves by itself* panel is open (by clip and property): one at a time, so the list stays short. */
interface RulesPanelState {
	open: string | null;
	/** It was opened just now, so it takes the focus; one that comes back with its clip does not. */
	fresh: boolean;
	/** Asked for from outside the panel (a keyframe's menu), until the property's button is there to open it; `at` in ms. */
	wanted: { elementId: string; path: string; at: number } | null;
	toggle: (key: string) => void;
	/** Opens it, or takes the focus to it where it is open already. */
	show: (key: string) => void;
	ask: (property: { elementId: string; path: string }) => void;
	settle: () => void;
}

export const useRulesPanelStore = create<RulesPanelState>()((set) => ({
	open: null,
	fresh: false,
	wanted: null,
	toggle: (key) => set(({ open }) => (open === key ? { open: null, fresh: false } : { open: key, fresh: true })),
	show: (key) => set({ open: key, fresh: true, wanted: null }),
	ask: (property) => set({ wanted: { ...property, at: Date.now() } }),
	settle: () => set({ fresh: false }),
}));
