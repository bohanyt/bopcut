import { useEffect, useState, type RefObject } from "react";

/**
 * Whether content is hidden past the left or right edge of a horizontally scrolling row. It follows
 * scrolls and size changes of the row and of its content (no polling).
 */
export function useHiddenEdges({
	scrollRef,
	contentRef,
}: {
	scrollRef: RefObject<HTMLDivElement | null>;
	contentRef: RefObject<HTMLDivElement | null>;
}) {
	const [hidden, setHidden] = useState({ start: false, end: false });
	useEffect(() => {
		const scroller = scrollRef.current;
		if (!scroller) return;
		const update = () => {
			const max = scroller.scrollWidth - scroller.clientWidth;
			const start = scroller.scrollLeft > 1;
			const end = scroller.scrollLeft < max - 1;
			setHidden((previous) => (previous.start === start && previous.end === end ? previous : { start, end }));
		};
		update();
		scroller.addEventListener("scroll", update, { passive: true });
		const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
		observer?.observe(scroller);
		if (contentRef.current) observer?.observe(contentRef.current);
		return () => {
			scroller.removeEventListener("scroll", update);
			observer?.disconnect();
		};
	}, [scrollRef, contentRef]);
	return hidden;
}
