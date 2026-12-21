import { type RefObject, useEffect } from "react";
import { findScrollParent } from "@/utils/browser";

/** The part of a clip's box that the timeline shows, in pixels from the box's left edge; null when it shows none. */
export function visiblePart({ container, scrollParent }: { container: HTMLElement; scrollParent: HTMLElement | null }): { boxWidth: number; left: number; right: number } | null {
	const box = container.getBoundingClientRect();
	const parent = scrollParent?.getBoundingClientRect() ?? { left: 0, right: window.innerWidth, top: -Infinity, bottom: Infinity };
	if (box.width <= 0 || parent.top >= box.bottom || parent.bottom <= box.top) return null;
	const left = Math.max(0, parent.left - box.left);
	const right = Math.min(box.width, parent.right - box.left);
	return right > left ? { boxWidth: box.width, left, right } : null;
}

/**
 * Calls `draw`, once a frame at most, whenever another part of the clip can have come into view: the timeline was
 * scrolled or resized. Keeps the element that scrolls in `scrollParentRef`.
 */
export function useDrawInView({ containerRef, scrollParentRef, draw }: {
	containerRef: RefObject<HTMLElement | null>;
	scrollParentRef: RefObject<HTMLElement | null>;
	draw: () => void;
}): void {
	useEffect(() => {
		const container = containerRef.current;
		if (!container) return;
		const scrollParent = scrollParentRef.current = findScrollParent({ element: container });
		if (!scrollParent) return;

		let frame: number | null = null;
		const scheduleDraw = () => {
			if (frame !== null) return;
			frame = requestAnimationFrame(() => {
				frame = null;
				draw();
			});
		};
		const viewportResize = new ResizeObserver(scheduleDraw);
		viewportResize.observe(scrollParent);
		const visibility = new IntersectionObserver(
			([entry]) => {
				if (entry.isIntersecting) scheduleDraw();
			},
			{ root: scrollParent, threshold: [0, Number.EPSILON] },
		);
		visibility.observe(container);
		scrollParent.addEventListener("scroll", scheduleDraw, { passive: true });
		return () => {
			scrollParent.removeEventListener("scroll", scheduleDraw);
			viewportResize.disconnect();
			visibility.disconnect();
			if (frame !== null) cancelAnimationFrame(frame);
		};
	}, [containerRef, draw, scrollParentRef]);
}
