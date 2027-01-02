// The part "draw" of a panel: after a press the pointer is a cross over the preview, and one drag in it draws a box, a
// circle, an arrow or a line there. The panel gets where the pointer went down and where it came up. What is seen on the
// way is only a sketch: the shape itself comes from the film, as every other.
import { onFrame, report, send, wake } from "./bridge.js";
import { cover } from "./over.js";
import { cutLikePreview } from "./stand.js";
import { say } from "./words.js";

const SVG = "http://www.w3.org/2000/svg";
/** A way of the pointer shorter than this, in points, draws nothing. */
const DRAWN = 5;
/** A line that is so many degrees off is meant to be level. */
const LEVEL = 4;
/** How thick a line is, as a share of the shorter side of the frame: as the package makes it. */
const LINE = 1 / 135;

const draw = (tag, given = {}) => {
	const made = document.createElementNS(SVG, tag);
	for (const [name, value] of Object.entries(given)) made.setAttribute(name, value);
	return made;
};
const layer = Object.assign(document.createElement("div"), { id: "drawing" });
const svg = draw("svg", { "aria-hidden": "true" });
const ask = Object.assign(document.createElement("span"), { className: "ask", role: "status" });
layer.append(svg, ask);

/** The press that waits for a drag: `{ element, shape, project, done(text), ends() }`. */
let waits = null;
/** The drag: where it began and where it is, in points of the layer. */
let drag = null;

const isShown = (element) => element.isConnected && element.getClientRects().length > 0;

/** `done` gets "x y x y": both ends of the drag, in shares of the frame. */
export function startDrawing(given) {
	stopDrawing();
	if (report()?.playing) send({ kind: "pause" });
	waits = { ...given, project: report()?.opened };
	ask.textContent = say("Drag on the picture to draw", "Tarik di gambarnya untuk menggambar");
	document.body.append(layer);
	cover("drawing", true);
	lay();
	wake();
}

export function stopDrawing() {
	const was = waits;
	waits = drag = null;
	if (!was) return;
	layer.remove();
	svg.replaceChildren();
	was.ends();
	cover("drawing", false);
}

/** Lays it over the preview. */
function lay() {
	if (!waits) return;
	const box = document.getElementById("preview")?.getBoundingClientRect();
	if (!box?.width || !isShown(waits.element) || report()?.opened !== waits.project) return void setTimeout(stopDrawing);
	for (const side of ["left", "top", "width", "height"]) layer.style[side] = `${box[side]}px`;
	layer.style.clipPath = cutLikePreview();
	ask.hidden = !!drag?.drawn;
}

const at = ({ clientX, clientY }) => {
	const { left, top, width, height } = layer.getBoundingClientRect();
	return [Math.min(width, Math.max(0, clientX - left)), Math.min(height, Math.max(0, clientY - top))];
};

/** Where the drag ends: with Shift a box is a square and a line goes in steps of 45 degrees. */
function endOf([x, y], [toX, toY], isShift) {
	const [dx, dy] = [toX - x, toY - y];
	const isLine = waits.shape === "underline" || waits.shape === "arrow";
	if (!isLine) {
		if (!isShift) return [toX, toY];
		const side = Math.min(Math.abs(dx), Math.abs(dy));
		return [x + (dx < 0 ? -side : side), y + (dy < 0 ? -side : side)];
	}
	const long = Math.hypot(dx, dy);
	const turn = (Math.atan2(dy, dx) * 180) / Math.PI;
	if (isShift) {
		const step = (Math.round(turn / 45) * Math.PI) / 4;
		const way = [Math.cos(step), Math.sin(step)];
		// At the edge it gets shorter, and keeps its direction.
		const most = way.map((part, i) => {
			const room = part < 0 ? [x, y][i] : [layer.clientWidth - x, layer.clientHeight - y][i];
			return Math.abs(part) < 1e-9 ? long : room / Math.abs(part);
		});
		const length = Math.max(0, Math.min(long, ...most));
		return [x + length * way[0], y + length * way[1]];
	}
	const isLevel = waits.shape === "underline" && Math.min(Math.abs(turn), 180 - Math.abs(turn)) < LEVEL;
	return isLevel ? [toX, y] : [toX, toY];
}

/** Whether there is something to see between two points: a line has a length, a box two sides. */
function isDrawn(from, to) {
	const [wide, high] = [Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1])];
	const isLine = waits.shape === "underline" || waits.shape === "arrow";
	return Math.hypot(wide, high) >= DRAWN && (isLine || Math.min(wide, high) >= 1);
}

/** Ends the drag without a shape. The next one can begin. */
function giveUp() {
	if (!drag) return;
	drag = null;
	svg.replaceChildren();
	lay();
}

function sketch() {
	const { from, to } = drag;
	const line = Math.max(1.5, Math.min(layer.clientWidth, layer.clientHeight) * LINE);
	const [left, top] = [Math.min(from[0], to[0]), Math.min(from[1], to[1])];
	const [wide, high] = [Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1])];
	let one;
	if (waits.shape === "box" || waits.shape === "blur") one = draw("rect", { x: left - line / 2, y: top - line / 2, width: wide + line, height: high + line });
	else if (waits.shape === "circle") one = draw("ellipse", { cx: left + wide / 2, cy: top + high / 2, rx: (wide + line) / 2, ry: (high + line) / 2 });
	else {
		let d = `M${from}L${to}`;
		if (waits.shape === "arrow") {
			const back = Math.atan2(from[1] - to[1], from[0] - to[0]);
			for (const side of [-0.5, 0.5]) d += `M${to}l${[6 * line * Math.cos(back + side), 6 * line * Math.sin(back + side)]}`;
		}
		one = draw("path", { d });
	}
	one.setAttribute("stroke-width", line);
	svg.replaceChildren(one);
}

layer.addEventListener("pointerdown", (event) => {
	if (!waits) return;
	event.preventDefault();
	event.stopPropagation();
	// One pointer draws, with its first button.
	if (event.button || drag) return;
	drag = { pointer: event.pointerId, from: at(event), to: at(event), drawn: false };
	layer.setPointerCapture(event.pointerId);
});
layer.addEventListener("pointermove", (event) => {
	if (!waits || event.pointerId !== drag?.pointer) return;
	// It came up where the page didn't hear of it.
	if (!event.buttons) return giveUp();
	const now = at(event);
	if (!drag.drawn && Math.hypot(now[0] - drag.from[0], now[1] - drag.from[1]) < DRAWN) return;
	drag.drawn = true;
	drag.to = endOf(drag.from, now, event.shiftKey);
	sketch();
	lay();
});
layer.addEventListener("pointerup", (event) => {
	if (!waits || event.pointerId !== drag?.pointer) return;
	const { from, to, drawn } = drag;
	if (!drawn || !isDrawn(from, to)) return giveUp();
	drag = null;
	const [width, height] = [layer.clientWidth, layer.clientHeight];
	const text = [from[0] / width, from[1] / height, to[0] / width, to[1] / height].map((share) => String(Number(share.toFixed(4)))).join(" ");
	const { done } = waits;
	stopDrawing();
	done(text);
});
for (const lost of ["pointercancel", "lostpointercapture"]) layer.addEventListener(lost, (event) => event.pointerId === drag?.pointer && giveUp());
window.addEventListener("blur", giveUp);
// Before the keys of the editor (keys.js): there Escape gives up what is selected.
window.addEventListener(
	"keydown",
	(event) => {
		if (!waits || event.key !== "Escape") return;
		event.preventDefault();
		event.stopImmediatePropagation();
		stopDrawing();
	},
	true,
);
onFrame(lay);
