// Keys the host does not pass on: undo, redo, save and Delete, and S on keyboards without Latin
// letters. In a text field undo and Delete are the browser's own work.
import { inject, ready } from "./bridge.js";
import { EV } from "./toolkit/abi.js";

const CTRL = 1;
const SHIFT = 2;
const DELETE = 63272;
const code = (letter) => letter.charCodeAt(0);

export function passKeys() {
	window.addEventListener(
		"keydown",
		(event) => {
			if (event.altKey || event.isComposing || !ready()) return;
			const key = keyOf(event);
			if (!key) return;
			const typing = event.target instanceof HTMLInputElement;
			if (typing && !key.everywhere) return;
			event.preventDefault();
			if (event.repeat && key.once) return;
			inject(EV.key, key.mods, key.code, 0);
		},
		true,
	);
}

function keyOf(event) {
	// A MacBook has no Delete key.
	if (event.key === "Delete" || event.key === "Backspace")
		return { code: DELETE, mods: 0, once: true };
	const letter = letterOf(event);
	if (!event.ctrlKey && !event.metaKey) {
		const passed = letter === event.key.toLowerCase();
		return letter === "s" && !event.shiftKey && !passed
			? { code: code("s"), mods: 0, once: true }
			: null;
	}
	const mods = event.shiftKey ? CTRL | SHIFT : CTRL;
	switch (letter) {
		case "z":
			return { code: code("z"), mods };
		case "y":
			return { code: code("z"), mods: CTRL | SHIFT };
		case "s":
			return { code: code("s"), mods: CTRL, once: true, everywhere: true };
	}
	return null;
}

/**
 * The Latin letter of a key. Russian, Greek, Arabic and other keyboards give their own letter; then it
 * is the one that is in that place on an English keyboard.
 */
function letterOf({ key, code }) {
	if (/^[a-z]$/i.test(key)) return key.toLowerCase();
	// Not a letter at all, such as "Enter" or "1".
	if (!/^\p{L}$/u.test(key)) return "";
	return /^Key([A-Z])$/.exec(code)?.[1].toLowerCase() ?? "";
}
