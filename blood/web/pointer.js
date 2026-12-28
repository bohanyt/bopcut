// Right clicks. The host passes on only the left button. The menu itself is drawn by the interface.
import { inject, ready } from "./bridge.js";
import { EV } from "./toolkit/abi.js";

const RIGHT_BUTTON = 1 << 16;

export function positionIn(surface, event) {
	const box = surface.getBoundingClientRect();
	return [event.clientX - box.left, event.clientY - box.top];
}

export function passRightClicks(surface) {
	surface.addEventListener("contextmenu", (event) => {
		// A text field keeps the browser's own menu.
		if (event.target instanceof HTMLInputElement || !ready()) return;
		event.preventDefault();
		// The wire has positions in sixteenths of a point.
		const [x, y] = positionIn(surface, event).map((v) => Math.round(v * 16));
		inject(EV.down, RIGHT_BUTTON, x, y);
		inject(EV.up, RIGHT_BUTTON, x, y);
	});
}
