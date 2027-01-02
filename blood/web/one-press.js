// Who presses a button twice, or three times because nothing happened at once, wants it once. The second press falls on
// what the first one made there: a window that it shuts again, the film that it stops, a switch that it turns back. It
// counts only when the same button is still there, as it was, so that Undo takes back a step with every press.
// Loaded before all that hears a press.

/**
 * So soon after the one before, in milliseconds, and so near to it, a press on something else belongs to it. On the same
 * button the browser says whether it was a double one, as the person set their mouse.
 */
const SOON = 500;
const NEAR = { mouse: 6, other: 24 };
const CONTROL = "button, a, label, summary, [role=menuitem], input:is([type=checkbox], [type=radio])";
/** What adds something, or asks for a file, stays as it is: once all the same. */
const ONCE = '.sample, .tile .add, .landing, [data-key=import], [data-key^="bring "], [data-once]';
/** A tile knows two presses of its own. The clips are on the canvas. */
const OWN = ".tile, #access";

const controlAt = (target) => target.closest?.(ONCE) ?? (target.closest?.(OWN) ? null : (target.closest?.(CONTROL) ?? null));
const looksOf = (control) => [control.localName, control.ariaLabel || control.textContent, control.ariaPressed, control.ariaExpanded, control.ariaChecked, control.ariaSelected, (control.control ?? control).checked].join("|");

/** The first press of a row of them, and when and where the last one was. */
let first = null;
/** This press falls on something else than the first one did: none of its events is heard. */
let isOver = false;

function drop(event) {
	event.preventDefault();
	event.stopImmediatePropagation();
}

function begin(event, control) {
	first = control && { control, looks: looksOf(control), at: event.timeStamp, x: event.clientX, y: event.clientY, key: event.key };
}

/** Whether it is the button of the first press. One that was drawn anew is known by its looks. */
const isSame = (control) => !!control && (control === first.control || (!first.control.isConnected && looksOf(control) === first.looks));
/** Whether another press on it does something else than the first one. Fingers press no button twice out of habit: a second tap is meant. */
const isOther = (control, event) => control.matches(ONCE) || (event.pointerType !== "touch" && looksOf(control) !== first.looks);

window.addEventListener(
	"pointerdown",
	(event) => {
		isOver = false;
		// With a key held it is another kind of press.
		if (!event.isPrimary || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return void (first = null);
		const control = controlAt(event.target);
		const near = event.pointerType === "mouse" ? NEAR.mouse : NEAR.other;
		const isSoon = first && !first.key && event.timeStamp - first.at < SOON && Math.hypot(event.clientX - first.x, event.clientY - first.y) < near;
		if (!isSoon) return void begin(event, control);
		first.at = event.timeStamp;
		isOver = !isSame(control);
		if (isOver) drop(event);
	},
	true,
);
for (const kind of ["mousedown", "pointerup", "mouseup", "click", "dblclick"])
	window.addEventListener(
		kind,
		(event) => {
			// A press that a program or a key makes has no number.
			if (isOver && (event.detail > 0 || kind === "pointerup")) return drop(event);
			if (kind !== "click" || event.detail < 2 || !first || first.key) return;
			const control = controlAt(event.target);
			if (isSame(control) && isOther(control, event)) drop(event);
		},
		true,
	);
window.addEventListener(
	"keydown",
	(event) => {
		if (event.key !== "Enter" && event.key !== " ") return void (first = null);
		const control = controlAt(event.target);
		// In a field and on the timeline they have work of their own, after a button too.
		if (!control) return void (first = null);
		if (first?.key !== event.key || event.timeStamp - first.at >= SOON) return begin(event, control);
		first.at = event.timeStamp;
		// With the keys one goes from a button to what it opened: only the button itself is not turned back.
		if (!isSame(control)) return begin(event, control);
		if (isOther(control, event)) drop(event);
	},
	true,
);
