// Find moments (#1725): the recording whose words are open in Media, and the place in each recording.
import { create } from "zustand";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { usePhoneSheet } from "@/components/editor/phone-sheet";
import { useSourceView } from "@/media/source-view";
import { isPhoneLayout } from "@/timeline/components/layout";

type FindMomentsState = {
	/** The recording open in place of the bin, and its project; null shows the bin. */
	open: { projectId: string; mediaId: string } | null;
	/** All its words, or only the moments the AI proposed and the person kept. */
	view: "words" | "moments";
	/** The recording whose words are on screen now. */
	reading: string | null;
	/** What was searched in each recording, while the editor is open. */
	queries: Record<string, string>;
};

export const useFindMoments = create<FindMomentsState>()(() => ({ open: null, view: "words", reading: null, queries: {} }));

/** Shows the words of a recording in Media, and the recording in the source view beside them. */
export function openFindMoments({ projectId, mediaId, view = "words" }: { projectId: string; mediaId: string; view?: FindMomentsState["view"] }): void {
	useFindMoments.setState({ open: { projectId, mediaId }, view });
	useAssetsPanelStore.getState().setActiveTab("media");
	if (isPhoneLayout()) usePhoneSheet.getState().setSheet("assets");
	useSourceView.getState().open(mediaId, { focus: false });
}

export const closeFindMoments = (): void => useFindMoments.setState({ open: null });

// **Reveal in Media** shows a file in the bin, so the bin has to be there.
useAssetsPanelStore.subscribe(({ highlightMediaId }, { highlightMediaId: before }) => {
	if (highlightMediaId && highlightMediaId !== before) closeFindMoments();
});

const KEY = "find-moments-places";
/** Recordings whose place is kept. */
const LIMIT = 100;

function places(): [mediaId: string, seconds: number][] {
	try {
		const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
		return Array.isArray(stored) ? stored.filter((each): each is [string, number] => Array.isArray(each) && typeof each[0] === "string" && typeof each[1] === "number") : [];
	} catch {
		return [];
	}
}

/** Where the person was in a recording (seconds), in this browser. */
export const placeIn = (mediaId: string): number => places().find(([id]) => id === mediaId)?.[1] ?? 0;

export function keepPlace(mediaId: string, seconds: number): void {
	try {
		localStorage.setItem(KEY, JSON.stringify([...places().filter(([id]) => id !== mediaId), [mediaId, Math.round(seconds * 100) / 100]].slice(-LIMIT)));
	} catch {
		// Storage full or off: the recording opens at its start.
	}
}
