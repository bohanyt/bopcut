/**
 * UI state for the timeline
 * For core logic, use EditorCore instead.
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";

interface TimelineStore {
	snappingEnabled: boolean;
	toggleSnapping: () => void;
	/** The words of captions are snap points too (only while snapping is on). */
	wordSnappingEnabled: boolean;
	toggleWordSnapping: () => void;
	/** Edits close the gap they leave on any track. */
	rippleEditingEnabled: boolean;
	toggleRippleEditing: () => void;
	/** They do on Main, in the projects made with that on (see ripple-mode). */
	mainRippleEnabled: boolean;
	toggleMainRipple: () => void;
	expandedElementIds: Set<string>;
	toggleElementExpanded: (elementId: string) => void;
	/** Shows or hides the keyframe lanes of these clips. */
	setElementsExpanded: (elementIds: string[], expanded: boolean) => void;
}

export const useTimelineStore = create<TimelineStore>()(
	persist(
		(set) => ({
			snappingEnabled: true,

			toggleSnapping: () => {
				set((state) => ({ snappingEnabled: !state.snappingEnabled }));
			},

			wordSnappingEnabled: true,

			toggleWordSnapping: () => {
				set((state) => ({ wordSnappingEnabled: !state.wordSnappingEnabled }));
			},

			rippleEditingEnabled: false,

			toggleRippleEditing: () => {
				set((state) => ({
					rippleEditingEnabled: !state.rippleEditingEnabled,
				}));
			},

			mainRippleEnabled: true,

			toggleMainRipple: () => {
				set((state) => ({ mainRippleEnabled: !state.mainRippleEnabled }));
			},

			expandedElementIds: new Set<string>(),

			toggleElementExpanded: (elementId) => {
				set((state) => {
					const next = new Set(state.expandedElementIds);
					if (next.has(elementId)) {
						next.delete(elementId);
					} else {
						next.add(elementId);
					}
					return { expandedElementIds: next };
				});
			},

			setElementsExpanded: (elementIds, expanded) => {
				set((state) => {
					const next = new Set(state.expandedElementIds);
					for (const id of elementIds) {
						if (expanded) next.add(id);
						else next.delete(id);
					}
					return { expandedElementIds: next };
				});
			},
		}),
		{
			name: "timeline-store",
			partialize: (state) => ({
				snappingEnabled: state.snappingEnabled,
				wordSnappingEnabled: state.wordSnappingEnabled,
				rippleEditingEnabled: state.rippleEditingEnabled,
				mainRippleEnabled: state.mainRippleEnabled,
			}),
		},
	),
);
