import { type RefObject, useLayoutEffect, useRef } from "react";

/**
 * Where a timeline too tall for its view opens: at the top while Main still shows there, so no title or 3D model above
 * it is missed. Else with Main in the middle, so the tracks that are seen are above it and the sounds that go with it
 * below. With little below Main, that is the bottom.
 */
export function openingScrollTop({ content, view, main }: { content: number; view: number; main: { top: number; height: number } }): number {
	if (main.top + main.height <= view) return 0;
	return Math.max(0, Math.min(content - view, main.top + main.height / 2 - view / 2));
}

/**
 * Scrolls the tracks to where the timeline opens, once, when there are tracks to measure (`isReady`).
 * useLayoutEffect runs synchronously after React commits the DOM but before
 * the browser paints, so the initial scroll position is never visible.
 */
export function useInitialTrackScroll({ tracksScrollRef, isReady, getMain }: {
	tracksScrollRef: RefObject<HTMLDivElement | null>;
	isReady: boolean;
	/** Main's row, from the top of the tracks. */
	getMain: () => { top: number; height: number };
}): void {
	const hasScrolledRef = useRef(false);
	const getMainRef = useRef(getMain);
	getMainRef.current = getMain;

	useLayoutEffect(() => {
		const viewport = tracksScrollRef.current;
		if (!isReady || hasScrolledRef.current || !viewport) return;
		hasScrolledRef.current = true;
		viewport.scrollTop = openingScrollTop({ content: viewport.scrollHeight, view: viewport.clientHeight, main: getMainRef.current() });
	}, [isReady, tracksScrollRef]);
}
