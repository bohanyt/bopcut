// How the editor is held: with a mouse, or with fingers, and then on a screen as small as a phone's or larger. The
// interface lays itself out for it (editor/phone.blood); what the page draws itself has its looks for it in phone.css,
// by the classes `fingers`, `phone` and `sideways` of the body.

/** From so many points in width and in height the ordinary layout is usable with fingers. A smaller one is a phone. */
const WIDE = 900;
const HIGH = 600;
/** A keyboard takes at least so much of the height. */
const KEYBOARD = 120;

const coarse = matchMedia("(pointer: coarse)");
const listeners = new Set();
let now = { fingers: false, phone: false, sideways: false, typing: false };
/** The width of the window, and the most height it had with it: a keyboard makes a window lower, and turns it not. */
let width = 0;
let height = 0;

/** `{ fingers, phone, sideways, typing }`, as the interface hears it. */
export const held = () => now;

/** Whether a keyboard takes a part of the screen. A page that is seen larger shows less of itself for no keyboard. */
function isCovered() {
	const seen = window.visualViewport;
	return height - Math.min(innerHeight, seen?.scale === 1 ? seen.height : innerHeight) > KEYBOARD;
}
/** Whether the keyboard of a phone does. */
export const hasKeyboard = () => now.phone && isCovered();

/** Calls `listener(held)` when it is held another way. */
export const onHeld = (listener) => listeners.add(listener);

function look() {
	if (innerWidth !== width) height = 0;
	width = innerWidth;
	height = Math.max(height, innerHeight);
	const fingers = coarse.matches;
	const phone = fingers && (width < WIDE || height < HIGH);
	const sideways = phone && width > height;
	// Lying down there is no room for the rows beside a keyboard. The name of the project stands in one of them.
	const typing = sideways && isCovered() && !!document.activeElement?.matches("input, textarea") && !document.activeElement.closest("#head");
	const next = { fingers, phone, sideways, typing };
	if (Object.keys(now).every((name) => next[name] === now[name])) return;
	now = next;
	for (const [name, on] of Object.entries(now)) document.body.classList.toggle(name, on);
	for (const listener of listeners) listener(now);
}

/** What is typed in stays in view above the keyboard. */
function keepInView() {
	if (!now.fingers) return;
	// Some browsers lay the keyboard over the page and move the page up in place of making the window lower.
	const seen = window.visualViewport;
	const isOver = seen && seen.scale === 1 && innerHeight - seen.height > KEYBOARD;
	document.body.style.setProperty("--seen", isOver ? `${Math.round(seen.height)}px` : "");
	if (isOver) window.scrollTo(0, 0);
	const field = document.activeElement;
	// After the frame that lays the sheet out anew.
	if (field?.matches("input, textarea")) setTimeout(() => field.scrollIntoView({ block: "nearest" }), 60);
}

let down = null;
/**
 * A finger that shuts a menu, or opens one, lifts over what is there now, and the browser calls that a press on it.
 * It is one only where the finger went down.
 */
function onlyWhereItBegan(event) {
	const from = down;
	down = null;
	if (!now.fingers || !event.detail || !from?.isConnected || event.pointerType === "mouse") return;
	const to = event.target;
	if (from === to || from.contains(to) || to.contains(from)) return;
	event.preventDefault();
	event.stopImmediatePropagation();
}

look();
coarse.addEventListener("change", look);
window.addEventListener("resize", () => {
	look();
	keepInView();
});
window.visualViewport?.addEventListener("resize", () => {
	look();
	keepInView();
});
window.addEventListener("pointerdown", (event) => event.isPrimary && (down = event.target), true);
window.addEventListener("click", onlyWhereItBegan, true);
