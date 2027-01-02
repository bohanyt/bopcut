// The picture of the preview seen closer (editor/closer.blood): the wheel with Ctrl held, or two fingers on a touchpad, comes
// closer to what is under the pointer. The wheel alone and the middle button move a picture that is larger than its card.
import { ready, send } from "./bridge.js";
import { cardOf } from "./dock.js";
import { positionIn } from "./pointer.js";

/** How much one point of a wheel comes closer, and one of a touchpad, whose steps are small. */
const WHEEL = 0.0018;
const PAD = 0.01;
/** The points of a line, for a wheel that counts lines. */
const LINE = 16;

export function comeCloser(surface) {
	/** Whether the pointer is over the card of the preview, and not over something the page laid on it. */
	const isOver = ({ target, clientX: x, clientY: y }) => {
		if (!ready() || !(surface.contains(target) || target.closest?.("#handles, #type-in, #scene-hands:not(.free)"))) return false;
		const card = cardOf("preview");
		return !!card && x >= card.x && x < card.x + card.w && y >= card.y && y < card.y + card.h;
	};
	window.addEventListener(
		"wheel",
		(event) => {
			if (!isOver(event)) return;
			event.preventDefault();
			event.stopPropagation();
			const unit = [1, LINE, surface.clientHeight][event.deltaMode];
			if (event.ctrlKey || event.metaKey) {
				const delta = event.deltaY * unit;
				const [x, y] = positionIn(surface, event);
				send({ kind: "closer", by: Math.exp(-delta * (Math.abs(delta) < 40 ? PAD : WHEEL)), x, y });
				return;
			}
			const [dx, dy] = event.shiftKey && !event.deltaX ? [event.deltaY, 0] : [event.deltaX, event.deltaY];
			send({ kind: "pull", dx: -dx * unit, dy: -dy * unit });
		},
		{ capture: true, passive: false },
	);

	let from = null;
	// The browser's own scrolling by the middle button begins with this one.
	window.addEventListener("mousedown", (event) => event.button === 1 && isOver(event) && event.preventDefault(), true);
	window.addEventListener(
		"pointerdown",
		(event) => {
			if (event.button !== 1 || !isOver(event)) return;
			event.preventDefault();
			event.stopPropagation();
			from = { id: event.pointerId, x: event.clientX, y: event.clientY };
			document.body.classList.add("pulls-picture");
		},
		true,
	);
	window.addEventListener(
		"pointermove",
		(event) => {
			if (event.pointerId !== from?.id) return;
			event.stopPropagation();
			send({ kind: "pull", dx: event.clientX - from.x, dy: event.clientY - from.y });
			from.x = event.clientX;
			from.y = event.clientY;
		},
		true,
	);
	const end = (event) => {
		if (event.pointerId !== from?.id) return;
		from = null;
		document.body.classList.remove("pulls-picture");
	};
	window.addEventListener("pointerup", end, true);
	window.addEventListener("pointercancel", end, true);
}
