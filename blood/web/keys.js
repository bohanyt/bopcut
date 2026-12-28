// Keys the host does not pass on: those with Ctrl or Alt, Delete, the arrows, and the letters that do
// something alone on keyboards without Latin letters. In a text field all but saving are the browser's
// own work.
import { CTRL, inject, ready, SHIFT } from "./bridge.js";
import { EV } from "./ui/abi.js";

const DELETE = 63272;
const ARROWS = { ArrowUp: 63232, ArrowDown: 63233, ArrowLeft: 63234, ArrowRight: 63235 };
/** Alt, as the wire has it. */
const ALT = 4;
const code = (letter) => letter.charCodeAt(0);
/**
 * Letters that do something alone, those that also do something with Shift, and those that do something
 * with Ctrl (`declare_keys` in editor/view.blood).
 */
const ALONE = "smqwio";
const WITH_SHIFT = "qm";
const WITH_CTRL = "xcvdg";
/** Where the arrows move among the lines of a list. */
const LISTS = "#menu, #dialog";

export function passKeys() {
	window.addEventListener(
		"keydown",
		(event) => {
			if (event.isComposing || !ready()) return;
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
	const shift = event.shiftKey ? SHIFT : 0;
	const held = event.ctrlKey || event.metaKey;
	const arrow = ARROWS[event.key];
	if (event.altKey) {
		// Alt with an arrow moves the selected clips. The browser would go back a page.
		const sideways = event.key === "ArrowLeft" || event.key === "ArrowRight";
		return sideways && !held ? { code: arrow, mods: ALT | shift } : null;
	}
	// A MacBook has no Delete key.
	if (event.key === "Delete" || event.key === "Backspace")
		return { code: DELETE, mods: shift, once: true };
	// Up and Down go from cut to cut, but not inside a list of the page.
	if (arrow && !held && !shift)
		return event.key === "ArrowUp" || event.key === "ArrowDown"
			? event.target.closest?.(LISTS)
				? null
				: { code: arrow, mods: 0 }
			: null;
	const letter = letterOf(event);
	if (!held) {
		// The host passes a Latin letter on by itself.
		const passed = letter === event.key.toLowerCase();
		if (!letter || passed || !ALONE.includes(letter)) return null;
		if (shift && !WITH_SHIFT.includes(letter)) return null;
		return { code: code(letter), mods: shift, once: true };
	}
	const mods = CTRL | shift;
	if (letter === "m" && shift) return { code: code("m"), mods, once: true };
	switch (letter) {
		case "z":
			return { code: code("z"), mods };
		case "y":
			return { code: code("z"), mods: CTRL | SHIFT };
		case "s":
			return { code: code("s"), mods: CTRL, once: true, everywhere: true };
	}
	// Ctrl+Shift+C and the like stay the browser's.
	if (
		letter &&
		WITH_CTRL.includes(letter) &&
		(letter === "g" || !event.shiftKey)
	)
		return { code: code(letter), mods, once: letter !== "v" };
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
