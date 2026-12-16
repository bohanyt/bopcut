// The angles beside the preview (#1816): whether they are there, and what a choice does. Nothing is saved.
import { create } from "zustand";

interface AnglesState {
	open: boolean;
	/** A choice changes the whole piece under the playhead instead of cutting it. */
	whole: boolean;
	/** The angle chosen last, for a screen reader. */
	said: string;
}

const CLOSED: AnglesState = { open: false, whole: false, said: "" };

export const useAngles = create<AnglesState>()(() => CLOSED);

/** They always open with a choice that cuts. */
export const openAngles = (): void => useAngles.setState({ ...CLOSED, open: true });
export const closeAngles = (): void => useAngles.setState(CLOSED);
