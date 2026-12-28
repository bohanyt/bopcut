// What a panel draws over the preview: the box of a part "area", and the cross of a part "pick" (contracts/features.md,
// "A panel"). Both are on one clip, and lie on its picture however that is placed, scaled and turned.
import { withFrame } from "./frames.js";
import { media, SECOND } from "./media.js";
import { placeOf } from "./placed.js";
import { send } from "./bridge.js";
import { say } from "./words.js";

const SVG = "http://www.w3.org/2000/svg";
/** No box is smaller, as a share of the picture. */
const LEAST = 0.01;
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
const box = draw("polygon", { class: "box", tabindex: 0, role: "group" });
const handles = HANDLES.map(() => draw("circle", { class: "handle", r: 5 }));
layer.append(outline, box, ...handles);
layer.style.display = "none";

/** The part "area" that is on the page: `{ element, clip, now(), hold(rect), settle(rect), label }`. */
let area = null;
/** The press that waits for a click: `{ element, clip, color, done(text), ends() }`. */
let picking = null;
/** While the box is dragged: what is held and where it was. */
let drag = null;

const isShown = (element) => element.isConnected && element.getClientRects().length > 0;

/** The box of an area is there as long as its element is on the page. */
export function showArea(given) {
	if (!area || !isShown(area.element) || area.element === given.element) area = given;
}

export function pick(given) {
	stopPicking();
	picking = given;
	drawOver();
}

export function stopPicking() {
	const was = picking;
	picking = null;
	was?.ends();
	drawOver();
}

/** Lays it over the preview. Called after every frame. */
export function drawOver() {
	if (picking && !isShown(picking.element)) return stopPicking();
	if (area && !isShown(area.element)) area = null;
	const one = picking ?? area;
	const preview = one && document.getElementById("preview")?.getBoundingClientRect();
	const place = preview?.width > 0 ? placeOf(one.clip) : null;
	layer.style.display = place ? "" : "none";
	if (!place) return;
	if (!layer.isConnected) document.body.append(layer);
	const { left, top, width, height } = preview;
	Object.assign(layer.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
	const on = (x, y) => {
		const [right, down] = place.at(x, y);
		return [right * width, down * height];
	};
	const around = (x, y, w, h) => [on(x, y), on(x + w, y), on(x + w, y + h), on(x, y + h)].map((point) => point.map((v) => v.toFixed(1)).join()).join(" ");
	layer.classList.toggle("picks", !!picking);
	outline.setAttribute("points", around(0, 0, 1, 1));
	box.style.display = picking ? "none" : "";
	for (const handle of handles) handle.style.display = picking ? "none" : "";
	if (picking) return;
	const [x, y, w, h] = drag?.rect ?? area.now();
	box.setAttribute("points", around(x, y, w, h));
	box.setAttribute("aria-label", area.label);
	HANDLES.forEach(([right, down], i) => {
		const [cx, cy] = on(x + (w * (right + 1)) / 2, y + (h * (down + 1)) / 2);
		handles[i].setAttribute("cx", cx.toFixed(1));
		handles[i].setAttribute("cy", cy.toFixed(1));
	});
}

/** The place of the clip's picture under the pointer. */
function under(event, clip) {
	const { left, top, width, height } = layer.getBoundingClientRect();
	return placeOf(clip)?.of((event.clientX - left) / width, (event.clientY - top) / height) ?? null;
}

const moved = ([x, y, w, h], dx, dy) => [cut(x + dx, 0, 1 - w), cut(y + dy, 0, 1 - h), w, h];
function pulled([x, y, w, h], [right, down], dx, dy) {
	let [from, to] = [x, x + w];
	let [top, foot] = [y, y + h];
	if (right < 0) from = cut(from + dx, 0, to - LEAST);
	if (right > 0) to = cut(to + dx, from + LEAST, 1);
	if (down < 0) top = cut(top + dy, 0, foot - LEAST);
	if (down > 0) foot = cut(foot + dy, top + LEAST, 1);
	return [from, top, to - from, foot - top];
}

layer.addEventListener("pointerdown", (event) => {
	if (event.button !== 0) return;
	event.preventDefault();
	event.stopPropagation();
	if (picking) return void take(event);
	if (!area) return;
	const handle = handles.indexOf(event.target);
	if (handle < 0 && event.target !== box) return;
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
	const [dx, dy] = [now[0] - drag.start[0], now[1] - drag.start[1]];
	drag.rect = drag.sides ? pulled(drag.was, drag.sides, dx, dy) : moved(drag.was, dx, dy);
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
	const [dx, dy] = step.map((one) => one * LEAST);
	area.settle(event.shiftKey ? pulled(area.now(), [1, 1], dx, dy) : moved(area.now(), dx, dy));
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
	const at = under(event, clip);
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
	const { width, height } = file;
	const ink = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
	await withFrame(file, (time ?? 0) / SECOND, (paint) => paint(ink, width, height));
	const [left, top] = [cut(Math.floor(x * width) - 1, 0, width - 3), cut(Math.floor(y * height) - 1, 0, height - 3)];
	const { data } = ink.getImageData(left, top, 3, 3);
	const mean = [0, 1, 2].map((c) => Math.round(data.reduce((sum, value, i) => (i % 4 === c ? sum + value : sum), 0) / 9));
	return `#${mean.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}
