import { useEffect } from "react";
import { useKeybindingsStore } from "@/actions/keybindings-store";
import { useEditor } from "@/editor/use-editor";
import { placeFilesAt, placeNow } from "@/media/place-files";
import { isTypableDOMElement } from "@/utils/browser";
import { pastedMediaLinks } from "@/media/web-drop";
import { fetchDroppedMedia } from "@/media/web-drop-import";
import { CLIPS_CLIPBOARD_MARKER } from "@/core/managers/clipboard-manager";
import { extractMediaFilesFromClipboard } from "@/media/media-utils";

export function usePasteMedia() {
	const editor = useEditor();

	useEffect(() => {
		const handlePaste = async (event: ClipboardEvent) => {
			const activeElement = document.activeElement as HTMLElement;
			const copiedClips = event.clipboardData?.getData("text/plain") === CLIPS_CLIPBOARD_MARKER;

			if (activeElement && isTypableDOMElement({ element: activeElement })) {
				// The marker stands for clips copied in the editor; typed into a field it is just noise.
				if (copiedClips) event.preventDefault();
				return;
			}

			// Under a dialog or a menu nothing is pasted behind it, as with the other keys (useKeybindingsListener).
			const { overlayDepth, isRecording, isLoadingProject } = useKeybindingsStore.getState();
			if (overlayDepth > 0 || isRecording || isLoadingProject) return;

			// Clips copied in the editor are newer than anything else on the clipboard.
			if (copiedClips) {
				event.preventDefault();
				editor.clipboard.paste();
				return;
			}

			const session = editor.media.startImport();
			if (!session) return;
			// Where and when it was pasted: a link can take a while to fetch.
			const place = placeNow(editor);

			let files = extractMediaFilesFromClipboard({
				clipboardData: event.clipboardData,
			});
			if (files.length === 0) {
				event.preventDefault();
				// A pasted image link (or HTML with an image) becomes media; anything else pastes copied clips.
				const links = pastedMediaLinks(event.clipboardData);
				if (links.length === 0) {
					editor.clipboard.paste();
					return;
				}
				files = await fetchDroppedMedia({ groups: [links], signal: session.signal, kind: "paste" });
				if (session.signal.aborted || files.length === 0) return;
			}

			event.preventDefault();
			await placeFilesAt({ editor, session, files, place });
		};

		window.addEventListener("paste", handlePaste);
		return () => window.removeEventListener("paste", handlePaste);
	}, [editor]);
}
