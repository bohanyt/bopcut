// Whether the playhead or the selection is out of the timeline's view, and the scroll that shows it
// (pure: content pixels in, scroll offsets out).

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
