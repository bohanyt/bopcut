import { create } from "zustand";

/** Which property's *Moves by itself* panel is open (by clip and property): one at a time, so the list stays short. */
interface RulesPanelState {
	open: string | null;
	/** It was opened just now, so it takes the focus; one that comes back with its clip does not. */
	fresh: boolean;
	toggle: (key: string) => void;
	settle: () => void;
}

export const useRulesPanelStore = create<RulesPanelState>()((set) => ({
	open: null,
	fresh: false,
	toggle: (key) => set(({ open }) => (open === key ? { open: null, fresh: false } : { open: key, fresh: true })),
	settle: () => set({ fresh: false }),
}));
