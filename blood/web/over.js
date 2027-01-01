// What a panel draws over the preview: the box of a part "area", and the cross of a part "pick" (contracts/features.md,
// "A panel"). Both are on one clip, and lie on its picture however that is placed, scaled and turned.
import { inBox, LEAST, pulled } from "./box.js";
import { withFrame } from "./frames.js";
import { media, SECOND } from "./media.js";
import { placeOf } from "./placed.js";
import { send, wake } from "./bridge.js";
import { cutLikePreview } from "./stand.js";
import { say } from "./words.js";

const SVG = "http://www.w3.org/2000/svg";
/** The handles, as the sides they pull: the corners after the edges, so that they lie on top. */
const HANDLES = [[0, -1], [1, 0], [0, 1], [-1, 0], [-1, -1], [1, -1], [1, 1], [-1, 1]];
const cut = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const draw = (tag, given = {}) => {
	const made = document.createElementNS(SVG, tag);
	for (const [name, value] of Object.entries(given)) made.setAttribute(name, value);
	return made;
};

const layer = draw("svg", { id: "over" });
const outline = draw("polygon", { class: "outline" });
/** What the box is around, when that is not the box itself: places in it from -1 to 1. */
const SHAPES = {
	diamond: [[0, -1], [1, 0], [0, 1], [-1, 0]],
	ellipse: Array.from({ length: 60 }, (_, i) => [Math.cos((i / 30) * Math.PI), Math.sin((i / 30) * Math.PI)]),
};
const shape = draw("polygon", { class: "shape" });
const box = draw("polygon", { class: "box", tabindex: 0, role: "group" });
const handles = HANDLES.map(() => draw("circle", { class: "handle", r: 5 }));
/** The boxes of the other areas on the page. */
const others = draw("g");
layer.append(outline, others, box, shape, ...handles);
layer.style.display = "none";

/** The parts "area" that are on the page: `{ element, key, clip, now(), hold(rect), settle(rect), label, turn?, loose?, shape? }`. */
const areas = new Set();
/** The one of them that has the handles: the first, until one more comes or another is pressed. */
let area = null;
/** What was there at the last frame: the clip, and the keys of its areas. */
let laid = [];
/** The press that waits for a click: `{ element, clip, color, done(text), ends() }`. */
let picking = null;
/** While the box is dragged: what is held and where it was. */
let drag = null;

const isShown = (element) => element.isConnected && element.getClientRects().length > 0;

/** What else covers the preview, as while a shape is drawn there (drawing.js), and whether the boxes here stay beside it. */
let covered = false;
const covering = new Map();
/** `who` puts something there, or takes it away. */
export function cover(who, now, { shares = false } = {}) {
	if (now ? covering.get(who) === shares : !covering.has(who)) return;
	if (now) covering.set(who, shares);
	else covering.delete(who);
	covered = [...covering.values()].includes(false);
	drawOver();
}
/** Whether a color or a point is picked from the picture. */
export const isPicking = () => !!picking;

/** Whether a panel has something over the preview: the handles stay away then. */
export const isBusy = () => covering.size > 0 || !!(picking ?? area);

/** While a value of a panel is on its way, what is drawn is another size than the box around it knows. */
let changing = false;
export const isChanging = () => changing;
export function setChanging(now) {
	changing = now;
}

/** The box of an area is there as long as its element is on the page. */
export function showArea(given) {
	if (areas.has(given) || !isShown(given.element)) return;
	areas.add(given);
	area ??= given;
}

/** Leaves out what went from the page, and finds the one that has the handles. A panel makes its parts anew when one
 *  comes or goes, so they are known by their keys. */
function sortAreas() {
	for (const one of areas) if (!isShown(one.element)) areas.delete(one);
	const all = [...areas];
	const now = [all[0]?.clip, ...all.map(({ key }) => key)];
	if (String(now) !== String(laid) || !areas.has(area)) {
		const came = laid.length > 1 && now[0] === laid[0] ? all.filter(({ key }) => !laid.includes(key, 1)) : [];
		area = came.at(-1) ?? all.find(({ key }) => key === area?.key) ?? all[0] ?? null;
	}
	laid = now;
}

export function pick(given) {
	stopPicking();
	picking = given;
	drawOver();
	// What lies there gives way with the next frame.
	wake();
}

export function stopPicking() {
	const was = picking;
	picking = null;
	was?.ends();
	drawOver();
	if (was) wake();
}

/** Called when something came over the preview or went. */
const listeners = new Set();
export const onOver = (listener) => listeners.add(listener);
let was = false;

/** Lays it over the preview. Called after every frame. */
export function drawOver() {
	layOver();
	if (was === isBusy()) return;
	was = isBusy();
	for (const listener of listeners) listener();
}

function layOver() {
	if (picking && !isShown(picking.element)) return stopPicking();
	if (!drag) sortAreas();
	const one = picking ?? area;
	const preview = one && document.getElementById("preview")?.getBoundingClientRect();
	const place = preview?.width > 0 && !covered ? placeOf(one.clip) : null;
	layer.style.display = place ? "" : "none";
	if (!place) return;
	if (!layer.isConnected) document.body.append(layer);
	const { left, top, width, height } = preview;
	Object.assign(layer.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`, clipPath: cutLikePreview() });
	const on = (x, y) => {
		const [right, down] = place.at(x, y);
		return [right * width, down * height];
	};
	const written = (points) => points.map((point) => on(...point).map((v) => v.toFixed(1)).join()).join(" ");
	layer.classList.toggle("picks", !!picking);
	outline.setAttribute("points", written([[0, 0], [1, 0], [1, 1], [0, 1]]));
	box.style.display = picking ? "none" : "";
	for (const handle of handles) handle.style.display = picking ? "none" : "";
	layOthers(written);
	const inside = picking ? null : SHAPES[area.shape];
	shape.style.display = inside ? "" : "none";
	if (picking) return;
	const rect = drag?.rect ?? area.now();
	const how = { size: place.size, turn: area.turn };
	const at = (spot) => inBox(rect, spot, how);
	box.setAttribute("points", written([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(at)));
	box.setAttribute("aria-label", area.label);
	if (inside) shape.setAttribute("points", written(inside.map(at)));
	HANDLES.forEach((side, i) => {
		const [cx, cy] = on(...at(side));
		handles[i].setAttribute("cx", cx.toFixed(1));
		handles[i].setAttribute("cy", cy.toFixed(1));
	});
}

/** The boxes without handles. A press on one takes it. */
function layOthers(written) {
	const rest = picking ? [] : [...areas].filter((one) => one !== area && one.clip === area.clip);
	while (others.childNodes.length > rest.length) others.lastChild.remove();
	rest.forEach((one, i) => {
		const made = others.childNodes[i] ?? others.appendChild(draw("polygon", { class: "other" }));
		made.area = one;
		const how = { size: placeOf(one.clip)?.size, turn: one.turn };
		made.setAttribute("points", written([[-1, -1], [1, -1], [1, 1], [-1, 1]].map((spot) => inBox(one.now(), spot, how))));
	});
}

/** The place of the clip's picture under the pointer: of its box, or with "from" of what is seen there. */
function under(event, clip, way = "of") {
	const { left, top, width, height } = layer.getBoundingClientRect();
	return placeOf(clip)?.[way]((event.clientX - left) / width, (event.clientY - top) / height) ?? null;
}

/** The box after a way of the pointer or of the keys. */
const pull = (rect, sides, way) => pulled(rect, sides, way, { size: placeOf(area.clip)?.size, turn: area.turn, loose: area.loose });

layer.addEventListener("pointerdown", (event) => {
	if (event.button !== 0) return;
	event.preventDefault();
	event.stopPropagation();
	if (picking) return void take(event);
	if (!area) return;
	const other = event.target.area;
	if (other) {
		area = other;
		drawOver();
	}
	const handle = handles.indexOf(event.target);
	if (handle < 0 && event.target !== box && !other) return;
	const start = under(event, area.clip);
	if (!start) return;
	box.focus({ preventScroll: true });
	const was = area.now();
	drag = { start, was, rect: was, sides: handle < 0 ? null : HANDLES[handle] };
	layer.setPointerCapture(event.pointerId);
});
layer.addEventListener("pointermove", (event) => {
	if (!drag || !area) return;
	const now = under(event, area.clip);
	if (!now) return;
	drag.rect = pull(drag.was, drag.sides, [now[0] - drag.start[0], now[1] - drag.start[1]]);
	area.hold(drag.rect);
	drawOver();
});
for (const kind of ["pointerup", "pointercancel"])
	layer.addEventListener(kind, () => {
		const was = drag;
		drag = null;
		if (was && area && String(was.rect) !== String(was.was)) area.settle(was.rect);
	});
// With the keys: the arrows move the box, with Shift its right and lower side.
box.addEventListener("keydown", (event) => {
	const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
	if (!step || !area || event.ctrlKey || event.metaKey || event.altKey) return;
	event.preventDefault();
	event.stopPropagation();
	area.settle(pull(area.now(), event.shiftKey ? [1, 1] : null, step.map((one) => one * LEAST)));
});
window.addEventListener(
	"keydown",
	(event) => {
		if (!picking || event.key !== "Escape") return;
		event.preventDefault();
		event.stopImmediatePropagation();
		stopPicking();
	},
	true,
);

/** The click a press waited for. */
async function take(event) {
	const { clip, color, done } = picking;
	const place = placeOf(clip);
	const at = under(event, clip, "from");
	stopPicking();
	if (!at || at.some((share) => share < 0 || share > 1)) return;
	const words = at.map((share) => String(Number(share.toFixed(4))));
	try {
		if (color) words.push(await colorAt(place, at));
		done(words.join(" "));
	} catch (error) {
		send({ kind: "note", text: say(`The color can't be read: ${error.message}`, `Warnanya tidak terbaca: ${error.message}`) });
	}
}

/** The colour of a file at a place, as its neighbours have it on average: a single dot is mostly noise. */
async function colorAt({ name, time }, [x, y]) {
	const file = media.get(name);
	if (!file) throw Error(say("the file is gone", "filenya tidak ada"));
	// A project from a folder may not say how large its files are.
	const { width = 640, height = 360 } = file;
	const ink = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
	await withFrame(file, (time ?? 0) / SECOND, (paint) => paint(ink, width, height));
	const [left, top] = [cut(Math.floor(x * width) - 1, 0, width - 3), cut(Math.floor(y * height) - 1, 0, height - 3)];
	const { data } = ink.getImageData(left, top, 3, 3);
	const mean = [0, 1, 2].map((c) => Math.round(data.reduce((sum, value, i) => (i % 4 === c ? sum + value : sum), 0) / 9));
	return `#${mean.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}
