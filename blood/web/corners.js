// The part "corners" of a panel: a mask of a shape of one's own. It is drawn over the preview, a corner with each press, and its
// corners can be dragged there as long as its settings are open.
import { onFrame, report, send, wake } from "./bridge.js";
import { cornersOf, MOST, pathOf, withCorner, written } from "./corner-path.js";
import { cover } from "./over.js";
import { placeOf } from "./placed.js";
import { cutLikePreview } from "./stand.js";
import { say } from "./words.js";

const SVG = "http://www.w3.org/2000/svg";
/** A way of the pointer shorter than this, in points, is a press. */
const PULLED = 4;
/** A press this near to the first corner closes the shape. */
const NEAR = 10;
/** A step of the arrow keys, as a share of the picture. */
const STEP = 0.005;
/** No corner lies further from the middle of the picture. */
const FAR = 2;

const draw = (tag, given = {}) => {
	const made = document.createElementNS(SVG, tag);
	for (const [name, value] of Object.entries(given)) made.setAttribute(name, value);
	return made;
};
const layer = draw("svg", { id: "corners" });
const ground = draw("rect", { class: "ground", width: "100%", height: "100%" });
const body = draw("path", { class: "body" });
const edge = draw("path", { class: "edge" });
const arms = draw("path", { class: "arms" });
const dots = draw("g");
layer.append(ground, body, edge, arms, dots);

const isShown = (element) => element.isConnected && element.getClientRects().length > 0;
const inside = (value) => Math.min(FAR, Math.max(-FAR, value));

/** The settings that are open: `{ element, key, clip, label, side, x, y, scale, turn, hold(text), settle(text) }`. */
let open = null;
/** The shape that is being drawn: `{ element, clip, done(text), ends(), corners, to, project }`. */
let drawing = null;
let corners = [];
/** Which corner was taken last. */
let taken = -1;
/** While the pointer is down: `{ pointer, start, was, part, at }`. */
let drag = null;

/** The settings of such a mask are on the page. Called after every frame, as long as they are. */
export function showCorners(given) {
	if (open?.element.isConnected && open.key !== given.key && isShown(open.element)) return;
	if (open === given || !isShown(given.element)) return;
	open = given;
	wake();
}

export function startMask(given) {
	stopMask();
	if (report()?.playing) send({ kind: "pause" });
	drawing = { ...given, corners: [], to: null, project: report()?.opened };
	send({ kind: "note", text: say("Press for each corner, drag for a curve. The first corner or Enter closes the shape, Esc gives up.", "Klik untuk tiap sudut, tarik untuk garis lengkung. Klik sudut pertama atau Enter untuk menutup bentuknya, Esc untuk batal.") });
	lay();
	wake();
}

export function stopMask() {
	const was = drawing;
	drawing = drag = null;
	was?.ends();
	if (was) lay();
}

function finish() {
	const { corners: made, done } = drawing;
	if (made.length < 3) return send({ kind: "note", text: say("A shape has three corners or more.", "Bentuk butuh minimal tiga sudut.") });
	stopMask();
	send({ kind: "note", text: "" });
	done(written(made));
}

/** Where a place of the picture is on the layer, and the other way round. */
let place = null;
let room = [1, 1];
const on = (x, y) => place.at(x + 0.5, y + 0.5).map((part, i) => part * room[i]);
const under = ({ clientX, clientY }) => {
	const { left, top } = layer.getBoundingClientRect();
	const at = place?.of((clientX - left) / room[0], (clientY - top) / room[1]);
	return at ? at.map((part) => inside(part - 0.5)) : null;
};

function lay() {
	if (drawing && (!isShown(drawing.element) || report()?.opened !== drawing.project)) return void setTimeout(stopMask);
	if (open && !isShown(open.element)) open = null;
	const now = drawing ?? open;
	const preview = now && document.getElementById("preview")?.getBoundingClientRect();
	place = preview?.width > 0 && !report()?.playing ? placeOf(now.clip) : null;
	cover("corners", !!place);
	if (!place) return layer.remove();
	if (!layer.isConnected) document.body.append(layer);
	room = [preview.width, preview.height];
	Object.assign(layer.style, { left: `${preview.left}px`, top: `${preview.top}px`, width: `${room[0]}px`, height: `${room[1]}px`, clipPath: cutLikePreview() });
	layer.classList.toggle("draws", !!drawing);
	if (!drawing && !drag) corners = cornersOf(open.side, { ...open, size: place.size });
	const all = drawing ? drawing.corners : corners;
	if (taken >= all.length) taken = -1;
	const open_ = drawing?.to && !drag && all.length ? [...all, [...drawing.to, 0, 0, 0, 0]] : all;
	const path = open_.length ? pathOf(open_, on, !!drawing) : "";
	body.setAttribute("d", path);
	edge.setAttribute("d", drawing ? "" : path);
	layArms(all);
	while (dots.childNodes.length > all.length) dots.lastChild.remove();
	all.forEach(([x, y], i) => {
		const dot = dots.childNodes[i] ?? dots.appendChild(draw("circle", { class: "handle", r: 5, tabindex: 0, role: "button" }));
		const [cx, cy] = on(x, y);
		dot.setAttribute("cx", cx.toFixed(1));
		dot.setAttribute("cy", cy.toFixed(1));
		dot.setAttribute("aria-label", say(`Corner ${i + 1}`, `Sudut ${i + 1}`));
		dot.classList.toggle("taken", i === taken);
	});
}

/** The two handles of the curve at the corner that was taken last. */
function layArms(all) {
	const one = all[taken];
	const has = one?.slice(2).some((cell) => Math.abs(cell) > 1e-4);
	const ends = has ? [[one[0] + one[2], one[1] + one[3]], [one[0] + one[4], one[1] + one[5]]].map((end) => on(...end)) : [];
	arms.setAttribute("d", has ? `M${ends[0]}L${on(one[0], one[1])}L${ends[1]}` : "");
	[...layer.querySelectorAll(".arm")].slice(ends.length).forEach((extra) => extra.remove());
	ends.forEach(([cx, cy], i) => {
		const dot = layer.querySelectorAll(".arm")[i] ?? layer.appendChild(draw("circle", { class: "handle arm", r: 4 }));
		dot.setAttribute("cx", cx.toFixed(1));
		dot.setAttribute("cy", cy.toFixed(1));
	});
}

/** Both handles go by the pointer, to opposite sides. */
const curved = ([x, y], [toX, toY]) => [x, y, x - toX, y - toY, toX - x, toY - y];

layer.addEventListener("pointerdown", (event) => {
	if (event.button || drag) return;
	event.preventDefault();
	event.stopPropagation();
	const start = under(event);
	if (!start) return;
	if (drawing) {
		const all = drawing.corners;
		const { left, top } = layer.getBoundingClientRect();
		const far = ([x, y]) => Math.hypot(event.clientX - left - x, event.clientY - top - y);
		// Two presses on one place are its last corner.
		const again = all.length > 0 && far(on(...all.at(-1).slice(0, 2))) < PULLED;
		if (all.length >= 3 && (again || far(on(...all[0].slice(0, 2))) <= NEAR)) return finish();
		if (again) return;
		if (all.length >= MOST) return finish();
		all.push([...start, 0, 0, 0, 0]);
		taken = all.length - 1;
	}
	const was = drawing ? drawing.corners : corners;
	drag = { pointer: event.pointerId, from: [event.clientX, event.clientY], start, was: was.map((one) => [...one]), part: "all", at: -1, moved: false };
	const dot = [...dots.childNodes].indexOf(event.target);
	const arm = [...layer.querySelectorAll(".arm")].indexOf(event.target);
	if (drawing) Object.assign(drag, { part: "curve", at: taken });
	else if (dot >= 0) Object.assign(drag, { part: event.altKey ? "curve" : "corner", at: dot });
	else if (arm >= 0) Object.assign(drag, { part: arm ? "out" : "in", at: taken });
	else if (event.target === edge && corners.length < MOST) {
		const more = withCorner(corners, start, place.size);
		corners = more.corners;
		Object.assign(drag, { part: "corner", at: more.at, was: corners.map((one) => [...one]), isNew: true });
	}
	if (drag.at >= 0) taken = drag.at;
	layer.setPointerCapture(event.pointerId);
	lay();
	if (taken >= 0) dots.childNodes[taken]?.focus({ preventScroll: true });
});
layer.addEventListener("pointermove", (event) => {
	const to = under(event);
	if (!to) return;
	if (drawing && !drag) {
		drawing.to = to;
		return lay();
	}
	if (event.pointerId !== drag?.pointer) return;
	if (!drag.moved && Math.hypot(event.clientX - drag.from[0], event.clientY - drag.from[1]) < PULLED) return;
	drag.moved = true;
	const next = drag.was.map((one) => [...one]);
	const [right, down] = [to[0] - drag.start[0], to[1] - drag.start[1]];
	const one = next[drag.at];
	if (drag.part === "all") for (const each of next) [each[0], each[1]] = [inside(each[0] + right), inside(each[1] + down)];
	else if (drag.part === "corner") [one[0], one[1]] = [inside(one[0] + right), inside(one[1] + down)];
	else if (drag.part === "curve") next[drag.at] = curved(one, to);
	else one.splice(drag.part === "in" ? 2 : 4, 2, to[0] - one[0], to[1] - one[1]);
	if (drawing) drawing.corners = next;
	else {
		corners = next;
		open?.hold(written(corners));
	}
	lay();
});
layer.addEventListener("pointerup", (event) => {
	if (event.pointerId !== drag?.pointer) return;
	const { moved, isNew } = drag;
	const text = written(corners);
	if (!drawing && open && (moved || isNew)) {
		open.side = text;
		Object.assign(open, { x: 0, y: 0, scale: 1, turn: 0 });
		open.settle(text);
	}
	drag = null;
	lay();
});
for (const lost of ["pointercancel", "lostpointercapture"])
	layer.addEventListener(lost, (event) => {
		if (event.pointerId !== drag?.pointer) return;
		drag = null;
		lay();
	});
layer.addEventListener("dblclick", (event) => {
	// The layer took the pointer, so it is the target.
	const at = [...dots.childNodes].indexOf(document.elementFromPoint(event.clientX, event.clientY));
	if (!drawing && at >= 0) without(at);
});

function settled(next) {
	corners = next;
	const text = written(corners);
	Object.assign(open, { side: text, x: 0, y: 0, scale: 1, turn: 0 });
	open.settle(text);
	lay();
}

function without(at) {
	if (corners.length <= 3) return send({ kind: "note", text: say("A shape has three corners or more.", "Bentuk butuh minimal tiga sudut.") });
	taken = -1;
	settled(corners.filter((_, i) => i !== at));
}

// Before the keys of the editor (keys.js), which are for the timeline.
window.addEventListener(
	"keydown",
	(event) => {
		if (event.ctrlKey || event.metaKey || event.isComposing) return;
		const { key } = event;
		const at = drawing || !open ? -1 : [...dots.childNodes].indexOf(document.activeElement);
		if (drawing) {
			if (key === "Escape") stopMask();
			else if (key === "Enter") finish();
			else if (key === "Backspace") drawing.corners.pop();
			else return;
			lay();
		} else if (at < 0) return;
		else if (key === "Delete" || key === "Backspace") without(at);
		else {
			const step = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] }[key];
			if (!step) return;
			settled(corners.map((one, i) => (i === at ? [inside(one[0] + step[0]), inside(one[1] + step[1]), ...one.slice(2)] : one)));
		}
		event.preventDefault();
		event.stopImmediatePropagation();
	},
	true,
);
onFrame(lay);
