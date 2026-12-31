// The box of a note: the part of the picture it is about. While the note is selected it lies over the preview, where it
// can't be held; it is drawn anew with the button that takes it away.
import { onFrame, send } from "./bridge.js";
import { startDrawing } from "./drawing.js";
import { boxAround } from "./stand.js";

/** The key under which the interface takes a box that was drawn, as in editor/notes.blood. */
const NOTE_BOX = "note box";

const box = Object.assign(document.createElement("div"), { id: "note-box", hidden: true });
/** Left, top, width and height in shares of the picture, or nothing. */
let shares = null;

/** `text` is `Laid.boxed`. */
export function showNoteBox(text) {
	shares = text ? text.split(" ").map(Number) : null;
	lay();
}

function lay() {
	const preview = shares && document.getElementById("preview")?.getBoundingClientRect();
	box.hidden = !preview?.width;
	if (box.hidden) return;
	if (!box.isConnected) document.body.append(box);
	const [x, y, width, height] = shares;
	Object.assign(box.style, { left: `${preview.left + x * preview.width}px`, top: `${preview.top + y * preview.height}px`, width: `${width * preview.width}px`, height: `${height * preview.height}px`, clipPath: "" });
	// What its card cuts off of the picture is cut off of the box too.
	const [left, top, wide, high] = boxAround(["preview"]) ?? [0, 0, 0, 0];
	const own = box.getBoundingClientRect();
	const cuts = [top - own.top, own.right - left - wide, own.bottom - top - high, left - own.left].map((cut) => Math.max(0, cut));
	if (cuts.some((cut) => cut > 2)) box.style.clipPath = `inset(${cuts.map((cut) => `${cut}px`).join(" ")})`;
}

/** The button "Box" of the selected note was pressed: the next drag in the picture is the box. */
export function drawNoteBox() {
	const element = [...document.querySelectorAll('#details [data-key="box"], #bar [data-key="box"], #player [data-key="area"]')].find((button) => button.getClientRects().length);
	if (element) startDrawing({ element, shape: "box", done: (text) => send({ kind: "typed", key: NOTE_BOX, text }), ends() {} });
}

onFrame(lay);
