"use client";

import { useEffect, useState } from "react";
import { EditableTimecode } from "@/components/editable-timecode";
import { useEditor } from "@/editor/use-editor";
import { formatMediaTimecode, type MediaTime, TICKS_PER_SECOND } from "@/wasm";

/** How long the whole video is. */
export function TotalTime() {
	const total = useEditor((e) => e.timeline.getTotalDuration());
	const fps = useEditor((e) => e.project.getActive().settings.fps);
	return <span data-total-time="" className="text-muted-foreground font-mono text-xs">{formatMediaTimecode({ time: total, format: "HH:MM:SS:FF", fps })}</span>;
}

/** The playhead's time, typed over to move it: under the preview, and beside the ruler in Adobe's styles, in After Effects with its frame under it. */
export function CurrentTimecode({ className, frames = false }: { className?: string; frames?: boolean }) {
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

	const rate = fps.numerator / fps.denominator;
	const timecode = (
		<EditableTimecode
			time={currentTime}
			duration={totalDuration}
			format="HH:MM:SS:FF"
			fps={fps}
			onTimeChange={({ time }) => editor.playback.seek({ time })}
			className={className}
		/>
	);
	if (!frames) return timecode;
	return (
		<>
			{timecode}
			<span aria-hidden="true" className="text-muted-foreground text-[0.625rem] leading-none tabular-nums">
				{`${String(Math.round((currentTime / TICKS_PER_SECOND) * rate)).padStart(5, "0")} (${rate.toFixed(2)} fps)`}
			</span>
		</>
	);
}
