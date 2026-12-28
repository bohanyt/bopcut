// Keys the host does not pass on: undo, redo and Delete. In a text field the browser's own work.
import { inject, ready } from "./bridge.js";
import { EV } from "./toolkit/abi.js";

const CTRL = 1;
const SHIFT = 2;
const DELETE = 63272;
const Z = 122;

export function passKeys() {
	window.addEventListener(
		"keydown",
		(event) => {
			if (event.target instanceof HTMLInputElement || event.altKey || !ready())
				return;
			const key = keyOf(event);
			if (!key) return;
			event.preventDefault();
			if (!(event.repeat && key.code === DELETE))
				inject(EV.key, key.mods, key.code, 0);
		},
		true,
	);
}

function keyOf(event) {
	const letter = event.key.toLowerCase();
	if (event.ctrlKey || event.metaKey) {
		if (letter === "z")
			return { code: Z, mods: event.shiftKey ? CTRL | SHIFT : CTRL };
		if (letter === "y") return { code: Z, mods: CTRL | SHIFT };
		return null;
	}
	return event.key === "Delete" ? { code: DELETE, mods: 0 } : null;
}
