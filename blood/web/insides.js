// What is in the compound clips of the timeline, as small pictures on them, and the shapes on theirs. The interface
// says which there are and gives them numbers (editor/insides.blood). A picture of a scene is drawn from a copy of the
// project, only for clips that are on the screen, one after the other while nobody touches the page and nothing plays.
// Until then the closest one stands in, and after a change the old ones do.
import { beforeDraw, frozenFilm, insides, onFrame, openFilm, report, send, wake } from "./bridge.js";
import { pictures } from "./draw/pictures.js";
import { media } from "./media.js";
import { isOpen } from "./quiet.js";
import { copiesRest } from "./small.js";
import { paintShape } from "./tile-shapes.js";

/** `FIRST_INSIDE`, `INSIDE_ROOM` and `FIRST_LOOK` in editor/insides.blood. */
const FIRST = 0x70000000;
const ROOM = 256;
const LOOKS = 0x7c000000;
const WIDE = 128;
const HIGH = 72;
const SHAPE = 48;
/** Milliseconds without a hand on the page before one is drawn, and how long the copy of the project is kept after the last. */
const REST = 700;
const KEPT = 2500;
/** So many pictures are kept. Then the ones that were made first go. */
const MOST = 600;
/** So often a scene may fail before it is left alone until it changes. */
const TRIES = 2;

/** By the place of a scene: `{ scene, first, count, seconds, state, have, failed }`, `have` its pictures, old ones among them. */
let scenes = new Map();
let shapes = [];
let made = [];
let wishes = [];
let collecting = false;
let working = false;
let timer = 0;
let touched = 0;
let isHeld = false;
let still = null;
let of = -1;
/** The looks of shapes that have a picture, and what the files of the project were when those of scenes were drawn. */
let looks = new Set();
let files = new Map();
let changes = -1;
/** The window of the editor that knows whether anything can be drawn here, and what it knows. */
let knows = null;
let isBlind = false;

/** `view` is the preview: its `still` draws a film, `draws` is missing until it can, and `blind` where it never will. */
export const insidesWith = (view) => (still = view);

/** Whether every picture that was asked for is here. */
export const insidesReady = () => !working && !timer && !wishes.length && !shapes.length;

const placeOf = (id) => Math.floor((id - FIRST) / ROOM);
const now = () => performance.now();
/** What ends with a frame, or with a hand that lets go. */
const isAway = () => isHeld || !isOpen() || document.hidden || !!report()?.playing || copiesRest();
const isBusy = () => isAway() || now() - touched < REST;

beforeDraw(() => {
	const text = insides();
	if (text) learn(JSON.parse(text));
	if (changes !== media.changes) {
		changes = media.changes;
		if (isOther()) for (const one of scenes.values()) renew(one);
	}
	if (shapes.length) shapes = shapes.filter((shape) => !paint(shape));
});

/** Whether a file shows something else than before: another one took its place, it is gone, or it is found again. */
function isOther() {
	const now = new Map(media.all().map(({ info, film }) => [info.id, film.first]));
	for (const { id } of media.gone) if (!now.has(id)) now.set(id, 0);
	const before = files;
	files = now;
	return [...now].some(([id, first]) => before.has(id) && before.get(id) !== first);
}

function learn(list) {
	const opened = report()?.opened;
	// Those of a scene that no clip shows now stay: who is in a compound clip comes back.
	const next = new Map(of === opened ? scenes : []);
	for (const one of list.scenes) {
		const place = placeOf(one.first);
		const had = scenes.get(place);
		const isSame = of === opened && had?.scene === one.scene;
		// As many pictures of another length are at other times.
		if (had && !(isSame && had.count === one.count && had.seconds === one.seconds)) forget(had);
		const fresh = { ...one, have: isSame ? had.have : new Map(), failed: isSame && had.state === one.state ? had.failed : 0 };
		if (isSame && had.state !== one.state) renew(fresh);
		next.set(place, fresh);
	}
	for (const [place, had] of scenes) if (!next.has(place)) forget(had);
	scenes = next;
	of = opened;
	const wanted = new Set(list.shapes.map(({ at }) => at));
	for (const at of looks) if (!wanted.has(at)) pictures.remove(at);
	looks = new Set([...looks].filter((at) => wanted.has(at)));
	shapes = list.shapes.filter(({ at }) => !looks.has(at));
}

/** Its pictures are asked for again when they are seen, and stand in until the new ones are there. */
function renew({ first, have }) {
	for (const index of have.keys()) pictures.remove(first + index);
	pictures.changes++;
}

function forget({ first, have }) {
	for (const index of have.keys()) pictures.remove(first + index);
	have.clear();
	made = made.filter((id) => id < first || id >= first + ROOM);
}

/** A line is as good as gone when it is made that small, so there it is this thick, and the head of an arrow this large. */
const BOLD = 20;
const HEAD = 40;

/** One shape on its own small canvas. False while what paints it is on its way. */
function paint({ at, kind, settings }) {
	const canvas = Object.assign(document.createElement("canvas"), { width: SHAPE, height: SHAPE });
	const look = ["line", "arrow", "path"].includes(kind) ? { ...settings, strokeWidth: Math.max(settings.strokeWidth ?? 0, BOLD), headSize: Math.max(settings.headSize ?? 0, HEAD), ofBox: false } : settings;
	try {
		if (!paintShape(canvas, { kind, width: 200, height: 200, settings: look, seconds: 0.5, duration: 1 })) return false;
		pictures.set(at, canvas);
		looks.add(at);
	} catch (error) {
		console.info(`No picture of a shape: ${error.message}`);
	}
	return true;
}

pictures.findWith((id) => {
	const one = id < LOOKS ? scenes.get(placeOf(id)) : null;
	if (!one) return undefined;
	const index = id - one.first;
	if (index >= one.count) return undefined;
	wish(one, index);
	let best;
	for (const i of one.have.keys()) if (best === undefined || Math.abs(i - index) < Math.abs(best - index)) best = i;
	return one.have.get(best);
}, FIRST);

/** One frame asks for all its pictures at once. Its wishes replace those of the frame before. */
function wish(one, index) {
	if (!still || one.failed >= TRIES) return;
	if (!collecting) {
		collecting = true;
		wishes = [];
		queueMicrotask(() => {
			collecting = false;
			soon();
		});
	}
	if (!wishes.some((other) => other.place === placeOf(one.first) && other.index === index)) wishes.push({ place: placeOf(one.first), index });
}

/** Nothing waits while it has to: a frame, or the hand that lets go, comes back here. */
function soon() {
	if (!wishes.length || working || timer || !still?.draws || isAway()) return;
	timer = setTimeout(() => {
		timer = 0;
		if (isBusy()) soon();
		else work();
	}, Math.max(60, touched + REST - now()));
}

const quiet = () => new Promise((done) => requestIdleCallback(done, { timeout: 300 }));
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const stateNow = () => {
	const { opened, revision } = report() ?? {};
	return `${opened} ${revision} ${media.changes}`;
};

async function work() {
	working = true;
	let film = null;
	let filmOf = "";
	let open = "";
	/** Draws the scene that is open: with 3D in it, to begin anew for each picture is most of the work. */
	let stills = null;
	const ended = () => {
		stills?.close();
		stills = null;
	};
	try {
		await media.coming;
		for (let left = KEPT; left > 0; ) {
			const [wanted] = wishes;
			if (!wanted || isBusy()) {
				// Who works on the film has all of the computer, and the copy goes.
				if (isBusy()) break;
				await wait(250);
				left -= 250;
				continue;
			}
			left = KEPT;
			await quiet();
			const is = stateNow();
			if (filmOf !== is) {
				ended();
				film?.close();
				film = await frozenFilm(media.facts());
				filmOf = is;
				open = "";
			}
			const one = scenes.get(wanted.place);
			const { index } = wanted;
			wishes = wishes.filter((other) => other.place !== wanted.place || other.index !== index);
			if (!one || index >= one.count || pictures.has(one.first + index)) continue;
			try {
				if (open !== one.scene) ended();
				if (open !== one.scene) film.tell({ kind: "back", scene: (open = one.scene), playhead: 0, scroll: 0, down: 0, zoom: 0, picked: [], marked: "", from: -1, to: -1 });
				stills ??= stillsOf(film);
				const picture = await pictureOf(stills, ((index + 0.5) * one.seconds) / one.count);
				if (scenes.get(wanted.place)?.scene !== one.scene || stateNow() !== is) continue;
				keep(one, index, picture);
			} catch (error) {
				ended();
				one.failed++;
				console.info(`No picture of a compound clip: ${error.message}`);
			}
		}
	} catch (error) {
		console.info(`No pictures of compound clips: ${error.message}`);
		for (const one of scenes.values()) one.failed++;
		wishes = [];
	} finally {
		ended();
		film?.close();
		working = false;
		soon();
	}
}

/** What draws pictures of a film as large as they have to be to fill a small one, and that size. */
function stillsOf(film) {
	const { width, height } = film;
	const share = Math.max(WIDE / width, HIGH / height);
	const [wide, high] = [width, height].map((side) => Math.max(1, Math.round(side * share)));
	const { at, close } = still.stills({ film, width: wide, height: high });
	return { at, close, wide, high };
}

/** One moment of a film, as the middle of it fills a small picture. */
async function pictureOf({ at, wide, high }, seconds) {
	const drawn = await at(seconds);
	const kept = Object.assign(document.createElement("canvas"), { width: WIDE, height: HIGH });
	kept.getContext("2d").drawImage(drawn, (WIDE - wide) / 2, (HIGH - high) / 2);
	drawn.close();
	return kept;
}

function keep(one, index, picture) {
	const id = one.first + index;
	pictures.set(id, picture);
	if (!one.have.has(index)) made.push(id);
	one.have.set(index, picture);
	while (made.length > MOST) {
		const old = made.shift();
		const from = scenes.get(placeOf(old));
		from?.have.delete(old - from.first);
		pictures.remove(old);
	}
	wake();
}

const hand = (event) => {
	touched = now();
	if (event.type.startsWith("pointer")) isHeld = event.buttons > 0;
	soon();
};
for (const name of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) addEventListener(name, hand, { capture: true, passive: true });
for (const name of ["keydown", "wheel"]) addEventListener(name, hand, { capture: true, passive: true });
document.addEventListener("visibilitychange", soon);
onFrame(() => {
	// Without pictures of what is in them compound clips stay low, as clips without a film.
	const film = openFilm();
	if (film !== knows) [knows, isBlind] = [film, false];
	if (film && still && still.blind !== isBlind) {
		isBlind = still.blind;
		setTimeout(() => send({ kind: "draws", on: !isBlind }));
	}
	soon();
});
