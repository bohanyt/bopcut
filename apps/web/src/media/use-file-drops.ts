import { type DragEvent, useEffect, useRef, useState } from "react";
import { useEditor } from "@/editor/use-editor";
import { placeFilesAt, placeNow } from "@/media/place-files";
import { hasWebMedia, mediaGroupsOf } from "@/media/web-drop";
import { fetchDroppedMedia } from "@/media/web-drop-import";

/** Files or web media dropped on the preview go on the timeline at the playhead, as pasted ones do. */
export function usePreviewFileDrop() {
	const editor = useEditor();
	const [isOver, setIsOver] = useState(false);
	const entered = useRef(0);
	const takes = ({ dataTransfer: { types } }: DragEvent) =>
		!editor.timeline.dragSource.isActive() && (types.includes("Files") || hasWebMedia([...types]));

	const onDrop = async (event: DragEvent) => {
		if (!takes(event)) return;
		event.preventDefault();
		entered.current = 0;
		setIsOver(false);
		const session = editor.media.startImport();
		if (!session) return;
		// The data is gone after this event, and the playhead may move while a link is fetched.
		const place = placeNow(editor);
		let files = Array.from(event.dataTransfer.files);
		if (!files.length) files = await fetchDroppedMedia({ groups: mediaGroupsOf(event.dataTransfer), signal: session.signal, kind: "drop" });
		if (files.length && !session.signal.aborted) await placeFilesAt({ editor, session, files, place });
	};

	return {
		isOver,
		dropProps: {
			onDragEnter: (event: DragEvent) => {
				if (!takes(event)) return;
				event.preventDefault();
				entered.current++;
				setIsOver(true);
			},
			onDragOver: (event: DragEvent) => {
				if (!takes(event)) return;
				event.preventDefault();
				event.dataTransfer.dropEffect = "copy";
			},
			onDragLeave: (event: DragEvent) => {
				if (!takes(event)) return;
				entered.current = Math.max(0, entered.current - 1);
				if (!entered.current) setIsOver(false);
			},
			onDrop: (event: DragEvent) => void onDrop(event),
		},
	};
}

/** A file dropped where nothing takes it would open in the browser, over the editor or in a tab: such places refuse it. */
export function useRefuseStrayFiles() {
	useEffect(() => {
		const refuse = (event: globalThis.DragEvent) => {
			if (event.defaultPrevented || !event.dataTransfer?.types.includes("Files")) return;
			if (event.target instanceof HTMLInputElement && event.target.type === "file") return;
			event.preventDefault();
			event.dataTransfer.dropEffect = "none";
		};
		window.addEventListener("dragover", refuse);
		window.addEventListener("drop", refuse);
		return () => {
			window.removeEventListener("dragover", refuse);
			window.removeEventListener("drop", refuse);
		};
	}, []);
}
