// Whether Earlier versions is open: the project menu opens it, and so does the card of an agent draft
// that can no longer be undone in one step.
import { create } from "zustand";

/** `opener`: where the focus goes back to, when that is not the project menu. */
export const useVersionsDialog = create<{ open: boolean; opener: HTMLElement | null }>(() => ({ open: false, opener: null }));

export const openVersions = (opener: HTMLElement | null = null) => useVersionsDialog.setState({ open: true, opener });
