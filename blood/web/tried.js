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

/** A transition is played from here on, in so many pictures: a little of both clips is seen beside the half second it takes. */
const FROM = 1.7;
const TO = 2.7;
const PICTURES = 14;

/** By feature and key: the picture, or null where a press shows nothing. With "played " before: the pictures of a transition. */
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
	return wanted(`${feature} ${key}`, { feature, key });
}

/** The pictures of a transition from one clip to the next, before those of other tiles. Undefined while they are on their way. */
export function playedOf(feature, key) {
	return wanted(`played ${feature} ${key}`, { feature, key, plays: true });
}

function wanted(name, what) {
	if (made.has(name)) return made.get(name);
	if (still?.draws && !asked.some((one) => one.name === name)) {
		// The first one may be at work.
		asked.splice(what.plays ? 1 : asked.length, 0, { name, ...what });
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
			const { name, feature, key, plays } = asked[0] ?? {};
			if (!name || of !== project) continue;
			made.set(name, await pictureOf(film, feature, key, plays).catch(() => null));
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

/** One picture, or with `plays` all those of a transition: null when it is none. */
async function pictureOf(film, feature, key, plays = false) {
	film.tell({ kind: "back", scene: "s", playhead: MEETS * TICKS, scroll: 0, down: 0, zoom: 0, picked: ["b"], marked: "", from: -1, to: -1 });
	const before = film.now("revision");
	film.tell({ kind: "panel", place: "bin", feature, does: "press", key, text: "", held: false });
	if (film.now("revision") === before) return null;
	try {
		const isCut = /"transition/.test(film.text());
		if (plays && !isCut) return null;
		const drawnAt = async (seconds) => {
			const drawn = await still.still({ film, seconds, width: WIDE, height: HIGH });
			const kept = Object.assign(document.createElement("canvas"), { width: WIDE, height: HIGH });
			kept.getContext("2d").drawImage(drawn, 0, 0);
			drawn.close();
			return kept;
		};
		if (!plays) return await drawnAt(isCut ? MEETS : MIDDLE);
		const all = [];
		for (let i = 0; i < PICTURES; i++) all.push(await drawnAt(FROM + ((TO - FROM) * i) / PICTURES));
		return all;
	} finally {
		film.tell({ kind: "press", part: "bar", key: "undo" });
	}
}
