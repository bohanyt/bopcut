// The lines of a menu that has signs: each with room for one before its words, lines between its parts, and groups that open
// beside it. `parts` come from the interface: "item", "line", and "group" with its lines up to "end".
import { sign } from "./signs.js";

const NOW = "now";
const make = (tag, props = {}) => Object.assign(document.createElement(tag), props);

/** Whether these parts are for this file. */
export const isDrawn = (parts) => parts.some(({ kind }) => kind === "item");

/** How long the pointer rests on a line before the group there opens, and another shuts. */
const RESTS = 90;

/** Fills `menu`. Presses go to who listens on the menu; the lines of an open group are in it too. */
export function drawMenu(menu, parts) {
	let into = menu;
	const found = [];
	for (const part of parts) {
		if (part.kind === "end") into = menu;
		else if (part.kind === "line") found.push([into, make("hr")]);
		else if (part.kind === "group") {
			const button = lineOf(part);
			button.ariaHasPopup = "menu";
			button.ariaExpanded = "false";
			button.ariaKeyShortcuts = null;
			button.append(make("span", { className: "side", ariaHidden: "true" }));
			button.lastChild.append(sign("right"));
			const beside = make("div", { className: "beside", role: "menu", ariaLabel: part.label, hidden: true });
			found.push([menu, button], [menu, beside]);
			into = beside;
		} else found.push([into, lineOf(part)]);
	}
	menu.replaceChildren();
	for (const [where, element] of found) where.append(element);
}

function lineOf({ key, label, side, on, sign: drawn }) {
	const button = make("button", { type: "button", role: "menuitem" });
	button.dataset.key = key;
	button.append(make("span", { className: "drawn", ariaHidden: "true" }), make("span", { className: "label", textContent: label }));
	const picture = drawn && sign(drawn);
	if (picture) button.firstChild.append(picture);
	if (!on) button.ariaDisabled = "true";
	if (side === NOW) {
		button.append(make("span", { className: "side", ariaHidden: "true" }));
		button.lastChild.append(sign("check"));
		button.ariaCurrent = "true";
	} else if (side) {
		button.append(make("span", { className: "side", ariaHidden: "true", textContent: side }));
		button.ariaKeyShortcuts = side;
	}
	return button;
}

const isGroup = (button) => button?.ariaHasPopup === "menu";

/** Opens the group of `button` beside it, or shuts the open one when there is none. */
export function openGroup(menu, button) {
	for (const one of menu.querySelectorAll(":scope > .beside:not([hidden])")) {
		if (one.previousElementSibling === button) return one;
		one.hidden = true;
		one.previousElementSibling.ariaExpanded = "false";
	}
	// The pointer rested on a line of a menu that is another one by now.
	if (!isGroup(button) || button.parentNode !== menu) return null;
	const beside = button.nextElementSibling;
	button.ariaExpanded = "true";
	beside.hidden = false;
	const [line, around] = [button.getBoundingClientRect(), menu.getBoundingClientRect()];
	const right = around.right - 2;
	const left = right + beside.offsetWidth <= innerWidth ? right : Math.max(0, around.left - beside.offsetWidth + 2);
	beside.style.left = `${left}px`;
	beside.style.top = `${Math.max(0, Math.min(line.top - 5, innerHeight - beside.offsetHeight))}px`;
	return beside;
}

/** The pointer and the arrow keys open and shut the groups of `menu`. Answers whether it took a key. */
export function besideMenu(menu) {
	let timer = null;
	menu.addEventListener("pointerover", (event) => {
		if (event.pointerType === "touch") return;
		const button = event.target.closest("button");
		clearTimeout(timer);
		if (!button || button.parentNode !== menu) return;
		timer = setTimeout(() => openGroup(menu, button), RESTS);
	});
	return {
		isGroup,
		/** The lines the arrow keys walk through: those of the open group while the focus is in it. */
		lines: () => [...(document.activeElement?.closest?.("#menu .beside") ?? menu).children].filter((one) => one.tagName === "BUTTON"),
		press: (button) => openGroup(menu, button),
		key(key) {
			const at = document.activeElement;
			if (key === "ArrowRight" && isGroup(at)) openGroup(menu, at)?.querySelector("button")?.focus();
			else if ((key === "ArrowLeft" || key === "Escape") && at?.closest(".beside")) {
				const line = at.closest(".beside").previousElementSibling;
				openGroup(menu, null);
				line.focus();
			} else return false;
			return true;
		},
	};
}
