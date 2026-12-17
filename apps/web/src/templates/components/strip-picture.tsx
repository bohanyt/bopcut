"use client";

import { type FocusEvent, type MouseEvent, type PointerEvent, useCallback, useEffect, useRef, useState } from "react";
import { focusVisible, motionAllowed } from "@/utils/motion";
import type { Frame } from "../definition";
import { STRIP_FRAMES, stillPicture, stripPlay, type StripTiming } from "../strip-look";

/** Over and over while it is pointed at or has the focus, once after a tap. */
export type Playing = "over" | "once" | null;

const shift = (picture: number) => `translateX(-${(picture * 100) / STRIP_FRAMES}%)`;

/** One picture out of a strip, whole, in a box of any shape; its moments one after another while it plays. */
export function StripPicture({ src, frame: { width, height }, timing, playing, onEnd }: { src: string; frame: Frame; timing: StripTiming; playing: Playing; onEnd?: () => void }) {
	const strip = useRef<HTMLImageElement>(null);
	const { duration, in: start, out: end } = timing;
	useEffect(() => {
		if (!playing || !motionAllowed()) return;
		const { seconds, starts } = stripPlay({ duration, in: start, out: end });
		const animation = strip.current?.animate?.(
			starts.map((offset, picture) => ({ offset, transform: shift(picture), easing: "step-end" })),
			{ duration: seconds * 1000, iterations: playing === "once" ? 1 : Number.POSITIVE_INFINITY },
		);
		if (!animation) return;
		animation.onfinish = () => onEnd?.();
		return () => {
			animation.onfinish = null;
			animation.cancel();
		};
	}, [playing, duration, start, end, onEnd]);
	return (
		<div className="flex size-full items-center justify-center overflow-hidden">
			<div className="relative max-h-full max-w-full overflow-hidden" style={{ aspectRatio: `${width} / ${height}`, ...(width >= height ? { width: "100%" } : { height: "100%" }) }}>
				<img
					ref={strip} src={src} alt="" loading="lazy" decoding="async" draggable={false} className="absolute inset-y-0 left-0 h-full max-w-none"
					style={{ width: `${STRIP_FRAMES * 100}%`, transform: shift(stillPicture(timing)) }}
				/>
			</div>
		</div>
	);
}

/** On the card itself: not on one of its buttons, nor in a menu or dialog it opened (React passes those on too). */
export const besideButtons = ({ currentTarget, target }: MouseEvent) => currentTarget.contains(target as Node) && !(target as Element).closest("button");

/** When the picture on a card plays: under the mouse, while the keyboard is on it, and once after a tap beside its buttons. */
export function usePlayOnCard() {
	const [playing, setPlaying] = useState<Playing>(null);
	const stop = useCallback(() => setPlaying(null), []);
	return {
		playing,
		stop,
		handlers: {
			onPointerEnter: ({ pointerType }: PointerEvent) => { if (pointerType !== "touch") setPlaying("over"); },
			onPointerLeave: ({ pointerType }: PointerEvent) => { if (pointerType !== "touch") stop(); },
			onFocus: ({ currentTarget, target }: FocusEvent) => { if (currentTarget.contains(target) && focusVisible(target)) setPlaying("over"); },
			onBlur: ({ currentTarget, relatedTarget }: FocusEvent) => { if (!currentTarget.contains(relatedTarget)) stop(); },
			onClick: (event: MouseEvent) => {
				if ((event.nativeEvent as globalThis.PointerEvent).pointerType === "touch" && besideButtons(event)) setPlaying("once");
			},
		},
	};
}
