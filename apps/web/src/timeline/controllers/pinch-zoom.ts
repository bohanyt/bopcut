/**
 * Two fingers on the timeline zoom it, as Ctrl+wheel does: spreading them zooms in, pinching them
 * zooms out. The browser does not zoom the page then. A finger that started on a control handling
 * its own touches (`touch-action: none`: a selected clip, a trim handle, the ruler, the playhead) keeps
 * the gesture for that control, so a second finger there does not zoom. Zoom steps are applied once
 * per frame.
 */
export function listenForPinchZoom({
	container,
	zoomBy,
}: {
	container: HTMLElement;
	/** Multiplies the zoom level by `factor` (above 1 zooms in). */
	zoomBy: (factor: number) => void;
}): () => void {
	const view = container.ownerDocument.defaultView;
	let distance: number | null = null;
	let pending = 1;
	let frame: number | null = null;

	const spread = (touches: TouchList) =>
		Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
	const isElement = (target: EventTarget | null): target is Element => target !== null && "parentElement" in target;
	const ownsTouches = (target: EventTarget | null) => {
		for (let node = isElement(target) ? target : null; node && node !== container; node = node.parentElement) {
			if (view?.getComputedStyle(node).touchAction === "none") return true;
		}
		return false;
	};
	const flush = () => {
		frame = null;
		const factor = pending;
		pending = 1;
		if (factor !== 1) zoomBy(factor);
	};

	const onStart = (event: TouchEvent) => {
		const touches = [...event.touches];
		distance = touches.length === 2 && !touches.some((touch) => ownsTouches(touch.target)) ? spread(event.touches) : null;
	};
	const onMove = (event: TouchEvent) => {
		if (distance === null || event.touches.length !== 2) return;
		if (event.cancelable) event.preventDefault();
		const next = spread(event.touches);
		if (distance > 0 && next > 0) pending *= next / distance;
		distance = next;
		if (frame === null && pending !== 1) frame = view ? view.requestAnimationFrame(flush) : null;
	};
	const onEnd = (event: TouchEvent) => {
		if (event.touches.length !== 2) distance = null;
	};

	container.addEventListener("touchstart", onStart, { capture: true, passive: true });
	container.addEventListener("touchmove", onMove, { capture: true, passive: false });
	container.addEventListener("touchend", onEnd, { capture: true });
	container.addEventListener("touchcancel", onEnd, { capture: true });
	return () => {
		container.removeEventListener("touchstart", onStart, { capture: true });
		container.removeEventListener("touchmove", onMove, { capture: true });
		container.removeEventListener("touchend", onEnd, { capture: true });
		container.removeEventListener("touchcancel", onEnd, { capture: true });
		if (frame !== null) view?.cancelAnimationFrame(frame);
	};
}
