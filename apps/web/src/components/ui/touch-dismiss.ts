// On a touch screen, a tap outside an open popover only closes the popover: the control under the
// finger is not activated as well. With a mouse or a pen, a click outside still closes it and acts on
// what was clicked, as on any desktop.
//
// Why it needs code: a popover is not modal, so what is around it stays usable. On touch its library
// closes it on the click that follows the tap, and the same tap also reaches the control under the
// finger: it opened a list or a menu the person did not ask for, which then held all further taps.
// Here the tap is taken away from the page (the press, so a menu button that opens on the press stays
// closed, and the click) and the popover is closed in its place.
//
// A finger that goes on to scroll closes nothing, as before. Any other touch that starts outside (a
// tap, a hold, a drag) closes the popover and does nothing else.

/** How long after the finger lifts the click may still come. */
const CLICK_WAIT_MS = 350;

type Watch = {
	doc: Document;
	/** The popover's content element, or null while it is not there. */
	content: () => HTMLElement | null;
	/** Whether this press began inside the popover, counting what it opened elsewhere on the page. */
	startedInside: (press: PointerEvent) => boolean;
	/** Whether the popover stays open for a press on `target` (its owner's own rule): the tap then acts as usual. */
	keepsOpen?: (press: { target: Element; event: PointerEvent }) => boolean;
	/** Closes this popover, and nothing else that is open. */
	close: () => void;
};

/**
 * Watches for touches outside the popover while it is open; returns the stop. A touch already under
 * way when it stops is still finished.
 */
export function watchTouchDismiss({ doc, content, startedInside, keepsOpen, close }: Watch): () => void {
	const view = doc.defaultView;
	if (!view) return () => {};
	let disarm = () => {};
	const onPointerDown = (press: PointerEvent) => {
		disarm();
		const target = press.target;
		if (press.pointerType !== "touch" || !(target instanceof view.Element)) return;
		const element = content();
		if (!element || element.contains(target) || startedInside(press)) return;
		// What floats elsewhere on the page (a list or a popover this one opened, or any other) takes its own touches.
		const floating = target.closest("[data-radix-popper-content-wrapper]");
		if (floating && !floating.contains(element)) return;
		// The popover's own button opens and closes it by itself.
		if (element.id && target.closest(`[aria-controls="${view.CSS.escape(element.id)}"]`)) return;
		// A message's buttons stay usable, as beside a sheet.
		if (target.closest("[data-sonner-toaster]")) return;
		// A menu, list or dialog opened over the popover holds the page and switches the popover off:
		// the touch is its own to handle. A popover inside a sheet or dialog is not switched off.
		if (element.style.pointerEvents === "none") return;
		if (keepsOpen?.({ target, event: press })) return;

		// The page does not hear the press (a menu button opens on it), and no mouse events follow it
		// (a tab switches on those, and the focus would move).
		press.stopPropagation();
		press.preventDefault();
		let timer: ReturnType<typeof setTimeout> | undefined;
		const finish = () => {
			disarm();
			close();
		};
		const onClick = (click: MouseEvent) => {
			click.preventDefault();
			click.stopPropagation();
			finish();
		};
		// A hold or a drag gives no click: the popover closes once the finger is up.
		const onUp = () => { timer = setTimeout(finish, CLICK_WAIT_MS); };
		// The finger went on to scroll: nothing closes, and the next touch starts afresh.
		const onCancel = () => disarm();
		view.addEventListener("click", onClick, true);
		view.addEventListener("pointerup", onUp, true);
		view.addEventListener("pointercancel", onCancel, true);
		disarm = () => {
			clearTimeout(timer);
			view.removeEventListener("click", onClick, true);
			view.removeEventListener("pointerup", onUp, true);
			view.removeEventListener("pointercancel", onCancel, true);
			disarm = () => {};
		};
	};
	// On the body, on the way down: after the page's own handlers have said where the press began
	// (they listen on the document, or on the body from before the popover was shown), and before any
	// handler of what is under the finger.
	doc.body.addEventListener("pointerdown", onPointerDown, true);
	return () => doc.body.removeEventListener("pointerdown", onPointerDown, true);
}
