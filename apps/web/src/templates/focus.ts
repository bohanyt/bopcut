import { create } from "zustand";

/** The template clip just placed: its tab puts the cursor in the first text when it opens, then forgets it. */
export const useTemplateFocus = create<{ elementId: string | null }>()(() => ({ elementId: null }));
