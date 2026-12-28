// The toolbar, a menu and a dialog as elements of the page. The interface says what is in them, as
// lists of parts (`Laid` in editor/parts.blood); the page builds, lays out and draws them, and
// answers with a press or with what was typed. So the browser gives them what it gives every page:
// text in any writing, the order of Tab, names and states for a screen reader, typing with an input
// method, and a dialog that keeps the rest of the page out of reach.
//
// Used with `?chrome=page`. Without it the toolkit lays the same lists out as boxes.
import { chrome, inject, onFrame, send, wake } from "./bridge.js";
import { EV } from "./host/abi.js";

/** `BAR_SLOT` in editor/parts.blood. */
const BAR_SLOT = 2;
const SHIFT = 2;

export function showPageChrome(surface) {
	const bar = make("div", { id: "bar", role: "toolbar", ariaLabel: "Tools" });
	const shade = make("div", { id: "menu-shade", hidden: true });
	const menu = make("div", { id: "menu", role: "menu", hidden: true });
	const dialog = make("dialog", { id: "dialog" });
	dialog.setAttribute("aria-labelledby", "dialog-title");
	bar.hidden = true;
	// Before the surface: Tab reaches the toolbar first, as it is above the timeline.
	surface.before(bar);
	surface.after(shade, menu, dialog);

	const showBar = toolbar(bar, surface);
	const showMenu = popup(menu, shade, surface);
	const showDialog = modal(dialog);
	let seen = -1;
	onFrame(({ state, surfaces }) => {
		place(bar, surface, surfaces.find((slot) => slot.slotId === BAR_SLOT));
		if (state.chrome === seen) return;
		seen = state.chrome;
		const laid = chrome();
		if (!laid) return;
		setLook(laid.look);
		showBar(laid.bar);
		showMenu(laid);
		showDialog(laid);
	});
}

const press = (part, key) => send({ kind: "press", part, key });
const isOff = (button) => button.ariaDisabled === "true" || button.disabled;

function make(tag, properties = {}) {
	return Object.assign(document.createElement(tag), properties);
}

/** The values of the theme, for chrome.css. */
function setLook(look) {
	const root = document.documentElement.style;
	for (const { name, kind, value } of look) {
		const text =
			kind === "color"
				? `#${value.toString(16).padStart(6, "0")}`
				: kind === "length"
					? `${value}px`
					: String(value);
		if (root.getPropertyValue(`--${name}`) !== text)
			root.setProperty(`--${name}`, text);
	}
}

/** Moves the toolbar to the room the interface keeps free for it. */
function place(bar, surface, slot) {
	bar.hidden = !slot?.visible;
	if (bar.hidden) return;
	const wanted = String(slot.rect);
	if (bar.dataset.at === wanted) return;
	bar.dataset.at = wanted;
	const box = surface.getBoundingClientRect();
	const [x, y, w, h] = slot.rect;
	Object.assign(bar.style, {
		left: `${box.left + x}px`,
		top: `${box.top + y}px`,
		width: `${w}px`,
		height: `${h}px`,
	});
}

/** A button or text for one part. `side` is the key that does the same. */
function build({ kind, side }) {
	if (kind === "space") return make("span", { className: "space" });
	if (kind === "text") return make("span", { className: "text" });
	const button = make("button", { type: "button" });
	button.append(make("span", { className: "label" }));
	if (side) {
		button.append(make("span", { className: "side", ariaHidden: "true" }));
		button.ariaKeyShortcuts = side;
	}
	return button;
}

/** Makes `box` show `parts`. Elements stay as long as their kinds and keys do, so the focus stays. */
function fill(box, parts, role) {
	const shape = parts.map(({ kind, key, side }) => `${kind}/${key}/${!side}`);
	if (box.dataset.shape !== String(shape)) {
		box.dataset.shape = shape;
		box.replaceChildren(
			...parts.map((part) => {
				const element = build(part);
				element.dataset.key = part.key;
				if (role && part.kind === "button") element.role = role;
				return element;
			}),
		);
	}
	parts.forEach(({ kind, label, side, on }, i) => {
		const element = box.children[i];
		const text = kind === "button" ? element.firstChild : element;
		if (text.textContent !== label) text.textContent = label;
		if (kind !== "button") return;
		if (side && element.lastChild.textContent !== side)
			element.lastChild.textContent = side;
		// Not `disabled`: the focus would fall off a button that switches off under it.
		const off = on ? null : "true";
		if (element.ariaDisabled !== off) element.ariaDisabled = off;
	});
}

/** Among `buttons`, the one `by` steps from the one in focus, around the ends. */
function step(buttons, by) {
	const at = buttons.indexOf(document.activeElement);
	return buttons[(at + by + buttons.length) % buttons.length];
}

function toolbar(bar, surface) {
	bar.addEventListener("click", (event) => {
		const button = event.target.closest("button");
		if (!button || isOff(button)) return;
		press("bar", button.dataset.key);
		// A press with the pointer leaves the keys with the timeline.
		if (event.detail > 0) surface.focus({ preventScroll: true });
	});
	bar.addEventListener("keydown", (event) => {
		if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented)
			return;
		const buttons = [...bar.querySelectorAll("button")];
		const { key } = event;
		if (key === "ArrowRight" || key === "ArrowLeft") {
			event.preventDefault();
			step(buttons, key === "ArrowRight" ? 1 : -1)?.focus();
		} else if (key === "Escape" || (key.length === 1 && key !== " ")) {
			// The keys of the editor work from here too.
			event.preventDefault();
			const code = key === "Escape" ? 27 : key.codePointAt(0);
			if (!event.repeat) inject(EV.key, event.shiftKey ? SHIFT : 0, code, 0);
		}
	});
	return (parts) => fill(bar, parts, null);
}

function popup(menu, shade, surface) {
	let open = "";
	let back = null;
	const close = () => press("menu", "close");
	const items = () => [...menu.querySelectorAll("button")];

	shade.addEventListener("pointerdown", (event) => {
		event.preventDefault();
		close();
	});
	shade.addEventListener("contextmenu", (event) => event.preventDefault());
	menu.addEventListener("contextmenu", (event) => event.preventDefault());
	menu.addEventListener("click", (event) => {
		const button = event.target.closest("button");
		if (button && !isOff(button)) press("menu", button.dataset.key);
	});
	menu.addEventListener("keydown", (event) => {
		const { key } = event;
		const all = items();
		if (key === "Escape" || key === "Tab") close();
		else if (key === "ArrowDown") step(all, 1)?.focus();
		else if (key === "ArrowUp") step(all, -1)?.focus();
		else if (key === "Home") all[0]?.focus();
		else if (key === "End") all.at(-1)?.focus();
		else return;
		event.preventDefault();
	});

	return ({ menu: parts, about, x, y }) => {
		const wanted = parts.length ? JSON.stringify([parts, about, x, y]) : "";
		if (wanted === open) return;
		const wasOpen = open !== "";
		open = wanted;
		if (!parts.length) {
			const inside = menu.contains(document.activeElement);
			menu.hidden = true;
			shade.hidden = true;
			menu.dataset.shape = "";
			menu.replaceChildren();
			// The keys go back to where they were.
			if (inside) {
				(back?.isConnected ? back : surface).focus({ preventScroll: true });
				// A command may have asked for the focus, which the host only gives from the surface.
				setTimeout(wake);
			}
			back = null;
			return;
		}
		if (!wasOpen) back = document.activeElement;
		menu.ariaLabel = about;
		fill(menu, parts, "menuitem");
		menu.hidden = false;
		shade.hidden = false;
		// Inside the window, as near to the press as it fits.
		const box = surface.getBoundingClientRect();
		const left = Math.min(box.left + x, innerWidth - menu.offsetWidth);
		const top = Math.min(box.top + y, innerHeight - menu.offsetHeight);
		menu.style.left = `${Math.max(0, left)}px`;
		menu.style.top = `${Math.max(0, top)}px`;
		if (!menu.contains(document.activeElement))
			(items().find((item) => !isOff(item)) ?? menu).focus({
				preventScroll: true,
			});
	};
}

function modal(dialog) {
	const form = make("form", { method: "dialog" });
	const title = make("h2", { id: "dialog-title" });
	const fields = make("div", { className: "fields" });
	const buttons = make("div", { className: "buttons" });
	form.append(title, fields, buttons);
	dialog.append(form);

	// Enter in a field, when the button that does it is on.
	form.addEventListener("submit", (event) => {
		event.preventDefault();
		press("dialog", "done");
	});
	// Escape.
	dialog.addEventListener("cancel", (event) => {
		event.preventDefault();
		press("dialog", "close");
	});
	// A press beside it.
	dialog.addEventListener("pointerdown", (event) => {
		const { left, right, top, bottom } = dialog.getBoundingClientRect();
		const { clientX: x, clientY: y } = event;
		if (x < left || x >= right || y < top || y >= bottom)
			press("dialog", "close");
	});
	buttons.addEventListener("click", (event) => {
		const button = event.target.closest("button");
		if (!button || button.type === "submit") return;
		press("dialog", button.dataset.key);
	});
	fields.addEventListener("input", ({ target }) => {
		send({ kind: "typed", key: target.dataset.key, text: target.value });
	});

	return ({ dialog: parts, title: text }) => {
		if (!parts.length) {
			if (dialog.open) {
				dialog.close();
				setTimeout(wake);
			}
			fields.replaceChildren();
			return;
		}
		if (title.textContent !== text) title.textContent = text;
		const typed = parts.filter((part) => part.kind === "field");
		if (fields.children.length !== typed.length)
			fields.replaceChildren(
				...typed.map(({ key, label }) => {
					const input = make("input", { ariaLabel: label, dir: "auto" });
					input.dataset.key = key;
					input.autocomplete = "off";
					input.spellcheck = false;
					return input;
				}),
			);
		typed.forEach(({ side }, i) => {
			const input = fields.children[i];
			// What is being typed is the page's: the interface only hears of it.
			if (document.activeElement !== input && input.value !== side)
				input.value = side;
		});
		const pressed = parts.filter((part) => part.kind === "button");
		if (buttons.children.length !== pressed.length)
			buttons.replaceChildren(
				...pressed.map(({ key }) => {
					const button = make("button", {
						type: key === "done" ? "submit" : "button",
					});
					button.dataset.key = key;
					return button;
				}),
			);
		pressed.forEach(({ label, on }, i) => {
			const button = buttons.children[i];
			if (button.textContent !== label) button.textContent = label;
			// Really off: Enter in the field then does nothing either.
			if (button.disabled === on) button.disabled = !on;
		});
		if (dialog.open) return;
		dialog.showModal();
		fields.firstChild?.focus();
		fields.firstChild?.select();
	};
}
