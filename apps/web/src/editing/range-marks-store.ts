// The In and Out marks of the open scene (I and O): a range to cut out of every track. Kept for the
// session only, per scene; marks of another scene are not shown or used.
import { create } from "zustand";
import type { MediaTime } from "@/wasm";

export interface RangeMarks {
	sceneId: string;
	in?: MediaTime;
	out?: MediaTime;
}

interface RangeMarksStore {
	marks: RangeMarks | null;
	/** Marks In; an Out at or before it is dropped, as other editors do. */
	markIn: (sceneId: string, time: MediaTime) => void;
	/** Marks Out; an In at or after it is dropped. */
	markOut: (sceneId: string, time: MediaTime) => void;
	clear: () => void;
}

export const useRangeMarksStore = create<RangeMarksStore>()((set) => ({
	marks: null,
	markIn: (sceneId, time) =>
		set(({ marks }) => {
			const out = marks?.sceneId === sceneId && marks.out !== undefined && marks.out > time ? marks.out : undefined;
			return { marks: { sceneId, in: time, ...(out !== undefined && { out }) } };
		}),
	markOut: (sceneId, time) =>
		set(({ marks }) => {
			const start = marks?.sceneId === sceneId && marks.in !== undefined && marks.in < time ? marks.in : undefined;
			return { marks: { sceneId, ...(start !== undefined && { in: start }), out: time } };
		}),
	clear: () => set({ marks: null }),
}));

/** The marks of `sceneId`, or null when the marks belong to another scene (or there are none). */
export function marksOf(marks: RangeMarks | null, sceneId: string | undefined): RangeMarks | null {
	return marks && sceneId && marks.sceneId === sceneId ? marks : null;
}
