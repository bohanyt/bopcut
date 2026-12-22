"use client";

import { useEffect, useRef } from "react";
import { meterFall } from "@/components/editor/panels/properties/components/compressor-view";
import { IconTooltip } from "@/components/ui/icon-tooltip";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { cn } from "@/utils/ui";

/** The bars start here and end at 0 dB. */
const QUIETEST_DB = -48;
const NUMBER_MS = 250;
const dbOf = (peak: number) => (peak > 0 ? 20 * Math.log10(peak) : -Infinity);

/**
 * How loud everything sounds together while it plays: a bar per side and the loudness in numbers. Red once
 * a peak went over 0 dB, which the export turns down; it stays until the next play or a press.
 */
export function MixMeter({ className }: { className?: string }) {
	const { t } = useI18n();
	const editor = useEditor();
	const playing = useEditor((e) => e.playback.getIsPlaying());
	const root = useRef<HTMLButtonElement>(null);
	const bars = [useRef<HTMLSpanElement>(null), useRef<HTMLSpanElement>(null)];
	const number = useRef<HTMLSpanElement>(null);
	const [leftBar, rightBar] = bars;

	useEffect(() => {
		const button = root.current, left = leftBar.current, right = rightBar.current, text = number.current;
		if (!playing || !button || !left || !right || !text) return;
		delete button.dataset.over;
		let frame = 0, last = performance.now(), written = -Infinity;
		const shown = [QUIETEST_DB, QUIETEST_DB];
		const draw = (now: number) => {
			frame = requestAnimationFrame(draw);
			// Hidden on a phone: nothing to draw.
			if (button.offsetParent === null) return;
			const reading = editor.audio.mixReading(now);
			const ms = now - last;
			last = now;
			for (const [side, bar] of [left, right].entries()) {
				const level = dbOf(side === 0 ? reading?.left ?? 0 : reading?.right ?? 0);
				if (level > 0) button.dataset.over = "";
				shown[side] = meterFall({ shown: shown[side], reading: Math.max(QUIETEST_DB, level), ms });
				bar.style.transform = `scaleX(${Math.min(1, 1 - shown[side] / QUIETEST_DB).toFixed(3)})`;
			}
			if (now - written < NUMBER_MS) return;
			written = now;
			text.textContent = reading && Number.isFinite(reading.loudness) ? `${Math.round(reading.loudness)}`.replace("-", "−") : "–";
		};
		frame = requestAnimationFrame(draw);
		return () => {
			cancelAnimationFrame(frame);
			left.style.transform = right.style.transform = "scaleX(0)";
			text.textContent = "–";
		};
	}, [editor, playing, leftBar, rightBar]);

	return (
		<IconTooltip label={t("timeline.mixMeterHint")}>
			<button
				ref={root} type="button" data-mix-meter="" aria-label={t("timeline.mixMeter")}
				className={cn("group flex h-7 items-center gap-1.5 rounded-sm px-1", className)}
				onClick={() => { if (root.current) delete root.current.dataset.over; }}
			>
				<span className="flex w-14 flex-col gap-0.5" aria-hidden>
					{bars.map((bar, side) => (
						<span key={side === 0 ? "left" : "right"} className="bg-muted h-1 overflow-hidden rounded-full">
							<span ref={bar} className="block h-full origin-left bg-emerald-500 group-data-over:bg-red-500" style={{ transform: "scaleX(0)" }} />
						</span>
					))}
				</span>
				<span className="text-muted-foreground group-data-over:text-red-500 flex items-baseline gap-1 text-[10px] leading-none tabular-nums" aria-hidden>
					<span ref={number} className="w-5 text-right">–</span>LUFS
				</span>
			</button>
		</IconTooltip>
	);
}
