"use client";

import { useEffect, useState } from "react";
import { EditableTimecode } from "@/components/editable-timecode";
import { useEditor } from "@/editor/use-editor";
import type { MediaTime } from "@/wasm";

/** The playhead's time, typed over to move it: under the preview, and beside the ruler in Adobe's styles. */
export function CurrentTimecode({ className }: { className?: string }) {
	const editor = useEditor();
	const totalDuration = useEditor((e) => e.timeline.getTotalDuration());
	const fps = useEditor((e) => e.project.getActive().settings.fps);
	const [currentTime, setCurrentTime] = useState<MediaTime>(() => editor.playback.getCurrentTime());

	useEffect(() => {
		// The saved position is restored after the first render and before this subscription.
		setCurrentTime(editor.playback.getCurrentTime());
		const unsubscribeUpdate = editor.playback.onUpdate(setCurrentTime);
		const unsubscribeSeek = editor.playback.onSeek(setCurrentTime);
		return () => {
			unsubscribeUpdate();
			unsubscribeSeek();
		};
	}, [editor.playback]);

	return (
		<EditableTimecode
			time={currentTime}
			duration={totalDuration}
			format="HH:MM:SS:FF"
			fps={fps}
			onTimeChange={({ time }) => editor.playback.seek({ time })}
			className={className}
		/>
	);
}
