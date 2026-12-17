// Waiting for a click on a clip, in the preview or on the timeline: the one to attach to, or the one a property follows.
import { create } from "zustand";
import type { EditorCore } from "@/core";
import type { StaticMessageKey } from "@/i18n/translate";
import { useFacePick } from "@/reframe/components/face-pick";
import type { ElementRef, TimelineElement } from "@/timeline";
import { attachClips, ready } from "./actions";
import { canAttach } from "./targets";

/** What is done with the clicked clip. */
interface ClipPick {
	/** The clips it is for; nothing waits any more once they are gone. */
	elements: readonly ElementRef[];
	/** What the person reads meanwhile. */
	hint: StaticMessageKey;
	/** Which clips in the picture a click can mean. */
	can: (element: TimelineElement) => boolean;
	/** Takes the clicked clip. False when it cannot be that one (this says why): the next click is waited for. */
	take: (id: string) => boolean;
	/** The property it is for, as its panel is known by. */
	property?: string;
	/** Its panel shows the hint and Cancel too, beside a small picture: over the picture they would hide the clips. */
	isSaidInPanel?: boolean;
}

type Waiting = {
	/** What waits for a click, in the scene it is in. */
	waiting: (ClipPick & { sceneId: string }) | null;
	/** The clip a choice would take, outlined in the preview while a menu or the pointer is on it. */
	pointed: string | null;
};
export const useClipPick = create<Waiting>(() => ({ waiting: null, pointed: null }));

export const stopClipPick = () => useClipPick.setState({ waiting: null, pointed: null });
export const pointAt = (pointed: string | null) => { if (useClipPick.getState().pointed !== pointed) useClipPick.setState({ pointed }); };

/** Waits for a click on a clip. Playback stops, so it is clicked where it is seen. */
export function startClipPick(editor: EditorCore, pick: ClipPick): void {
	editor.playback.pause();
	useFacePick.setState({ clip: null });
	useClipPick.setState({ waiting: { ...pick, sceneId: editor.scenes.getActiveScene().id }, pointed: null });
}

/** Waits for a click on the clip these are attached to (of several, the others to it). */
export function startAttachPick(editor: EditorCore, elements: readonly ElementRef[]): void {
	const clips = ready(editor, elements);
	if (clips.length === 0) return;
	startClipPick(editor, {
		elements: clips, hint: "attach.pickHint", can: canAttach,
		take: (id) => {
			const others = clips.filter(({ elementId }) => elementId !== id);
			return others.length > 0 && attachClips(editor, { elements: others, to: id });
		},
	});
}

/** The clicked clip is the one, unless it cannot be. */
export function pickClip(id: string): void {
	if (useClipPick.getState().waiting?.take(id)) stopClipPick();
}
