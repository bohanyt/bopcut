// Who presses a button twice, or three times because nothing happened at once, wants it once. The second press falls on
// what the first one made there: a window that it shuts again, the film that it stops, a switch that it turns back. It
// counts only when the same button is still there, as it was, so that Undo takes back a step with every press.
// Loaded before all that hears a press.

/** So soon after the one before, in milliseconds, and so near to it, a press belongs to it. */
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
/** This press is the one before once more: none of its events is heard. */
let isOver = false;

/** Whether this press falls on something else than the first one did, or on the same that changed. */
function isLeft(event, control, isNear) {
	const isRow = first && event.timeStamp - first.at < SOON && isNear(first);
	if (!isRow) {
		first = control && { control, looks: looksOf(control), at: event.timeStamp, x: event.clientX, y: event.clientY, key: event.key };
		return false;
	}
	first.at = event.timeStamp;
	// One that was drawn anew is known by its looks.
	if (control && !control.matches(ONCE) && (control === first.control || !first.control.isConnected)) return looksOf(control) !== first.looks;
	return true;
}

function drop(event) {
	event.preventDefault();
	event.stopImmediatePropagation();
}

window.addEventListener(
	"pointerdown",
	(event) => {
		isOver = false;
		// With a key held it is another kind of press.
		if (!event.isPrimary || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return void (first = null);
		const near = event.pointerType === "mouse" ? NEAR.mouse : NEAR.other;
		isOver = isLeft(event, controlAt(event.target), ({ x, y, key }) => !key && Math.hypot(event.clientX - x, event.clientY - y) < near);
		if (isOver) drop(event);
	},
	true,
);
for (const kind of ["mousedown", "pointerup", "mouseup", "click", "dblclick"])
	window.addEventListener(
		kind,
		(event) => {
			// A press that a program or a key makes has no number.
			if (isOver && (event.detail > 0 || kind === "pointerup")) drop(event);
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
		if (isLeft(event, control, ({ key }) => key === event.key)) drop(event);
	},
	true,
);
