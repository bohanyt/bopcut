// The part "corners" of a panel: a mask of a shape of one's own. It is drawn over the preview, a corner with each press, and its
// corners can be dragged there as long as its settings are open.
import { report, send, wake, where } from "./bridge.js";
import { cornersOf, MOST, pathOf, withCorner, written } from "./corner-path.js";
import { toEditor, typesIn } from "./keys.js";
import { cover, isPicking } from "./over.js";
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
const ARROWS = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] };
/** No corner lies further from the middle of the picture (`shape_drawn` in looks/mask.blood). */
const FAR = 8;
/** Two presses on a corner within this time take it away. */
const TWICE = 400;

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
/** The shapes of the other masks that are open. A press on one takes it. */
const others = draw("g");
layer.append(ground, others, body, edge, arms, dots);

const isShown = (element) => element.isConnected && element.getClientRects().length > 0;
const inside = (value) => Math.min(FAR, Math.max(-FAR, value));

/** The settings that are on the page, and the ones whose corners are shown: `{ element, key, clip, label, side, x, y, scale, turn, hold(text), settle(text) }`. */
const shown = new Set();
let all = [];
let open = null;
/** The shape that is being drawn: `{ element, clip, done(text), ends(), corners, to, project }`. */
let drawing = null;
let corners = [];
/** Which corner was taken last. */
let taken = -1;
/** While the pointer is down: `{ pointer, start, was, part, at }`. */
let drag = null;
/** An arrow key is down: the step ends with it. */
let isStepping = false;
/** The corner that was pressed last, and when. */
let pressed = { at: -1, time: 0 };

/** The settings of such a mask are on the page. Called after every frame, as long as they are, and before `drawCorners`. */
export const showCorners = (given) => isShown(given.element) && shown.add(given);

/** Lays them over the preview. Called after every frame. */
export function drawCorners() {
	all = [...shown];
	shown.clear();
	// A panel makes its parts anew when one comes or goes, so they are known by their keys.
	const next = all.find((one) => one === open) ?? all.find(({ key }) => key === open?.key) ?? all[0] ?? null;
	if (next?.key !== open?.key || next?.clip !== open?.clip) {
		drop();
		leaveDots();
	}
	open = next;
	lay();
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
	if (!was) return;
	drawing = drag = null;
	was.ends();
	lay();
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
	// What is drawn is for the clip that was selected then.
	if (drawing && (!isShown(drawing.element) || report()?.opened !== drawing.project || !(where().picked ?? []).includes(drawing.clip))) return void setTimeout(stopMask);
	const now = drawing ?? open;
	const preview = now && document.getElementById("preview")?.getBoundingClientRect();
	place = preview?.width > 0 && !report()?.playing && (drawing || !isPicking()) ? placeOf(now.clip) : null;
	cover("corners", !!place, { shares: !drawing });
	if (!place) {
		drop();
		return layer.remove();
	}
	if (!layer.isConnected) document.body.append(layer);
	room = [preview.width, preview.height];
	Object.assign(layer.style, { left: `${preview.left}px`, top: `${preview.top}px`, width: `${room[0]}px`, height: `${room[1]}px`, clipPath: cutLikePreview() });
	layer.classList.toggle("draws", !!drawing);
	const shapeOf = (one) => cornersOf(one.side, { ...one, size: place.size });
	if (!drawing && !drag && !isStepping) corners = shapeOf(open);
	const those = drawing ? drawing.corners : corners;
	if (taken >= those.length) taken = -1;
	const line = drawing?.to && !drag && those.length ? [...those, [...drawing.to, 0, 0, 0, 0]] : those;
	const path = line.length ? pathOf(line, on, !!drawing) : "";
	const rest = drawing ? [] : all.filter((one) => one !== open && one.clip === open.clip);
	others.replaceChildren(...rest.map((one) => Object.assign(draw("path", { class: "other", d: pathOf(shapeOf(one), on) }), { given: one })));
	body.setAttribute("d", path);
	edge.setAttribute("d", drawing ? "" : path);
	layArms(those);
	while (dots.childNodes.length > those.length) dots.lastChild.remove();
	those.forEach(([x, y], i) => {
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

/** No corner is the one that the keys are for. */
function leaveDots() {
	taken = -1;
	if (dots.contains(document.activeElement)) document.activeElement.blur();
}

/** The drag is over, however it ended, and so is the step of an arrow that is still down. What was moved stays. */
function drop() {
	const isMoved = isStepping || drag?.moved || drag?.isNew;
	drag = null;
	isStepping = false;
	if (!isMoved || drawing || !open) return;
	const [{ settle }, text] = [open, written(corners)];
	// It can end in the middle of a frame.
	setTimeout(() => settle(text));
}

layer.addEventListener("pointerdown", (event) => {
	if (event.button || drag) return;
	event.preventDefault();
	event.stopPropagation();
	const other = event.target.given;
	if (other) {
		rest();
		open = other;
		leaveDots();
	}
	// The film can have changed without a frame since.
	lay();
	const start = place && under(event);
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
	const to = place && under(event);
	if (!to) return;
	if (drawing && !drag) {
		drawing.to = to;
		return lay();
	}
	if (event.pointerId !== drag?.pointer) return;
	if (!event.buttons) return drop();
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
	const { moved, isNew, part, at } = drag;
	drop();
	if (drawing) return lay();
	const isPress = !moved && !isNew && part === "corner";
	const isTwice = isPress && pressed.at === at && event.timeStamp - pressed.time < TWICE;
	pressed = isPress && !isTwice ? { at, time: event.timeStamp } : { at: -1, time: 0 };
	if (isTwice) without(at);
});
for (const lost of ["pointercancel", "lostpointercapture"]) layer.addEventListener(lost, (event) => event.pointerId === drag?.pointer && drop());
window.addEventListener("blur", () => {
	drop();
	rest();
});

/** The frame after it shows what became of it. */
function settled(next) {
	corners = next;
	open.settle(written(next));
	wake();
}

function without(at) {
	if (corners.length <= 3) return send({ kind: "note", text: say("A shape has three corners or more.", "Bentuk butuh minimal tiga sudut.") });
	taken = -1;
	settled(corners.filter((_, i) => i !== at));
}

/** The arrow is let go: all that it moved is one step. */
function rest() {
	if (!isStepping) return;
	isStepping = false;
	if (open) settled(corners);
}
window.addEventListener("keyup", ({ key }) => key.startsWith("Arrow") && rest(), true);

// Before the keys of the editor (keys.js), which are for the timeline.
window.addEventListener(
	"keydown",
	(event) => {
		if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
		const { key, target } = event;
		const at = drawing || !open ? -1 : [...dots.childNodes].indexOf(document.activeElement);
		if (drawing) {
			if (typesIn(target) || document.querySelector("dialog:modal, #menu:not([hidden])")) return;
			if (key === "Escape") stopMask();
			// The clip is not at the playhead: the other keys are the timeline's.
			else if (!place) return;
			else if (key === "Enter") finish();
			else if (key === "Backspace" || key === "Delete") drawing.corners.pop();
			else return;
			lay();
		} else if (at < 0) return;
		else if ((key === "Delete" || key === "Backspace") && !event.shiftKey) without(at);
		else if (ARROWS[key] && !event.shiftKey) {
			const [right, down] = ARROWS[key];
			isStepping = true;
			corners = corners.map((one, i) => (i === at ? [inside(one[0] + right), inside(one[1] + down), ...one.slice(2)] : one));
			open.hold(written(corners));
			lay();
		} else if (key.length === 1) {
			// The letters and Space are the editor's from here too.
			toEditor(event);
		} else return;
		event.preventDefault();
		event.stopImmediatePropagation();
	},
	true,
);
