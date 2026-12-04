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
 * For one clip partly in view across: what is out of reach for trimming (#1168). `row` is the clip's own
 * row, where its trim handles are (not its keyframe lanes). The whole clip when it fits the view, else
 * the trim edge that is out (its end first, when both are). Null when both edges and the row are in view,
 * or when the clip is out of view across (the whole selection is then out of view).
 */
export function clipEdgeOutOfView(row: ContentBox, view: ContentView): ClipEdge | null {
	if (!boxInView(row, view, { horizontalOnly: true })) return null;
	const startIn = row.left >= view.scrollLeft;
	const endIn = row.right <= view.scrollLeft + view.width;
	if (startIn && endIn && boxInView(row, view)) return null;
	if (row.right - row.left <= view.width) return "whole";
	return endIn ? "start" : "end";
}

/**
 * The scroll that brings `edge` of the clip's `row` in: the whole clip centred, or the edge a little in
 * from its side of the view. Down, the row comes in clear of `bottomInset` (the buttons over the bottom
 * of the tracks), so a handle shown is not under them.
 */
export function scrollToEdge(row: ContentBox, edge: ClipEdge, view: ContentView, content: { width: number; height: number }, { bottomInset = 0 } = {}): { left: number; top: number } {
	const width = row.right - row.left;
	const left = edge === "whole" ? row.left - (view.width - width) / 2 : edge === "start" ? row.left - view.width * 0.1 : row.right - view.width * 0.9;
	let top = view.scrollTop;
	if (row.top < view.scrollTop) top = row.top - 4;
	else if (row.bottom > view.scrollTop + view.height - bottomInset) top = row.bottom - view.height + bottomInset + 4;
	return { left: clamp(left, content.width - view.width), top: clamp(top, content.height - view.height) };
}
