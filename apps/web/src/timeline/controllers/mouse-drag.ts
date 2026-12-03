/**
 * Follows a timeline drag until the button or finger is lifted. A drag a mouse started follows mouse
 * events. A drag a finger or pen started (`pointerId`) follows that pointer's events only: a second
 * finger does not move it, and the browser taking the touch over (`pointercancel`) cancels it. Leaving
 * the page (the window losing focus, the page hidden or put away: a phone app sent to the background)
 * cancels any drag: no lift comes after that, and a drag left open would hold the timeline's preview
 * and keep agent drafts waiting.
 */
export function listenForTimelineMouseDrag({
	onMove,
	onRelease,
	onCancel,
	pointerId,
}: {
	onMove: (event: MouseEvent) => void;
	onRelease: (event: MouseEvent) => void;
	onCancel: () => void;
	pointerId?: number;
}): () => void {
	const page = document;
	const view = page.defaultView;
	const hidden = () => { if (page.hidden) onCancel(); };
	const listenForLeaving = () => {
		view?.addEventListener("blur", onCancel);
		view?.addEventListener("pagehide", onCancel);
		page.addEventListener("visibilitychange", hidden);
		return () => {
			view?.removeEventListener("blur", onCancel);
			view?.removeEventListener("pagehide", onCancel);
			page.removeEventListener("visibilitychange", hidden);
		};
	};
	if (pointerId !== undefined) {
		const mine = (event: Event) => (event as PointerEvent).pointerId === pointerId;
		const move = (event: Event) => { if (mine(event)) onMove(event as PointerEvent); };
		const lift = (event: Event) => { if (mine(event)) onRelease(event as PointerEvent); };
		const cancel = (event: Event) => { if (mine(event)) onCancel(); };
		page.addEventListener("pointermove", move);
		page.addEventListener("pointerup", lift);
		page.addEventListener("pointercancel", cancel);
		const stopLeaving = listenForLeaving();
		return () => {
			page.removeEventListener("pointermove", move);
			page.removeEventListener("pointerup", lift);
			page.removeEventListener("pointercancel", cancel);
			stopLeaving();
		};
	}
	const release = (event: MouseEvent) => {
		if (event.button === 0) onRelease(event);
	};
	page.addEventListener("mousemove", onMove);
	page.addEventListener("mouseup", release);
	const stopLeaving = listenForLeaving();
	return () => {
		page.removeEventListener("mousemove", onMove);
		page.removeEventListener("mouseup", release);
		stopLeaving();
	};
}

/** The pointer of a press a finger or pen made (a mouse press, or an event without one, gives undefined). */
export function touchPointerId(event: { pointerType?: string; pointerId?: number }): number | undefined {
	return event.pointerType && event.pointerType !== "mouse" ? event.pointerId : undefined;
}
