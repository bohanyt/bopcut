"use client";

import { useEffect, useRef } from "react";
import { useI18n } from "@/i18n/provider";
import type { PlaybackManager } from "@/core/managers/playback-manager";
import { useEditor } from "@/editor/use-editor";
import { mediaTime, type MediaTime, TICKS_PER_SECOND } from "@/wasm";

type Held = Pick<PlaybackManager, "getIsPlaying" | "pause" | "setScrubbing">;

/** As the ruler does: playback stops under the hand, and the preview takes its quick pictures until the hand lets go, wherever that is. */
export function holdPlayback(playback: Held, page: EventTarget): () => void {
	const ends = ["pointerup", "pointercancel", "blur"];
	const letGo = () => {
		for (const end of ends) page.removeEventListener(end, letGo);
		if (held) playback.setScrubbing({ isScrubbing: false });
		held = false;
	};
	let held = true;
	if (playback.getIsPlaying()) playback.pause();
	playback.setScrubbing({ isScrubbing: true });
	for (const end of ends) page.addEventListener(end, letGo);
	return letGo;
}

/** The whole video as one bar under the picture, as Premiere Pro and Filmora have: drag it to look through the video. */
export function PreviewScrubber() {
	const { t } = useI18n();
	const editor = useEditor();
	const total = useEditor((e) => e.timeline.getTotalDuration());
	const fps = useEditor((e) => e.project.getActive().settings.fps);
	const input = useRef<HTMLInputElement>(null);
	const letGo = useRef<(() => void) | null>(null);
	useEffect(() => () => letGo.current?.(), []);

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
			onPointerDown={(event) => {
				if (event.button !== 0) return;
				letGo.current?.();
				letGo.current = holdPlayback(editor.playback, window);
			}}
			onChange={(event) => editor.playback.seek({ time: mediaTime({ ticks: Number(event.currentTarget.value) }) })}
		/>
	);
}
