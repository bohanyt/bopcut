// Whether the playhead, the selection or a selected clip's trim edge is out of the timeline's view, and
// the scroll that shows it (pure: content pixels in, scroll offsets out).

/** A rectangle in the timeline's content pixels. */
export type ContentBox = { left: number; right: number; top: number; bottom: number };
/** The part of the content the tracks viewport shows. */
export type ContentView = { scrollLeft: number; scrollTop: number; width: number; height: number };

/** Whether any part of `box` is in `view` horizontally (and vertically, unless `horizontalOnly`). */
export function boxInView(box: ContentBox, view: ContentView, { horizontalOnly = false } = {}): boolean {
	const across = box.right >= view.scrollLeft && box.left <= view.scrollLeft + view.width;
	if (horizontalOnly) return across;
	return across && box.bottom > view.scrollTop && box.top < view.scrollTop + view.height;
}

const clamp = (value: number, max: number) => Math.max(0, Math.min(Math.max(0, max), value));

/**
 * The scroll that shows `box`: an axis it is already in stays as it is. Across, the box is centred when
 * it fits, else its start sits a little in from the left; down, the nearest edge comes into view.
 */
export function scrollToShow(box: ContentBox, view: ContentView, content: { width: number; height: number }): { left: number; top: number } {
	let left = view.scrollLeft;
	if (!boxInView(box, view, { horizontalOnly: true })) {
		const width = box.right - box.left;
		left = width < view.width ? box.left - (view.width - width) / 2 : box.left - view.width * 0.1;
	}
	let top = view.scrollTop;
	if (box.top < view.scrollTop) top = box.top - 4;
	else if (box.bottom > view.scrollTop + view.height) top = box.bottom - view.height + 4;
	return { left: clamp(left, content.width - view.width), top: clamp(top, content.height - view.height) };
}

/** What showing one selected clip brings in: all of it, or the trim edge at its start or end. */
export type ClipEdge = "whole" | "start" | "end";

/**
 * For one clip partly in view: what is out of reach for trimming (#1168). The whole clip when it fits the
 * view, else the trim edge that is out (its end first, when both are). Null when both edges are in view,
 * or when none of the clip is (the whole selection is then out of view).
 */
export function clipEdgeOutOfView(box: ContentBox, view: ContentView): ClipEdge | null {
	if (!boxInView(box, view)) return null;
	const startIn = box.left >= view.scrollLeft;
	const endIn = box.right <= view.scrollLeft + view.width;
	if (startIn && endIn) return null;
	if (box.right - box.left <= view.width) return "whole";
	return endIn ? "start" : "end";
}

/** The scroll that brings `edge` in: the whole clip centred, or the edge a little in from its side of the view; down as scrollToShow. */
export function scrollToEdge(box: ContentBox, edge: ClipEdge, view: ContentView, content: { width: number; height: number }): { left: number; top: number } {
	const width = box.right - box.left;
	const left = edge === "whole" ? box.left - (view.width - width) / 2 : edge === "start" ? box.left - view.width * 0.1 : box.right - view.width * 0.9;
	return { left: clamp(left, content.width - view.width), top: scrollToShow(box, view, content).top };
}
