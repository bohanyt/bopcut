// The box of a note: the part of the picture it is about. While the note is selected it lies over the preview, where it
// can't be held; it is drawn anew with the button that takes it away.
import { onFrame, send } from "./bridge.js";
import { startDrawing } from "./drawing.js";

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
	Object.assign(box.style, { left: `${preview.left + x * preview.width}px`, top: `${preview.top + y * preview.height}px`, width: `${width * preview.width}px`, height: `${height * preview.height}px` });
}

/** The button "Box" of the selected note was pressed: the next drag in the picture is the box. */
export function drawNoteBox() {
	const element = [...document.querySelectorAll('#details [data-key="box"], #bar [data-key="box"]')].find((button) => button.getClientRects().length);
	if (element) startDrawing({ element, shape: "box", done: (text) => send({ kind: "typed", key: NOTE_BOX, text }), ends() {} });
}

onFrame(lay);
