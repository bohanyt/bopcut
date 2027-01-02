// The keys of the tools, as the person's list of shortcuts has them (`Laid.keys`, shell/keys.blood). The
// host passes a plain letter or sign on by itself; this passes on the rest: keys with Ctrl or Alt, keys
// with a name, signs with Shift, and letters of keyboards without Latin letters. In a text field all but
// saving are the browser's own work.
import { ALT, CTRL, inject, ready, send, SHIFT, tell } from "./bridge.js";
import { pasteKey } from "./links.js";
import { keyQuick } from "./quick.js";
import { EV } from "./ui/abi.js";

/** What a key with a name is called in a shortcut, and its code on the wire (ui/window/core.blood). */
const NAMES = {
	" ": "space",
	Delete: "delete",
	Backspace: "backspace",
	Insert: "insert",
	Home: "home",
	End: "end",
	PageUp: "pageup",
	PageDown: "pagedown",
	ArrowLeft: "left",
	ArrowRight: "right",
	ArrowUp: "up",
	ArrowDown: "down",
	Tab: "tab",
	Enter: "enter",
	Escape: "escape",
};
const CODES = {
	tab: 9,
	enter: 13,
	escape: 27,
	space: 32,
	backspace: 127,
	up: 63232,
	down: 63233,
	left: 63234,
	right: 63235,
	insert: 63271,
	delete: 63272,
	home: 63273,
	end: 63275,
	pageup: 63276,
	pagedown: 63277,
};
const F1 = 63236;
/** The sign on a key of an English keyboard, for a key held with Shift. */
const SIGNS = {
	Minus: "-",
	Equal: "=",
	BracketLeft: "[",
	BracketRight: "]",
	Backslash: "\\",
	Semicolon: ";",
	Quote: "'",
	Comma: ",",
	Period: ".",
	Slash: "/",
	Backquote: "`",
};
/** Tools a held key does again and again. */
const AGAIN = new Set([
	"undo",
	"redo",
	"paste",
	"nudge-back",
	"nudge-on",
	"nudge-far-back",
	"nudge-far-on",
	"frame-back",
	"frame-on",
	"frame-far-back",
	"frame-far-on",
	"second-back",
	"second-on",
	"seconds-back",
	"seconds-on",
	"next-cut",
	"previous-cut",
	"next-note",
	"previous-note",
	"zoom-in",
	"zoom-out",
]);
/** Of these all that a held key does is one step of the history: the editor hears that it is held, and when it is lifted. */
const ONE_STEP = new Set(["nudge-back", "nudge-on", "nudge-far-back", "nudge-far-on"]);
/** One of them was pressed and not lifted yet. */
let isMoving = false;
/** Where the keys without Ctrl and Alt belong to a list of the page. */
const LISTS = "#menu, #tile-menu, dialog, .graph, #over, #pose";
/** In these the arrows to the side go from button to button. */
const ROWS = ".room, #bar, #path";

/** The tool of each key. */
let tools = new Map();

/** Whether a person types letters in this control. A slider and a colour are inputs too, and have none. */
export const typesIn = (target) =>
	target instanceof HTMLTextAreaElement ||
	(target instanceof HTMLInputElement && !/^(range|color)$/.test(target.type));

/** Gives a plain key pressed on a control of the page to the editor. */
export function toEditor(event) {
	event.preventDefault();
	const code = event.key === "Escape" ? 27 : event.key.codePointAt(0);
	if (!event.repeat) inject(EV.key, event.shiftKey ? SHIFT : 0, code, 0);
}

/** The tool of this key, as the person set it. */
export const toolOf = (event) => tools.get(keyText(event));

/** The first key of a tool as a person reads it: "Shift+F". Nothing without one. */
export function keyOf(tool) {
	const key = [...tools].find(([, one]) => one === tool)?.[0] ?? "";
	return key.replace(/^.|(?<=\+)./g, (letter) => letter.toUpperCase());
}

/** Takes the list of shortcuts in use. */
export function setKeys(list) {
	tools = new Map(list.map(({ key, tool }) => [key, tool]));
}

/**
 * A pressed key as a shortcut is written: "ctrl+shift+z", "delete", "=". Nothing for a key that only
 * holds, such as Shift.
 */
export function keyText(event) {
	const name = nameOf(event);
	return name ? written(event, name) : "";
}

function written(event, name) {
	const held = [];
	if (event.ctrlKey || event.metaKey) held.push("ctrl");
	if (event.altKey) held.push("alt");
	if (event.shiftKey) held.push("shift");
	return [...held, name].join("+");
}

function nameOf(event) {
	const { key, code } = event;
	if (NAMES[key]) return NAMES[key];
	if (/^F([1-9]|1[0-2])$/.test(key)) return key.toLowerCase();
	const letter = letterOf(event);
	if (letter) return letter;
	const digit = /^Digit(\d)$/.exec(code)?.[1];
	// With Shift or Alt the key gives another sign than the one that is written on it.
	if ((event.shiftKey || event.altKey) && (digit ?? SIGNS[code]))
		return digit ?? SIGNS[code];
	return [...key].length === 1 ? key.toLowerCase() : "";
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

/** Who hears a key before the editor does, as a recording that runs. */
const first = new Set();

/** `takes(event)` answers whether the key was for it: then the editor does not get it. */
export const keysFirst = (takes) => void first.add(takes);

export function passKeys() {
	const lifted = () => {
		if (isMoving && ready()) send({ kind: "released" });
		isMoving = false;
	};
	window.addEventListener("keyup", lifted, true);
	window.addEventListener("blur", lifted);
	window.addEventListener(
		"keydown",
		(event) => {
			if ([...first].some((takes) => takes(event))) {
				event.preventDefault();
				event.stopImmediatePropagation();
				return;
			}
			if (event.isComposing || !ready()) return;
			// It ends the full screen, which the browser does itself, and nothing more.
			if (event.key === "Escape" && document.fullscreenElement) return void event.stopImmediatePropagation();
			const target = event.target;
			// The list of shortcuts hears every key itself.
			if (target.closest?.("#keys")) return;
			// A window lies over the editor, and lost the focus, for example to a button that is gone.
			const over = document.querySelector("dialog:modal");
			if (over && (over.id === "opening" || !over.contains(target))) {
				// Else the host gives it to the editor below, and Escape does not close the window.
				event.stopImmediatePropagation();
				return;
			}
			let name = nameOf(event);
			if (!name) return;
			// A MacBook has no Delete key.
			if (name === "backspace" && !tools.has(written(event, name))) name = "delete";
			const key = written(event, name);
			const tool = tools.get(key);
			// It is in no list: the editor knows what it is for. On a control it presses that one.
			if (key === "enter" && !event.repeat && target.matches?.("#surface, body")) {
				event.preventDefault();
				inject(EV.key, 0, CODES.enter, 0);
				return;
			}
			// Who came to a clip or a button of the timeline by Tab presses that one, also while a text is selected elsewhere. After a
			// press of the pointer (ui/host.js) Enter is for what is selected.
			const held = key === "enter" && !event.repeat && target.closest?.("#access:not(.pointer-focus) button");
			if (held) {
				event.preventDefault();
				event.stopImmediatePropagation();
				held.click();
				return;
			}
			if (!tool) return;
			const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
			if (typesIn(target) && tool !== "save") return;
			// A tile that can be taken away takes this one itself (panel.js).
			if (plain && /^(Delete|Backspace)$/.test(event.key) && target.closest?.(".panel button[aria-keyshortcuts]")) return;
			// The arrows and letters of a slider or an open list are its own.
			if (plain && target.matches?.("input, select")) return;
			if (plain && target.closest?.(LISTS)) return;
			if (plain && (name === "left" || name === "right") && target.closest?.(ROWS) && !target.closest(".panel")) return;
			// In the script they go from line to line. A jump of the film would end the take that is read.
			if (plain && /^(up|down|pageup|pagedown)$/.test(name) && target.closest?.("#script")) return;
			// Space on a button presses the button.
			if (key === "space" && target.closest?.("button, a, [role=button]")) return;
			// The host passes this one on by itself.
			const signs = [...name].length === 1 || name === "space";
			const same = name === "space" || event.key.toLowerCase() === name;
			if (plain && signs && same && (!event.shiftKey || /^[a-z]$/.test(name))) {
				if (!ONE_STEP.has(tool)) return;
				// But not that it is held, nor the repeats.
				event.stopImmediatePropagation();
			}
			// Only the browser knows whether a link was copied, and says so when the key stays its own (links.js).
			const mayPaste = tool === "paste" && key === "ctrl+v" && !event.repeat;
			if (!mayPaste) event.preventDefault();
			if (event.repeat && !AGAIN.has(tool)) return;
			const mods =
				(event.ctrlKey || event.metaKey ? CTRL : 0) |
				(event.shiftKey ? SHIFT : 0) |
				(event.altKey ? ALT : 0);
			const f = /^f(\d+)$/.exec(name);
			const code = f ? F1 + Number(f[1]) - 1 : (CODES[name] ?? name.codePointAt(0));
			if (ONE_STEP.has(tool)) {
				// The key itself draws it.
				tell({ kind: "keyHeld", again: event.repeat && isMoving });
				isMoving = true;
			}
			const give = () => (event.repeat ? keyQuick(mods, code) : inject(EV.key, mods, code, 0));
			if (mayPaste) pasteKey(give);
			else give();
		},
		true,
	);
}
