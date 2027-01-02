// What lies over the whole editor: the list of shortcuts and the page of projects. The interface says
// what is in them (`Laid.shortcuts`, `Laid.projects`); the page builds them as dialogs, hears the key a
// tool is to get, asks for a project file and keeps the list of the projects this browser opened.
import { projectText, send, wake } from "./bridge.js";
import { keyText } from "./keys.js";
import { projectLine, serverProjects } from "./project-list.js";
import { keptHere, openProjectFile } from "./projects.js";
import { sign } from "./signs.js";

/** Where the browser keeps the projects it opened, and how many. */
const RECENT = "editor.recent";
const MOST_RECENT = 8;

const press = (part, key) => send({ kind: "press", part, key });

function make(tag, properties = {}) {
	return Object.assign(document.createElement(tag), properties);
}

/** A button with a drawing. Its name is set when the words are known. */
function signed(drawn, key) {
	const button = make("button", { type: "button", className: "signed" });
	button.dataset.key = key;
	button.append(sign(drawn));
	return button;
}

function name(button, text) {
	if (button.ariaLabel !== text) button.ariaLabel = text;
}

/** A dialog with a title and a button that closes it. `part` is its name in a press. */
function sheet(id, part) {
	const dialog = make("dialog", { id });
	const title = make("h2", { id: `${id}-title` });
	const close = signed("close", "close");
	const head = make("header");
	head.append(title, close);
	dialog.append(head);
	dialog.setAttribute("aria-labelledby", title.id);
	document.body.append(dialog);
	let shown = false;
	// Escape.
	dialog.addEventListener("cancel", (event) => {
		event.preventDefault();
		press(part, "close");
	});
	// The browser closed it over that: the interface hears of it.
	dialog.addEventListener("close", () => {
		if (!shown) return;
		shown = false;
		press(part, "close");
		press(part, "close");
	});
	// A press beside it.
	dialog.addEventListener("pointerdown", (event) => {
		const { left, right, top, bottom } = dialog.getBoundingClientRect();
		const { clientX: x, clientY: y } = event;
		if (x < left || x >= right || y < top || y >= bottom) press(part, "close");
	});
	dialog.addEventListener("click", (event) => {
		const button = event.target.closest("button");
		if (!button?.dataset.key || button.ariaDisabled === "true") return;
		press(part, button.dataset.key);
	});
	return {
		dialog,
		title,
		close,
		/** Opens or closes it. The keys go back to `surface`. */
		open(open, surface) {
			if (open === shown) return;
			shown = open;
			if (open) dialog.showModal();
			else {
				dialog.close();
				surface.focus({ preventScroll: true });
				setTimeout(wake);
			}
		},
	};
}

/** The list of shortcuts: every tool with its keys. A press on the keys waits for the new one. */
function keysList(surface) {
	const { dialog, title, close, open } = sheet("keys", "keys");
	const list = make("div", { className: "list" });
	const note = make("p", { className: "text note" });
	note.setAttribute("role", "status");
	const all = make("button", { type: "button" });
	all.dataset.key = "all";
	all.append(make("span", { className: "label" }));
	const foot = make("footer");
	foot.append(note, all);
	dialog.append(list, foot);
	let waits = false;
	let swallow = false;

	// While a tool waits, the next key is its new one. Escape stops the waiting.
	dialog.addEventListener(
		"keydown",
		(event) => {
			if (!waits || event.isComposing || event.key === "Escape") return;
			event.preventDefault();
			event.stopPropagation();
			swallow = true;
			const key = keyText(event);
			if (key) send({ kind: "key", key });
		},
		true,
	);
	// So that Space, given as a key, does not press the button it was given on.
	dialog.addEventListener(
		"keyup",
		(event) => {
			if (swallow) event.preventDefault();
			swallow = false;
		},
		true,
	);

	return ({ shortcuts: rows, shortcut_words: words }) => {
		if (!rows.length) {
			waits = false;
			open(false, surface);
			return;
		}
		const [head, ...tools] = rows;
		const [change, reset, resetAll, closes, none] = words;
		if (title.textContent !== head.name) title.textContent = head.name;
		name(close, closes);
		close.dataset.tip = closes;
		waits = tools.some((row) => row.waits);
		const says = waits ? "" : head.keys;
		if (note.textContent !== says) note.textContent = says;
		if (all.firstChild.textContent !== resetAll)
			all.firstChild.textContent = resetAll;
		all.ariaDisabled = head.own ? null : "true";
		const shape = tools.map((row) => row.tool).join();
		if (list.dataset.shape !== shape) {
			list.dataset.shape = shape;
			list.replaceChildren(
				...tools.map(({ tool }) => {
					const row = make("div", { className: "row" });
					const key = make("button", { type: "button", className: "key" });
					key.dataset.key = `change ${tool}`;
					key.append(make("span", { className: "label" }));
					row.append(
						make("span", { className: "text" }),
						key,
						signed("off", `off ${tool}`),
						signed("reset", `reset ${tool}`),
					);
					return row;
				}),
			);
		}
		tools.forEach((row, i) => {
			const [words, key, off, back] = list.children[i].children;
			if (words.textContent !== row.name) words.textContent = row.name;
			const shown = row.waits ? head.keys : row.keys || none;
			if (key.firstChild.textContent !== shown) key.firstChild.textContent = shown;
			key.className = row.waits ? "key waits" : row.keys ? "key" : "key none";
			name(key, `${change}: ${row.name}, ${row.keys || none}`);
			name(off, `${none}: ${row.name}`);
			name(back, `${reset}: ${row.name}`);
			off.dataset.tip = none;
			back.dataset.tip = reset;
			// Their room stays, so that the keys stand in one column.
			off.style.visibility = row.keys ? "" : "hidden";
			back.style.visibility = row.own ? "" : "hidden";
		});
		open(true, surface);
	};
}

/** The projects this browser opened from a server, newest first: `{ name, address }`. */
function recent() {
	try {
		const list = JSON.parse(localStorage.getItem(RECENT) ?? "[]");
		return Array.isArray(list) ? list.filter((one) => one?.address) : [];
	} catch {
		return [];
	}
}

/** Notes that the project at this page's address was opened, for the page of projects. */
export function rememberProject() {
	const text = projectText();
	if (!text || !location.search) return;
	const address = location.search;
	const title = JSON.parse(text).metadata?.name || address;
	const list = recent().filter((one) => one.address !== address);
	list.unshift({ name: title, address });
	try {
		localStorage.setItem(RECENT, JSON.stringify(list.slice(0, MOST_RECENT)));
	} catch {
		// No storage: the list stays as it is.
	}
}

/** Asks the person for a project file and opens it in place of the open project. */
function askForFile() {
	const input = make("input", { type: "file", accept: ".json,.bopcut,application/json" });
	input.addEventListener("change", async () => {
		const [file] = input.files;
		if (file && (await openProjectFile(file))) press("projects", "close");
	});
	input.click();
}

/** The page of projects: a new one, one from a file, and those of the server, or else those this browser opened before. */
function projectsPage(surface) {
	const { dialog, title, close, open } = sheet("projects", "projects");
	const start = make("div", { className: "start" });
	const heading = make("h3", { className: "text quiet" });
	const list = make("ul");
	const none = make("p", { className: "text quiet" });
	const hint = make("p", { className: "text quiet" });
	dialog.append(start, heading, list, none, hint);
	/** What the server has: asked each time the page opens. */
	let there = null;
	/** Where the projects of a page without a server are, in words. */
	let where = "";
	let asked = false;
	let wrong = "";
	let shown = [];
	const ask = async () => {
		there = await serverProjects();
		where = (await keptHere()?.words()) ?? "";
		if (shown.length) show({ projects: shown });
	};
	const fromServer = () =>
		there.map((one) =>
			projectLine(one, {
				gone: ask,
				opened: () => press("projects", "close"),
				fails(why) {
					wrong = why;
					show({ projects: shown });
				},
			}),
		);
	const opened = () =>
		recent().map(({ name: words, address }) => {
			const line = make("li");
			line.append(make("a", { href: address, className: "label", textContent: words }));
			return line;
		});
	/** The lines stay as they are until there are others: a question in one of them waits for its answer. */
	let listed = null;

	const show = ({ projects: parts }) => {
		shown = parts;
		if (!parts.length) {
			asked = false;
			listed = null;
			wrong = "";
			open(false, surface);
			return;
		}
		const say = (key) => parts.find((part) => part.key === key)?.label ?? "";
		if (title.textContent !== say("title")) title.textContent = say("title");
		name(close, say("close"));
		close.dataset.tip = say("close");
		if (start.children.length !== 2)
			start.replaceChildren(
				...["new", "file"].map((key) => {
					const button = make("button", { type: "button" });
					button.dataset.key = key;
					button.append(make("span", { className: "label" }));
					return button;
				}),
			);
		for (const button of start.children) {
			const words = say(button.dataset.key);
			if (button.firstChild.textContent !== words)
				button.firstChild.textContent = words;
		}
		if (!asked) {
			asked = true;
			ask();
		}
		const now = there ?? recent();
		if (listed !== JSON.stringify(now)) {
			listed = JSON.stringify(now);
			list.replaceChildren(...(there ? fromServer() : opened()));
		}
		heading.textContent = say("recent");
		heading.hidden = !now.length;
		list.hidden = !now.length;
		none.textContent = say("none");
		none.hidden = now.length > 0;
		hint.textContent = wrong || where || say("hint");
		open(true, surface);
	};
	return show;
}

/** `does` has what else a command of the interface starts in the page, by its name. */
export function showOverlays(surface, does) {
	const showKeys = keysList(surface);
	const showProjects = projectsPage(surface);
	let acted = null;
	return (laid) => {
		showKeys(laid);
		showProjects(laid);
		// Something only the page can do. A window that starts again asks for nothing.
		if (acted !== null && laid.acted > acted) {
			if (laid.act === "file") askForFile();
			else if (laid.act === "new") window.open(`${location.pathname}?lang=${document.documentElement.lang}`, "_blank");
			else {
				const [what, ...how] = laid.act.split(" ");
				does[what]?.(...how);
			}
		}
		does.begun(acted === null || laid.acted < acted);
		acted = laid.acted;
	};
}
