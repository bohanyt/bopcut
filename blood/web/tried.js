// The picture of a tile that has none: what a press on it does to a picture of the project. The press is made in a
// window of its own, on a small project of two pictures, and never in the open one. One after the other, and none
// while the film plays.
import { report, trialFilm, wake } from "./bridge.js";
import { pictures } from "./draw/pictures.js";
import { lent, media } from "./media.js";

const WIDE = 128;
const HIGH = 72;
const TICKS = 120_000;
const LEFT = "lent-1";
const RIGHT = "lent-2";
/** The second clip is selected. An effect is seen in its middle, a transition where the two meet. */
const SAMPLE = {
	metadata: { id: "tried", name: "" },
	scenes: [{ id: "s", name: "", isMain: true, tracks: { overlay: [], main: { id: "t", name: "", type: "video", elements: [clip("a", LEFT, 0), clip("b", RIGHT, 2)] }, audio: [] } }],
	currentSceneId: "s",
	settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1280, height: 720 } },
	version: 31,
};
const MIDDLE = 3;
const MEETS = 2.1;
/** The window is kept this long after the last tile, in milliseconds. */
const KEPT = 3000;

function clip(id, mediaId, start) {
	return { id, type: "image", name: "", mediaId, startTime: start * TICKS, duration: 2 * TICKS, trimStart: 0, trimEnd: 0, params: {} };
}

/** By feature and key: the picture, or null where a press shows nothing. */
let made = new Map();
let of = -1;
let asked = [];
let working = false;
let still = null;

/** `view` is the preview: its `still` draws a film, and is missing where the browser can't. */
export const triesWith = (view) => {
	still = view;
};

/** The picture of this tile. Undefined while it is on its way: ask again with the next frame. */
export function tried(feature, key) {
	if (of !== media.emptied) {
		of = media.emptied;
		made = new Map();
		asked = [];
	}
	const name = `${feature} ${key}`;
	if (made.has(name)) return made.get(name);
	if (still?.draws && !asked.some((one) => one.name === name)) {
		asked.push({ name, feature, key });
		if (!working) work();
	}
	return undefined;
}

/** Two pictures of the project that differ: of two files, or two moments of one. */
function twoPictures() {
	const found = [];
	for (const { film } of media.all()) {
		if (!film.count) continue;
		for (const at of found.length ? [0.25] : [0.25, 0.75]) {
			const id = film.first + Math.floor(film.count * at);
			const picture = pictures.get(id);
			if (pictures.has(id)) found.push(picture);
		}
		if (found.length > 2) break;
	}
	return found.length ? [found[0], found[2] ?? found[1] ?? found[0]] : null;
}

const quiet = () => new Promise((done) => requestIdleCallback(done, { timeout: 300 }));
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

async function work() {
	const two = twoPictures();
	// The pictures of the film strips come first; the next frame asks again.
	if (!two) {
		asked = [];
		return;
	}
	working = true;
	const project = of;
	let film = null;
	try {
		for (const [i, id] of [LEFT, RIGHT].entries()) lent.set(id, URL.createObjectURL(await new Promise((done) => two[i].toBlob(done))));
		const seen = [LEFT, RIGHT].map((id) => ({ id, width: 1280, height: 720 }));
		film = await trialFilm(JSON.stringify(SAMPLE), [...media.facts(), ...seen]);
		for (let left = KEPT; left > 0 && of === project; ) {
			if (!asked.length || report()?.playing) {
				await wait(250);
				if (!asked.length) left -= 250;
				continue;
			}
			left = KEPT;
			await quiet();
			const { name, feature, key } = asked[0] ?? {};
			if (!name || of !== project) continue;
			made.set(name, await pictureOf(film, feature, key).catch(() => null));
			asked = asked.filter((one) => one.name !== name);
			wake();
		}
	} catch (error) {
		console.info(`No pictures of effects: ${error.message}`);
		still = null;
	} finally {
		film?.close();
		for (const id of [LEFT, RIGHT]) {
			URL.revokeObjectURL(lent.get(id));
			lent.delete(id);
		}
		working = false;
	}
}

async function pictureOf(film, feature, key) {
	film.tell({ kind: "back", scene: "s", playhead: MEETS * TICKS, scroll: 0, down: 0, zoom: 0, picked: ["b"], marked: "", from: -1, to: -1 });
	const before = film.now("revision");
	film.tell({ kind: "panel", place: "bin", feature, does: "press", key, text: "", held: false });
	if (film.now("revision") === before) return null;
	try {
		const seconds = /"transition/.test(film.text()) ? MEETS : MIDDLE;
		const drawn = await still.still({ film, seconds, width: WIDE, height: HIGH });
		const kept = Object.assign(document.createElement("canvas"), { width: WIDE, height: HIGH });
		kept.getContext("2d").drawImage(drawn, 0, 0);
		drawn.close();
		return kept;
	} finally {
		film.tell({ kind: "press", part: "bar", key: "undo" });
	}
}
