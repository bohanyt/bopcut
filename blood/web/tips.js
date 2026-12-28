// Tips: the name of what the pointer rests on or the keyboard is at, where the canvas shows no
// name or only a part of it (a button with only a sign, a clip too narrow for its name). The words
// are the name the interface gives the control, so a screen reader has them already.
import { hostFrame, onFrame } from "./bridge.js";
import { ROLE } from "./host/abi.js";
import { positionIn } from "./pointer.js";

/** The pointer rests this long before a tip shows, in milliseconds. */
const REST = 600;
/** Between a control and its tip, and between a tip and the edge of the window, in points. */
const GAP = 6;

/** The button of the last frame at a point of the surface: the smallest one, as they lie in each other. */
function buttonAt(x, y) {
	let found = null;
	for (const control of hostFrame()?.frame.controls ?? []) {
		if (control.role !== ROLE.button || control.overlay || !control.name)
			continue;
		const [left, top, width, height] = control.rect;
		if (x < left || y < top || x >= left + width || y >= top + height) continue;
		if (!found || width * height < found.rect[2] * found.rect[3])
			found = control;
	}
	return found;
}

/** Whether the canvas shows all of a name in this box: some text, and none that was cut. */
function saysItself([left, top, width, height]) {
	const inside = (hostFrame()?.frame.runs ?? []).filter((run) => {
		if (run.page || !run.text.trim()) return false;
		const x = run.x + run.w / 2;
		const y = run.y + run.h / 2;
		return x >= left && y >= top && x < left + width && y < top + height;
	});
	return inside.length > 0 && !inside.some((run) => run.text.endsWith("…"));
}

export function showTips(surface) {
	const tip = document.createElement("div");
	tip.id = "tip";
	tip.hidden = true;
	// The control says the same words as its name.
	tip.setAttribute("aria-hidden", "true");
	surface.after(tip);
	let timer = 0;
	/** What the tip is for, and where the pointer was: null for the keyboard. */
	let shown = null;

	function hide() {
		clearTimeout(timer);
		shown = null;
		tip.hidden = true;
	}

	function show(control, at) {
		if (!control || saysItself(control.rect)) return;
		shown = { id: control.id, name: control.name, at };
		tip.textContent = control.name;
		tip.hidden = false;
		const box = surface.getBoundingClientRect();
		const [left, top, width, height] = control.rect;
		const middle = box.left + (at ? at[0] : left + width / 2);
		const most = window.innerWidth - tip.offsetWidth - GAP;
		const x = Math.max(GAP, Math.min(middle - tip.offsetWidth / 2, most));
		const under = box.top + top + height + GAP;
		const fits = under + tip.offsetHeight + GAP <= window.innerHeight;
		const y = fits ? under : box.top + top - GAP - tip.offsetHeight;
		tip.style.left = `${Math.round(x)}px`;
		tip.style.top = `${Math.round(y)}px`;
	}

	surface.addEventListener("pointermove", (event) => {
		hide();
		if (event.pointerType === "touch" || event.buttons) return;
		const at = positionIn(surface, event);
		timer = setTimeout(() => show(buttonAt(...at), at), REST);
	});
	for (const kind of ["pointerdown", "pointerleave", "wheel"])
		surface.addEventListener(kind, hide, { capture: true, passive: true });
	window.addEventListener("keydown", hide, true);
	window.addEventListener("blur", hide);
	// With the keyboard the tip is there at once, and goes with the focus.
	surface.addEventListener("focusin", ({ target }) => {
		if (!(target instanceof HTMLButtonElement)) return;
		if (!target.matches(":focus-visible")) return;
		const box = surface.getBoundingClientRect();
		const place = target.getBoundingClientRect();
		const x = place.left + place.width / 2 - box.left;
		const y = place.top + place.height / 2 - box.top;
		const control = buttonAt(x, y);
		if (control?.name === target.ariaLabel) show(control, null);
	});
	surface.addEventListener("focusout", hide);
	// What it is for went away or changed under it.
	onFrame(() => {
		if (!shown) return;
		const { id, name, at } = shown;
		const now = at
			? buttonAt(...at)
			: hostFrame()?.frame.controls.find((control) => control.id === id);
		if (now?.id !== id || now.name !== name) hide();
	});
}
