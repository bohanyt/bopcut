// Waiting for a click on the clip to attach to, in the preview or on the timeline.
import { create } from "zustand";
import type { EditorCore } from "@/core";
import { useFacePick } from "@/reframe/components/face-pick";
import type { ElementRef } from "@/timeline";
import { attachClips, ready } from "./actions";

type AttachPick = {
	/** The clips waiting to be attached, in the scene they are in; null when nothing waits. */
	waiting: { elements: readonly ElementRef[]; sceneId: string } | null;
	/** The clip a choice would attach to, outlined in the preview while a menu or the pointer is on it. */
	pointed: string | null;
};
export const useAttachPick = create<AttachPick>(() => ({ waiting: null, pointed: null }));

export const stopAttachPick = () => useAttachPick.setState({ waiting: null, pointed: null });
export const pointAt = (pointed: string | null) => { if (useAttachPick.getState().pointed !== pointed) useAttachPick.setState({ pointed }); };

/** Waits for a click on the clip these are attached to. Playback stops, so it is clicked where it is seen. */
export function startAttachPick(editor: EditorCore, elements: readonly ElementRef[]): void {
	const clips = ready(editor, elements);
	if (clips.length === 0) return;
	editor.playback.pause();
	useFacePick.setState({ clip: null });
	useAttachPick.setState({ waiting: { elements: clips, sceneId: editor.scenes.getActiveScene().id }, pointed: null });
}

/** Attaches the waiting clips to the clicked one (of several, the others to it). One that cannot be it is said, and the next click waited for. */
export function pickClip(editor: EditorCore, id: string): void {
	const elements = useAttachPick.getState().waiting?.elements.filter(({ elementId }) => elementId !== id) ?? [];
	if (elements.length > 0 && attachClips(editor, { elements, to: id })) stopAttachPick();
}
