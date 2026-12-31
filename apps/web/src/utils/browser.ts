export function downloadBlob({
	blob,
	filename,
}: {
	blob: Blob;
	filename: string;
}): void {
	const url = URL.createObjectURL(blob);
	downloadUrl({ url, filename });
	URL.revokeObjectURL(url);
}

/** Saves what the editor's server has at this address as a file. */
export function downloadUrl({ url, filename }: { url: string; filename: string }): void {
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = filename;
	document.body.appendChild(anchor);
	anchor.click();
	document.body.removeChild(anchor);
}

export function findScrollParent({
	element,
}: {
	element: HTMLElement;
}): HTMLElement | null {
	let parent = element.parentElement;
	while (parent) {
		const { overflow, overflowX } = window.getComputedStyle(parent);
		if (/auto|scroll/.test(overflow + overflowX)) return parent;
		parent = parent.parentElement;
	}
	return null;
}

export function isTypableDOMElement({
	element,
}: {
	element: HTMLElement;
}): boolean {
	if (element.isContentEditable) return true;

	if (element.tagName === "INPUT") {
		const input = element as HTMLInputElement;
		// A slider, a checkbox or a color input has no text to type: the editor's keys work there, and
		// the keys the control takes are left to it (see isKeyForFocusedControl).
		return !input.disabled && !TEXTLESS_INPUT_TYPES.has(input.type);
	}

	if (element.tagName === "TEXTAREA") {
		return !(element as HTMLTextAreaElement).disabled;
	}

	return false;
}


/**
 * Marks a text field whose every change is saved as an Undo step of its own (a bookmark note): Ctrl+Z
 * and Ctrl+Y there run the editor's Undo and Redo, as the toolbar buttons do. In other text fields they
 * stay the browser's, which takes back everything typed since the field took focus in one step.
 */
export const EDITOR_UNDO_FIELD = "data-editor-undo";

const ACTIVATE_KEYS: ReadonlySet<string> = new Set(["space", "enter"]);
const ARROW_KEYS: ReadonlySet<string> = new Set(["up", "down", "left", "right"]);
const MOVE_KEYS: ReadonlySet<string> = new Set([...ARROW_KEYS, "home", "end"]);
/** Controls that choose among options: arrows move, and typing a letter finds an option. */
const CHOOSING_ROLES: ReadonlySet<string> = new Set([
	"combobox", "listbox", "option", "menu", "menubar", "menuitem", "menuitemcheckbox", "menuitemradio", "tree", "treeitem",
]);
/** Controls the arrows move, and that Space or Enter chooses or folds (a tab, a radio button, a panel divider). */
const MOVING_ROLES: ReadonlySet<string> = new Set(["tab", "tablist", "radio", "radiogroup", "separator"]);
/**
 * Controls whose value the arrows change. Space does nothing there, so it plays; Enter stays with them, as
 * before (it would jump to the start). Shift+arrows stay the editor's 5-second jumps. One marked
 * `data-control-keys="arrows"` (a clip's trim edge) takes only the arrows: Home and End stay the editor's.
 * With "arrows delete" (a speed ramp's point) Delete and Backspace are its own too, also after a click: they
 * remove the point, where the editor would delete the clip. With "shift-arrows" (a curve's point, which
 * Shift moves farther in both directions) Shift+Left and Shift+Right are its own as well.
 * A button marked "enter" is pressed by Enter also after a click (the Script panel's, for line after line);
 * Space plays there then, as after a click on any button.
 */
const VALUE_ROLES: ReadonlySet<string> = new Set(["slider", "spinbutton"]);
/**
 * The keys of a text read line by line (`data-control-keys="lines"`, a recording's words), however it was reached:
 * after a click too, Enter adds the chosen words and Delete must not delete the clips on the timeline.
 */
const LINE_KEYS: ReadonlySet<string> = new Set([
	"up", "down", "shift+up", "shift+down", "alt+up", "alt+down", "home", "end", "space", "enter", "shift+enter", "escape",
	"delete", "backspace", "shift+delete", "shift+backspace", "ctrl+x", "ctrl+f", "ctrl+shift+left", "ctrl+shift+right", "alt+shift+left", "alt+shift+right",
]);
const PRESSED_ROLES: ReadonlySet<string> = new Set(["button", "link", "checkbox", "switch"]);
/** The keys that move between the buttons of a toolbar (a row: Up and Down stay the editor's). */
const TOOLBAR_KEYS: ReadonlySet<string> = new Set(["left", "right", "home", "end"]);
/** Inputs with no text of their own: Ctrl+A there would select the page instead. */
const TEXTLESS_INPUT_TYPES: ReadonlySet<string> = new Set([
	"button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit",
]);
/** The role each textless input plays for the keys it takes. */
const INPUT_ROLES: Readonly<Record<string, string>> = {
	checkbox: "checkbox", radio: "radio", range: "slider",
	button: "button", color: "button", file: "button", image: "button", reset: "button", submit: "button",
};

function roleOf(element: Element): string {
	const role = element.getAttribute("role");
	if (role) return role;
	if (element.tagName === "BUTTON" || element.tagName === "SUMMARY") return "button";
	if (element.tagName === "A" && element.hasAttribute("href")) return "link";
	if (element.tagName === "SELECT") return "combobox";
	if (element.tagName === "INPUT") return INPUT_ROLES[(element as HTMLInputElement).type] ?? "";
	return "";
}

/** Elements whose focus came from a key (Tab, arrows, a key that moved it), in followed documents. */
const focusedByKey = new WeakSet<Element>();
/** Elements focus was handed back to right after Escape closed a menu or dialog (in followed documents). */
const handedBackByEscape = new WeakSet<Element>();
/** How long after Escape a focus still counts as handed back by the menu or dialog it closed. */
const HAND_BACK_MS = 1000;
const followedDocuments = new WeakSet<Document>();

/**
 * Starts following, in `doc`, whether each focus came from a key or from a pointer. Browsers make a
 * clicked button match :focus-visible as soon as a key is pressed on it, so at that key the
 * pseudo-class can no longer tell a click from Tab.
 */
export function followFocusOrigin(doc: Document): void {
	if (followedDocuments.has(doc)) return;
	followedDocuments.add(doc);
	let lastByKey = false;
	// Escape closes a menu or dialog, which hands focus back to its button right after. That one focus is marked:
	// Space then plays instead of pressing the button again; every other key works as before.
	let escapeAt = Number.NEGATIVE_INFINITY;
	doc.addEventListener("keydown", (event) => {
		lastByKey = true;
		const key = (event.key ?? "").toLowerCase();
		escapeAt = key === "escape" || key === "esc" ? performance.now() : Number.NEGATIVE_INFINITY;
	}, true);
	doc.addEventListener("pointerdown", () => {
		lastByKey = false;
		escapeAt = Number.NEGATIVE_INFINITY;
		// A press may move no focus (on the focused control itself, or where the page keeps focus).
		// The focused control then counts as clicked.
		if (doc.activeElement) focusedByKey.delete(doc.activeElement);
	}, true);
	doc.addEventListener("focusin", (event) => {
		const target = event.target as Element | null;
		if (!target) return;
		// Only the first focus soon after Escape is the handed-back one.
		const handedBack = performance.now() - escapeAt < HAND_BACK_MS;
		escapeAt = Number.NEGATIVE_INFINITY;
		if (handedBack) handedBackByEscape.add(target);
		else handedBackByEscape.delete(target);
		if (lastByKey) focusedByKey.add(target);
		else focusedByKey.delete(target);
	}, true);
}

/**
 * Whether a key belongs to the focused control, so an editor shortcut leaves it: Space and Enter press
 * a button, and open or choose in a list; arrows move in a list or tabs, and change a slider (Space
 * still plays there); a letter finds an option. Only for a control reached with the keyboard: after a
 * click or a drag, the editor's keys work (Space plays, the arrows step frames). A panel that Escape
 * closes keeps it (`data-control-keys="escape"` on the panel), however what is in it was reached.
 */
export function isKeyForFocusedControl({ element, key }: { element: Element; key: string }): boolean {
	const ownKeys = element.getAttribute("data-control-keys")?.split(" ") ?? [];
	if (ownKeys.includes("lines") && LINE_KEYS.has(key)) return true;
	if (ownKeys.includes("enter") && key === "enter") return true;
	if (ownKeys.includes("delete") && (key === "delete" || key === "backspace")) return true;
	if (key === "escape") return element.closest("[data-control-keys~='escape']") !== null;
	let byKeyboard = false;
	if (followedDocuments.has(element.ownerDocument)) byKeyboard = focusedByKey.has(element);
	else try { byKeyboard = element.matches(":focus-visible"); } catch { return false; }
	if (!byKeyboard) return false;
	if (ownKeys.includes("shift-arrows") && (key === "shift+left" || key === "shift+right")) return true;
	if (key === "space" && handedBackByEscape.has(element)) return false;
	const role = roleOf(element);
	if (CHOOSING_ROLES.has(role)) return ACTIVATE_KEYS.has(key) || MOVE_KEYS.has(key) || /^[a-z0-9]$/.test(key);
	if (MOVING_ROLES.has(role)) return ACTIVATE_KEYS.has(key) || MOVE_KEYS.has(key);
	if (VALUE_ROLES.has(role)) return key === "enter" || (ownKeys.includes("arrows") ? ARROW_KEYS : MOVE_KEYS).has(key);
	// A button that the arrows move (a panel's grip).
	if (PRESSED_ROLES.has(role) && ownKeys.includes("arrows") && ARROW_KEYS.has(key)) return true;
	// A button in a toolbar (the quick tools): Left, Right, Home and End move along it.
	if (PRESSED_ROLES.has(role) && element.closest("[role='toolbar']")) return ACTIVATE_KEYS.has(key) || TOOLBAR_KEYS.has(key);
	return PRESSED_ROLES.has(role) && ACTIVATE_KEYS.has(key);
}

// Pointer handlers run before the browser's default focus change. A field's
// blur commit must finish before the new gesture starts using timeline tracks.
export function finishFocusedField(target: Element): void {
	const focused = target.ownerDocument.activeElement as HTMLElement | null;
	if (focused && typeof focused.blur === "function" && isTypableDOMElement({ element: focused })) {
		focused.blur();
	}
}
