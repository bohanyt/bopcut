import { useEffect, type RefObject } from "react";
import { useEditor } from "@/editor/use-editor";
import { useSourceView } from "@/media/source-view";

/**
 * A view of one file over the preview: the timeline stops while it is open (a voice-over take keeps going),
 * and focus comes to it (unless it was opened beside something that keeps it); closing gives the focus back.
 */
export function useSourceFocus(home: RefObject<HTMLElement | null>): void {
	const editor = useEditor();
	useEffect(() => {
		if (!editor.voiceOver.isCapturing()) editor.playback.pause();
		const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		const node = home.current;
		if (useSourceView.getState().takesFocus) node?.focus();
		return () => {
			const now = document.activeElement;
			if (before?.isConnected && (!now || now === document.body || node?.contains(now))) before.focus();
		};
	}, [editor, home]);
}
