"use client";

import { useEffect, useRef } from "react";
import { useI18n } from "@/i18n/provider";
import { useEditor } from "@/editor/use-editor";
import { mediaTime, type MediaTime, TICKS_PER_SECOND } from "@/wasm";

/** The whole video as one bar under the picture, as Premiere Pro and Filmora have: drag it to look through the video. */
export function PreviewScrubber() {
	const { t } = useI18n();
	const editor = useEditor();
	const total = useEditor((e) => e.timeline.getTotalDuration());
	const fps = useEditor((e) => e.project.getActive().settings.fps);
	const input = useRef<HTMLInputElement>(null);

	// Moved by hand on every frame of playback: the bar is not drawn again through React.
	useEffect(() => {
		const show = (time: MediaTime) => {
			const bar = input.current;
			if (!bar) return;
			bar.value = String(time);
			bar.style.setProperty("--at", `${total > 0 ? Math.min(100, (100 * time) / total) : 0}%`);
			bar.setAttribute("aria-valuetext", t("timeline.playheadAt", { seconds: (time / TICKS_PER_SECOND).toFixed(1) }));
		};
		show(editor.playback.getCurrentTime());
		const offUpdate = editor.playback.onUpdate(show);
		const offSeek = editor.playback.onSeek(show);
		return () => {
			offUpdate();
			offSeek();
		};
	}, [editor.playback, total, t]);

	return (
		<input
			ref={input}
			type="range"
			data-preview-scrubber=""
			aria-label={t("timeline.playhead")}
			min={0}
			max={Math.max(1, total)}
			step={Math.max(1, Math.round((TICKS_PER_SECOND * fps.denominator) / fps.numerator))}
			defaultValue={0}
			disabled={total <= 0}
			className="focus-visible:ring-ring min-w-0 flex-1 outline-none focus-visible:ring-1"
			onChange={(event) => editor.playback.seek({ time: mediaTime({ ticks: Number(event.currentTarget.value) }) })}
		/>
	);
}
