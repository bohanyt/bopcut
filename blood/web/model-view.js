// A 3D model of the bin, seen before it is placed: large over the preview, turned with the pointer or the arrow keys.
// What is added stands as it was seen: the same side, with the same animation. How near one looked is not part of that.
import { newDrop, placeFile } from "./bin.js";
import { onFrame, report, send, wake } from "./bridge.js";
import { bringFromFolder, isInFolder } from "./folders.js";
import { media } from "./media.js";
import { sign } from "./signs.js";
import { animationTime, modelOf } from "./space/settings.js";
import { openOver, standOver, takeOver } from "./stand.js";
import { say } from "./words.js";

/** Degrees that a point of the way of the pointer turns it, and an arrow key. */
const [BY_POINT, BY_KEY] = [0.5, 15];
/** And by itself in a second. */
const BY_ITSELF = 30;
/** How far the camera is: where that of a clip stands, and how near and far it goes here. */
const [REST, NEAR, FAR] = [3.5, 0.6, 14];
/** Its picture has no more pixels than this for a point of the page. */
const SHARPEST = 2;

const make = (tag, properties = {}, ...inside) => {
	const made = Object.assign(document.createElement(tag), properties);
	made.append(...inside);
	return made;
};
const clamp = (value, least, most) => Math.min(Math.max(value, least), most);

/**
 * What is open: `{ id, file, project, painter, model, side: [x, y], away, moved: [x, y], name, plays, at, since, turns }`. `side`
 * is how it is turned, in degrees; `away` and `moved` are the camera's; `at` is the second of its animation at `since`.
 */
let now = null;
let made = null;

function build() {
	const button = (does, act, className = "") => {
		const one = make("button", { type: "button", className });
		one.dataset.does = does;
		one.addEventListener("click", (event) => {
			act();
			// A press with the pointer leaves the keys with the window.
			if (event.detail > 0 && now) made.box.focus({ preventScroll: true });
		});
		return one;
	};
	const title = make("h2");
	const close = button("close", shut, "signed");
	close.append(sign("close"));
	const canvas = make("canvas");
	canvas.setAttribute("role", "img");
	const picture = make("div", { className: "picture" }, canvas);
	const play = button("play", playOrPause, "signed");
	const names = make("select");
	const around = button("around", turnItself, "signed");
	around.append(sign("turn-again"));
	const reset = button("reset", () => show({ side: [0, 0], away: REST, moved: [0, 0] }));
	const add = button("add", place, "go");
	const box = make("section", { id: "model-view", tabIndex: -1, hidden: true }, make("header", {}, title, close), picture, make("footer", {}, play, names, make("span", { className: "space" }), around, reset, add));
	document.body.append(box);

	names.addEventListener("change", () => {
		Object.assign(now, { name: names.value, at: 0, since: performance.now() });
		show();
	});
	let from = null;
	canvas.addEventListener("pointerdown", (event) => {
		if (event.button) return;
		from = [event.clientX, event.clientY];
		canvas.setPointerCapture(event.pointerId);
	});
	canvas.addEventListener("pointermove", (event) => {
		if (!from || !now) return;
		const by = [event.clientX - from[0], event.clientY - from[1]];
		from = [event.clientX, event.clientY];
		now.turns = false;
		if (event.shiftKey) move(...by);
		else turn(by[0] * BY_POINT, by[1] * BY_POINT);
	});
	canvas.addEventListener("lostpointercapture", () => (from = null));
	canvas.addEventListener(
		"wheel",
		(event) => {
			event.preventDefault();
			look(1.0015 ** event.deltaY);
		},
		{ passive: false },
	);
	return { box, title, close, picture, canvas, play, names, around, reset, add };
}

/** Changes how it is seen, and draws that. */
function show(changed) {
	if (!now) return;
	Object.assign(now, changed);
	now.isDrawn = false;
	draw();
}
/** To the right, and down: the side that is seen goes along with the pointer. */
function turn(right, down) {
	const [x, y] = now.side;
	show({ side: [clamp(x + down, -90, 90), ((((y + right + 180) % 360) + 360) % 360) - 180] });
}
const look = (times) => now && show({ away: clamp(now.away * times, NEAR, FAR) });
/** Moves it so many points. The camera of a model sees 45 degrees from top to bottom. */
function move(right, down) {
	const unit = (2 * now.away * Math.tan(Math.PI / 8)) / Math.max(1, made.canvas.clientHeight);
	const [x, y] = now.moved;
	show({ moved: [clamp(x - right * unit, -4, 4), clamp(y + down * unit, -4, 4)] });
}

const lengthOf = () => now.model?.animations.find(({ name }) => name === now.name)?.length ?? 0;
const secondNow = () => (now.plays ? now.at + (performance.now() - now.since) / 1000 : now.at);
function playOrPause() {
	if (!now?.model || !lengthOf()) return;
	const at = animationTime(secondNow(), lengthOf(), "loop");
	show({ plays: !now.plays, at, since: performance.now() });
	goOn(now);
}

/** Lets it turn, or stops it there. */
function turnItself() {
	if (!now?.model) return;
	show({ turns: !now.turns });
	goOn(now);
}

/** On the timeline, as `turn_as_seen` in editor/edits.blood sets it. One that never showed here goes as its file has it. */
function place() {
	if (!now?.isThere) return;
	const { side, name, plays, at } = now;
	if (!now.wasSeen) return void placeFile(now.id, 0, 0, newDrop());
	const [x, y] = side.map(Math.round);
	placeFile(now.id, 0, 0, newDrop(), null, { x, y, animation: name, still: plays ? -1 : at });
}

function draw() {
	if (!now || !made) return;
	const { play, picture, canvas, around } = made;
	around.ariaPressed = String(!!now.turns);
	const drawn = now.plays ? "pause" : "play";
	if (play.dataset.drawn !== drawn) {
		play.dataset.drawn = drawn;
		play.replaceChildren(sign(drawn));
	}
	play.ariaLabel = now.plays ? say("Pause", "Jeda") : say("Play", "Putar");
	const sharp = Math.min(devicePixelRatio, SHARPEST);
	const [width, height] = [picture.clientWidth, picture.clientHeight].map((side) => Math.round(side * sharp));
	if (!now.model || !width || !height || (now.isDrawn && canvas.width === width && canvas.height === height)) return;
	const { side, name, away, moved, painter, model } = now;
	// In a narrow window all of it is seen as well.
	const settings = modelOf({ rotationX: side[0], rotationY: side[1], modelAnimationName: name, modelAnimationLoop: "loop", cameraDistance: away * Math.max(1, height / width), cameraTargetX: moved[0], cameraTargetY: moved[1] });
	try {
		now.isDrawn = painter.draw(model, settings, name ? secondNow() : 0, { width, height, sharp, canvas });
	} catch (error) {
		now.model = null;
		why(error.message);
	}
}

/** Why there is no picture. The clip needs none: only while the file is not there yet, or is gone, it can't be added. */
function why(text) {
	if (text) made.picture.dataset.why = text;
	else delete made.picture.dataset.why;
	made.canvas.hidden = !!text;
	made.add.disabled = !now?.isThere;
	made.reset.disabled = made.around.disabled = !!text;
}

/** It is drawn again with every picture of the screen, while its animation plays or it turns by itself. */
function goOn(mine) {
	if (mine.goesOn || !(mine.plays || mine.turns)) return;
	mine.goesOn = true;
	let before = performance.now();
	const next = () => {
		if (now !== mine || !(mine.plays || mine.turns)) return void (mine.goesOn = false);
		const passed = performance.now() - before;
		before += passed;
		// After a while in another tab it goes on from where it was.
		if (mine.turns) mine.side = [mine.side[0], ((mine.side[1] + (BY_ITSELF * Math.min(passed, 100)) / 1000 + 180) % 360) - 180];
		mine.isDrawn = false;
		draw();
		requestAnimationFrame(next);
	};
	requestAnimationFrame(next);
}

/** Opens a 3D model of the bin, or one of an opened folder, which comes into the project first. */
export async function openModel(key) {
	const id = isInFolder(key) ? await bringFromFolder(key) : key;
	const file = media.get(id);
	if (file?.what !== "model") return;
	made ??= build();
	if (now?.id === id) return made.box.focus({ preventScroll: true });
	takeOver(shut);
	leave();
	if (report()?.playing) send({ kind: "pause" });
	const mine = { id, file, project: report()?.opened, painter: null, model: null, side: [0, 0], away: REST, moved: [0, 0], name: "", plays: false, turns: false, at: 0, since: 0, isDrawn: false, isThere: false, wasSeen: false };
	now = mine;
	const { box, title, close, canvas, play, names, around, reset, add } = made;
	around.ariaLabel = around.title = say("Turn by itself", "Putar sendiri");
	title.textContent = file.info.name;
	close.ariaLabel = say("Back", "Kembali");
	reset.textContent = say("From the front", "Dari depan");
	add.textContent = say("Add", "Tambah");
	names.ariaLabel = say("Animation", "Animasi");
	canvas.ariaLabel = `${file.info.name}. ${say("Drag or use the arrow keys to turn it, scroll or press + and - to zoom", "Seret atau tekan panah untuk memutar, scroll atau tekan + dan - untuk zoom")}`;
	box.ariaLabel = `${say("View 3D model", "Lihat model 3D")}: ${file.info.name}`;
	play.hidden = names.hidden = true;
	why(say("Opening", "Sedang dibuka"));
	openOver(box, true);
	standOver(box);
	box.focus({ preventScroll: true });
	wake();
	try {
		const [response, { Painter }] = await Promise.all([fetch(file.url), import("./space/draw.js")]);
		if (!response.ok) throw Error(say("the file is gone", "filenya hilang"));
		const bytes = await response.arrayBuffer();
		if (now !== mine) return;
		mine.isThere = true;
		mine.painter = new Painter({
			onLost() {
				if (now !== mine) return;
				mine.model = null;
				why(say("The graphics card stopped. Close this and open it again.", "Kartu grafisnya berhenti. Tutup, lalu buka lagi."));
			},
		});
		const model = await mine.painter.read(bytes);
		if (now !== mine) return;
		mine.model = model;
		mine.wasSeen = true;
	} catch (error) {
		if (now === mine) why(say(`It can't be shown: ${error.message}`, `Tidak bisa ditampilkan: ${error.message}`));
		return;
	}
	const moving = mine.model.animations.filter(({ length }) => length > 0);
	if (moving.length) {
		names.replaceChildren(...moving.map(({ name }) => make("option", { value: name, textContent: name })));
		names.value = mine.name = moving[0].name;
		play.hidden = names.hidden = false;
		// Who asked for less movement starts it by hand.
		mine.plays = !matchMedia("(prefers-reduced-motion: reduce)").matches;
		mine.since = performance.now();
		goOn(mine);
	}
	why("");
	show();
}

function leave() {
	const painter = now?.painter;
	now = null;
	painter?.close();
}

function shut() {
	if (!now) return;
	const had = made.box.contains(document.activeElement);
	leave();
	openOver(made.box, false);
	if (had) document.getElementById("surface").focus({ preventScroll: true });
	wake();
}

const KEYS = {
	ArrowLeft: () => turn(-BY_KEY, 0),
	ArrowRight: () => turn(BY_KEY, 0),
	ArrowUp: () => turn(0, -BY_KEY),
	ArrowDown: () => turn(0, BY_KEY),
	"+": () => look(1 / 1.2),
	"=": () => look(1 / 1.2),
	"-": () => look(1.2),
	" ": playOrPause,
	Enter: place,
	Escape: shut,
};
// Before the keys of the editor (keys.js), which are for the timeline.
window.addEventListener(
	"keydown",
	(event) => {
		if (!now || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || document.querySelector("dialog:modal, #menu:not([hidden])")) return;
		const { target, key } = event;
		if (!made.box.contains(target)) return;
		if (key !== "Escape") {
			// A button and the list of animations have keys of their own.
			if ((key === "Enter" || key === " ") && target.localName === "button") return event.stopImmediatePropagation();
			if (target === made.names) return event.stopImmediatePropagation();
		}
		const does = KEYS[key];
		if (!does) return;
		does();
		event.preventDefault();
		event.stopImmediatePropagation();
	},
	true,
);

// Who goes on with something else wants to see the film again, as with the window of a file (trimmer.js).
window.addEventListener("pointerdown", ({ target }) => now && target.closest?.("#tabs, #settings, #surface") && setTimeout(shut), true);

onFrame(({ state }) => {
	if (!now) return;
	// The listener is called in the middle of a frame.
	if (state.opened !== now.project || state.playing || !media.get(now.id)) return void setTimeout(shut);
	standOver(made.box);
	draw();
});
