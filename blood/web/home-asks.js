// The menus and the questions of the first page (home.js).
import { lengthOf, shapeOf } from "./project-facts.js";
import { keptLine, removedList } from "./removed.js";
import { DAYS } from "./removed-lists.js";
import { sign } from "./signs.js";
import { say } from "./words.js";

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};

let closeMenu = null;

/**
 * Shows `items`, `{ label, sign, bad, does }` or null for a line between them, under an element or at a point `[x, y]`.
 * `from` gets the focus back; it is the element itself when there is one.
 */
export function showMenu(at, items, from = at) {
	const wasOpen = closeMenu?.from === from && !Array.isArray(at);
	closeMenu?.();
	// The same button again closes it.
	if (wasOpen) return;
	const menu = make("div", { id: "menu", role: "menu" });
	const close = (isBack = true) => {
		if (closeMenu !== close) return;
		closeMenu = null;
		menu.remove();
		from.ariaExpanded = null;
		removeEventListener("pointerdown", outside, true);
		removeEventListener("scroll", away, true);
		removeEventListener("blur", away);
		if (isBack) from.focus();
	};
	const outside = (event) => menu.contains(event.target) || from.contains?.(event.target) || close(false);
	const away = () => close(false);
	for (const item of items) {
		if (!item) {
			menu.append(make("hr"));
			continue;
		}
		const button = make("button", { type: "button", role: "menuitem", tabIndex: -1, className: item.bad ? "bad" : "" }, ...(item.sign ? [sign(item.sign)] : []), make("span", { textContent: item.label }));
		button.addEventListener("click", () => {
			close();
			item.does();
		});
		menu.append(button);
	}
	menu.addEventListener("keydown", (event) => {
		const all = [...menu.querySelectorAll("button")];
		const here = all.indexOf(document.activeElement);
		const to = { ArrowDown: (here + 1) % all.length, ArrowUp: (here + all.length - 1) % all.length, Home: 0, End: all.length - 1 }[event.key];
		if (to !== undefined) all[to].focus();
		else if (event.key === "Escape" || event.key === "Tab") close();
		else return;
		event.preventDefault();
	});
	menu.addEventListener("contextmenu", (event) => event.preventDefault());
	document.body.append(menu);
	const { width, height } = menu.getBoundingClientRect();
	const box = Array.isArray(at) ? { left: at[0], right: at[0] + width, bottom: at[1], top: at[1] } : at.getBoundingClientRect();
	// On the side of its button, inside the window.
	const left = box.left + width > innerWidth - 8 ? box.right - width : box.left;
	const top = box.bottom + 4 + height > innerHeight - 8 ? box.top - height - 4 : box.bottom + 4;
	menu.style.left = `${Math.max(8, Math.min(left, innerWidth - width - 8))}px`;
	menu.style.top = `${Math.max(8, top)}px`;
	from.ariaExpanded = "true";
	closeMenu = close;
	close.from = from;
	addEventListener("pointerdown", outside, true);
	addEventListener("scroll", away, true);
	addEventListener("blur", away);
	menu.querySelector("button").focus();
}

/** A window over the page with this title. It goes when it closes. */
export function ask(title, ...inside) {
	const heading = make("h2", { id: "asks-title", textContent: title });
	const dialog = make("dialog", { className: "asks" }, heading, ...inside);
	dialog.setAttribute("aria-labelledby", heading.id);
	dialog.addEventListener("click", (event) => event.target === dialog && dialog.close());
	dialog.addEventListener("close", () => dialog.remove());
	document.body.append(dialog);
	dialog.showModal();
	return dialog;
}

const button = (label, className, does) => {
	const made = make("button", { type: "button", className, textContent: label });
	made.addEventListener("click", does);
	return made;
};

/** Asks what a project is called from now on. */
export function askName(name, does) {
	const field = make("input", { type: "text", value: name, maxLength: 200, autocomplete: "off", spellcheck: false, ariaLabel: say("Name of the project", "Nama proyek") });
	const form = make("form", {}, field, make("footer", {}, button(say("Cancel", "Batal"), "plain", () => dialog.close()), make("button", { type: "submit", className: "main", textContent: say("Rename", "Ganti nama") })));
	const dialog = ask(say("Rename project", "Ganti nama proyek"), form);
	form.addEventListener("submit", (event) => {
		event.preventDefault();
		const to = field.value.trim();
		dialog.close();
		if (to && to !== name) does(to);
	});
	field.select();
}

/** Asks for the path of a folder, where this computer has no window to choose one. Answers "" when there was none. */
export const askFolder = (title) =>
	new Promise((done) => {
		const field = make("input", { type: "text", autocomplete: "off", spellcheck: false, ariaLabel: title });
		const form = make("form", {}, field, make("footer", {}, button(say("Cancel", "Batal"), "plain", () => dialog.close()), make("button", { type: "submit", className: "main", textContent: say("Open", "Buka") })));
		const dialog = ask(title, form);
		let path = "";
		form.addEventListener("submit", (event) => {
			event.preventDefault();
			path = field.value.trim();
			dialog.close();
		});
		dialog.addEventListener("close", () => done(path));
		field.focus();
	});

/** Asks whether these are to be deleted. */
export function askAway(names, does) {
	const title = names.length === 1 ? say(`Delete "${names[0]}"?`, `Hapus "${names[0]}"?`) : say(`Delete these ${names.length} projects?`, `Hapus ${names.length} proyek?`);
	const text = say(`You can put ${names.length === 1 ? "it" : "them"} back for ${DAYS} days, under Recently deleted. Your own files stay.`, `Masih bisa dikembalikan selama ${DAYS} hari, di Baru dihapus. File aslimu tetap ada.`);
	const stay = button(say("Cancel", "Batal"), "plain", () => dialog.close());
	const dialog = ask(title, make("p", { textContent: text }), make("footer", {}, stay, button(say("Delete", "Hapus"), "main bad", () => (dialog.close(), does()))));
	stay.focus();
}

/** Shows what was thrown away, until it is closed. `changed()` is called when something came back or went for good. */
export async function showRemoved(changed) {
	const why = make("p", { className: "why" });
	why.setAttribute("role", "status");
	const done = button(say("Done", "Selesai"), "main", () => dialog.close());
	const { element, show } = removedList({
		async changed() {
			why.textContent = "";
			await changed();
			if (element.hidden) dialog.close();
			else done.focus();
		},
		fails: (error) => (why.textContent = error.message),
	});
	await show();
	const dialog = ask(say("Recently deleted", "Baru dihapus"), element, why, make("footer", {}, done));
	element.querySelector("h3").textContent = keptLine();
	done.focus();
}

/** What is known of a project. */
export function showAbout({ id, name, seconds, width, height, made, changed }, dayOf) {
	const facts = [
		[say("Duration", "Durasi"), lengthOf(seconds ?? 0)],
		...(width > 0 && height > 0 ? [[say("Frame", "Bingkai"), `${shapeOf(width, height)}, ${width} × ${height}`]] : []),
		...(dayOf(made) ? [[say("Created", "Dibuat"), dayOf(made)]] : []),
		[say("Modified", "Diubah"), dayOf(changed)],
		[say("Folder", "Folder"), id],
	];
	const done = button(say("Done", "Selesai"), "main", () => dialog.close());
	const dialog = ask(name, make("dl", {}, ...facts.flatMap(([label, value]) => [make("dt", { textContent: label }), make("dd", { textContent: value })])), make("footer", {}, done));
	done.focus();
}
