// The part "face" of a panel, opened: the whole picture of a clip over the preview, to draw a box around the face in it
// and to say which half of the frame it goes to. The panel gets both as one text when it is done.
import { inBox, LEAST, pulled } from "./box.js";
import { onFrame, report, send, wake, where } from "./bridge.js";
import { withFrame } from "./frames.js";
import { media } from "./media.js";
import { sign } from "./signs.js";
import { openOver, standOver, takeOver } from "./stand.js";
import { panelDid } from "./wants.js";
import { say } from "./words.js";

const SVG = "http://www.w3.org/2000/svg";
/** The handles, as the sides they pull. */
const HANDLES = [[0, -1], [1, 0], [0, 1], [-1, 0], [-1, -1], [1, -1], [1, 1], [-1, 1]];
const CURSORS = ["ns-resize", "ew-resize", "ns-resize", "ew-resize", "nwse-resize", "nesw-resize", "nwse-resize", "nesw-resize"];
/** A way of the pointer shorter than this, in points, draws no box. */
const DRAWN = 5;
/** The picture is drawn no larger than this. */
const MOST = 1280;
/** Of a hundred parts of the height, those of the game: the least, the most, and what a new one begins with. */
const GAME = [30, 80, 60];
/** The box of who has no pointer. */
const FIRST = [0.35, 0.35, 0.3, 0.3];
/** How large the box is that comes with a click: about what the camera in a corner takes. */
const CAMERA = [0.28, 0.28];

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
const draw = (tag, given = {}) => {
	const made = document.createElementNS(SVG, tag);
	for (const [name, value] of Object.entries(given)) made.setAttribute(name, value);
	return made;
};
const share = (value) => Math.min(1, Math.max(0, value));

/** What is open: `{ given, file, project, rect, side, game }`; `rect` is null until a box is drawn. */
let now = null;
let made = null;

function build() {
	const button = (does, act, className = "") => {
		const one = make("button", { type: "button", className });
		one.dataset.does = does;
		one.addEventListener("click", (event) => {
			act();
			// A press with the pointer leaves the keys with the card: Enter is done.
			if (event.detail > 0 && now) made.card.focus({ preventScroll: true });
		});
		return one;
	};
	const title = make("h2");
	const close = button("close", shutHalves, "signed");
	close.append(sign("close"));
	const canvas = make("canvas");
	const ask = make("span", { className: "ask" });
	const layer = draw("svg");
	const shade = draw("path", { class: "shade", "fill-rule": "evenodd" });
	const box = draw("rect", { class: "box", tabindex: 0, role: "group" });
	const handles = HANDLES.map((_, i) => draw("circle", { class: "handle", r: 5, style: `cursor: ${CURSORS[i]}` }));
	layer.append(shade, box, ...handles);
	const whole = make("div", { className: "whole" }, canvas, layer);
	const picture = make("div", { className: "picture" }, whole);
	const sides = ["bottom", "top"].map((side) =>
		button(side, () => {
			now.side = side;
			show();
		}),
	);
	const done = button("done", finish, "go");
	const tall = make("input", { type: "range", min: GAME[0], max: GAME[1], step: 1 });
	tall.addEventListener("input", () => {
		now.game = Number(tall.value);
		show();
	});
	const told = make("span");
	const choice = make("div", { className: "sides", role: "group" }, ...sides);
	const card = make("section", { id: "halves", tabIndex: -1, hidden: true }, make("header", {}, title, ask, close), picture, make("footer", {}, choice, make("label", { className: "tall" }, told, tall), make("span", { className: "space" }), done));
	document.body.append(card);

	/** While it is pressed: where that began, the box then, and the sides that are pulled. */
	let drag = null;
	const under = ({ clientX, clientY }) => {
		const { left, top, width, height } = layer.getBoundingClientRect();
		return [(clientX - left) / width, (clientY - top) / height];
	};
	layer.addEventListener("pointerdown", (event) => {
		if (event.button || !now) return;
		event.preventDefault();
		const handle = handles.indexOf(event.target);
		const isNew = handle < 0 && event.target !== box;
		drag = { start: under(event), from: [event.clientX, event.clientY], was: now.rect, isNew, sides: handle < 0 ? null : HANDLES[handle] };
		layer.setPointerCapture(event.pointerId);
		card.focus({ preventScroll: true });
	});
	layer.addEventListener("pointermove", (event) => {
		if (!drag || !now) return;
		const to = under(event);
		if (!drag.isNew) now.rect = pulled(drag.was, drag.sides, [to[0] - drag.start[0], to[1] - drag.start[1]]);
		else if (drag.drawn || Math.hypot(event.clientX - drag.from[0], event.clientY - drag.from[1]) >= DRAWN) {
			drag.drawn = true;
			now.rect = between(drag.start.map(share), to.map(share));
		}
		show();
	});
	layer.addEventListener("pointerup", () => {
		// A click beside the box is meant as "here it is": the box goes there, or comes, as large as a camera usually is.
		if (!drag?.isNew || drag.drawn || !now) return;
		now.rect = around(drag.start, now.rect?.slice(2) ?? CAMERA);
		show();
	});
	layer.addEventListener("lostpointercapture", () => (drag = null));
	return { card, title, close, canvas, ask, layer, shade, box, handles, whole, picture, sides, done, choice, tall, told };
}

/** A box of this size with a point in its middle, as far as it lies within the picture. */
const around = (point, size) => [...point.map((at, i) => Math.min(1 - size[i], Math.max(0, at - size[i] / 2))), ...size];

/** The box between two corners, never too small to take hold of. */
function between(a, b) {
	const [wide, high] = [0, 1].map((i) => Math.max(LEAST, Math.abs(a[i] - b[i])));
	return [Math.min(a[0], b[0], 1 - wide), Math.min(a[1], b[1], 1 - high), wide, high];
}

/**
 * Opens it for a part: `{ element, label, media, second, side, done(text) }`. `side` is what `done` gets: the box in
 * shares of the picture, where the face goes, and how much of the height the game has where that is not a half, "0.75 0.6
 * 0.25 0.4 bottom 60"; empty without one.
 */
export function openHalves(given) {
	const file = media.get(given.media);
	if (now?.given.element === given.element) return shutHalves();
	takeOver(shutHalves);
	shutHalves();
	if (!file) return send({ kind: "note", text: say("This file is not open here.", "File ini tidak terbuka di sini.") });
	if (report()?.playing) send({ kind: "pause" });
	made ??= build();
	const words = (given.side ?? "").split(" ");
	const rect = words.slice(0, 4).map(Number);
	const isDrawn = words.length >= 5 && rect.every(Number.isFinite);
	now = { given, file, picked: String(where().picked), project: report()?.opened, rect: isDrawn ? rect : null, side: words[4] === "top" ? "top" : "bottom", game: isDrawn ? Number(words[5] ?? 50) : GAME[2] };
	const { card, title, close, ask, canvas, picture, sides, done, choice, box } = made;
	title.textContent = given.label;
	card.ariaLabel = given.label;
	close.ariaLabel = say("Cancel", "Batal");
	ask.textContent = say("Draw a box around the face", "Gambar kotak di sekitar muka");
	choice.ariaLabel = say("Where the face goes", "Letak muka");
	[sides[0].textContent, sides[1].textContent] = [say("Face below", "Muka di bawah"), say("Face above", "Muka di atas")];
	done.textContent = say("Done", "Selesai");
	box.setAttribute("aria-label", say("Face", "Muka"));
	given.element.ariaPressed = "true";
	openOver(card, true);
	delete picture.dataset.why;
	const { width = 640, height = 360 } = file;
	const scale = Math.min(1, MOST / width);
	canvas.width = Math.max(1, Math.round(width * scale));
	canvas.height = Math.max(1, Math.round(height * scale));
	const mine = now;
	withFrame(file, given.second, (paint) => {
		if (now === mine) paint(canvas.getContext("2d"), canvas.width, canvas.height);
	}).catch((error) => {
		if (now === mine) picture.dataset.why = say(`The picture can't be read: ${error.message}`, `Gambarnya tidak terbaca: ${error.message}`);
	});
	show();
	// The panel gives the keys back to the timeline after a press.
	setTimeout(() => now === mine && card.focus({ preventScroll: true }));
	wake();
}

/** The same for a clip without a panel, as the editor asks for it: from the menu of the clip or the bar under the preview. */
export function halvesOf(clip, media, second, ...side) {
	const text = (value) => {
		// Something else may have been selected by then.
		send({ kind: "pickIn", clips: [clip], more: false });
		panelDid({ place: "settings", feature: "place", does: "typed", key: "halves", text: value, held: false });
	};
	openHalves({ element: { isConnected: true }, label: say("Game and face", "Game dan muka"), media, second: Number(second), side: side.join(" "), done: text });
}

export function shutHalves() {
	if (!now) return;
	const { element } = now.given;
	const had = made.card.contains(document.activeElement);
	now = null;
	element.ariaPressed = "false";
	openOver(made.card, false);
	if (had) document.getElementById("surface").focus({ preventScroll: true });
	wake();
}

function finish() {
	if (!now?.rect) return;
	const { given, rect, side, game } = now;
	shutHalves();
	given.done([...rect.map((one) => Number(one.toFixed(4))), side, ...(game === 50 ? [] : [game])].join(" "));
}

/** Lays the picture into the card, as large as goes, and the box on it. */
function show() {
	if (!now) return;
	const { card, canvas, picture, whole, layer, shade, box, handles, ask, sides, done, tall, told } = made;
	standOver(card);
	const times = Math.min(picture.clientWidth / canvas.width, picture.clientHeight / canvas.height);
	const [wide, high] = [Math.floor(canvas.width * times), Math.floor(canvas.height * times)];
	Object.assign(whole.style, { width: `${wide}px`, height: `${high}px` });
	const { rect, side, game } = now;
	tall.value = game;
	told.textContent = say(`Game height: ${game}%`, `Tinggi game: ${game}%`);
	layer.classList.toggle("empty", !rect);
	ask.hidden = !!rect;
	sides.forEach((one) => (one.ariaPressed = String(one.dataset.does === side)));
	done.disabled = !rect;
	if (!rect) return;
	const [x, y, w, h] = [rect[0] * wide, rect[1] * high, rect[2] * wide, rect[3] * high].map((one) => Number(one.toFixed(1)));
	shade.setAttribute("d", `M0 0H${wide}V${high}H0ZM${x} ${y}h${w}v${h}h${-w}Z`);
	for (const [name, value] of Object.entries({ x, y, width: w, height: h })) box.setAttribute(name, value);
	HANDLES.forEach((spot, i) => {
		const [cx, cy] = inBox(rect, spot);
		handles[i].setAttribute("cx", (cx * wide).toFixed(1));
		handles[i].setAttribute("cy", (cy * high).toFixed(1));
	});
}

// Before the keys of the editor (keys.js), which are for the timeline.
window.addEventListener(
	"keydown",
	(event) => {
		if (!now || event.isComposing || document.querySelector("dialog:modal, #menu:not([hidden])")) return;
		const { target, key } = event;
		const isMine = made.card.contains(target);
		if (key === "Escape" && (isMine || !target.matches?.("input, textarea, select"))) shutHalves();
		else if (!isMine || event.ctrlKey || event.metaKey || event.altKey || key === "Tab") return;
		else if ((key === "Enter" || key === " ") && target.localName === "button") return event.stopImmediatePropagation();
		else if (target === made.tall && /^(Arrow|Home$|End$|Page)/.test(key)) return event.stopImmediatePropagation();
		else if (key === "Enter") finish();
		else {
			const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
			// The arrows move the box, with Shift its right and lower side.
			if (step) now.rect = now.rect ? pulled(now.rect, event.shiftKey ? [1, 1] : null, step.map((one) => one * LEAST)) : FIRST;
			show();
		}
		event.preventDefault();
		event.stopImmediatePropagation();
	},
	true,
);

onFrame(({ state }) => {
	if (!now) return;
	// Another clip was selected, or the panel went. The listener is called in the middle of a frame.
	if (state.opened !== now.project || state.playing || !now.given.element.isConnected || String(where().picked) !== now.picked) return void setTimeout(shutHalves);
	show();
});
