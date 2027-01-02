// The small pictures of film strips. Each is made when the interface draws it for the first time, one
// after the other: first the ones that are on the screen now. Until then the closest picture of the
// same file stands in.
import { wake } from "./bridge.js";
import { pictures } from "./draw/pictures.js";
import { withFrame } from "./frames.js";
import { modelPicture } from "./model-picture.js";
import { isOpen, plays, restsFor, waitWhile } from "./quiet.js";

const SMALL_W = 128;
const SMALL_H = 72;
/** The pixels of the longer side of the whole picture of a file that has another shape than its strip. */
const WHOLE = 128;
/** So many pictures are kept, 37 kB each at most. Then the ones that were made first go. */
const MOST = 2000;
/** The window is drawn again this long after a new picture, in milliseconds, with all until then. */
const TOGETHER = 60;
/** And is looked for again this long after a model had no picture yet. */
const LATER = 400;

/** Where a picture takes longer than this, in milliseconds, none is begun this long after something the person did. */
const SLOW = 80;
const HAND = 400;

let films = [];
let made = [];
let nextPicture = 1;
let wishes = [];
let collecting = false;
let working = false;
let timer = 0;

/** The film of a file. Its pictures are the numbers from `first` on. */
export function filmOf(file, count) {
	const film = {
		first: nextPicture,
		count,
		file,
		have: new Set(),
		whole: wholeOf(file),
		/** The whole pictures by their place in the film, where the strip shows only a part of each. */
		wholes: new Map(),
		broken: false,
		close() {
			film.closed = true;
			clearTimeout(film.waits);
			film.waits = 0;
			for (const i of film.have) pictures.remove(film.first + i);
			film.have.clear();
			film.wholes.clear();
			films = films.filter((other) => other !== film);
			made = made.filter((other) => other.film !== film);
		},
	};
	nextPicture += count;
	if (count) films.push(film);
	return film;
}

/** The size of a picture that shows all of a file, or null when the strip's do, and nothing when its shape is not known. */
function wholeOf({ width, height }) {
	if (!(width > 0 && height > 0)) return undefined;
	if (Math.abs((width * SMALL_H) / (height * SMALL_W) - 1) < 0.02) return null;
	const share = WHOLE / Math.max(width, height);
	return [width, height].map((side) => Math.max(1, Math.round(side * share)));
}

/**
 * The small picture of a video that is nearest to a second of it and here already, `{ image, seconds }`, with all of
 * the video's picture in it. None is made for this: a video that plays has all of the computer.
 */
export function nearestOf(film, seconds) {
	const { have, count, file, whole, wholes } = film;
	if (whole === undefined || film.closed) return null;
	const index = closest(have, (seconds * count) / file.seconds - 0.5);
	const image = index === undefined ? null : whole ? wholes.get(index) : pictures.get(film.first + index);
	return image ? { image, seconds: ((index + 0.5) * file.seconds) / count } : null;
}

/** The server is heard again: a file that could not be opened meanwhile is tried once more. */
export function filmsAgain() {
	for (const film of films) if (film.broken) Object.assign(film, { broken: false, failed: 0 });
}

/** How many pictures came so far, for the checks: a busy computer makes them one after the other, and a stuck one none. */
let came = 0;
export const filmsCame = () => came;
/** Whether every picture that was asked for is here. */
export const filmsReady = () => !working && !timer && !wishes.length && !films.some(({ waits }) => waits);

pictures.findWith((id) => {
	const film = filmWith(id);
	if (!film || film.closed || film.broken) return undefined;
	const index = id - film.first;
	if (!film.waits) wish(film, index);
	const near = closest(film.have, index);
	return near === undefined ? undefined : pictures.get(film.first + near);
});

/** The numbers only go up, so the films are in order. */
function filmWith(id) {
	let [from, to] = [0, films.length];
	while (from < to) {
		const middle = (from + to) >> 1;
		if (films[middle].first <= id) from = middle + 1;
		else to = middle;
	}
	const film = films[from - 1];
	return film && id < film.first + film.count ? film : null;
}

function closest(have, index) {
	let best;
	for (const i of have)
		if (best === undefined || Math.abs(i - index) < Math.abs(best - index))
			best = i;
	return best;
}

/** One frame asks for all its pictures at once. Its wishes replace those of the frame before. */
function wish(film, index) {
	if (!collecting) {
		collecting = true;
		wishes = [];
		queueMicrotask(() => {
			collecting = false;
			if (!working) work();
		});
	}
	if (!wishes.some((other) => other.film === film && other.index === index))
		wishes.push({ film, index });
}

/** How long the last picture took from a file that was open. */
let took = 0;

/** Whether the preview has all of the computer now. Only a strip without any picture gets its first one all the same. */
const isLate = () => plays() || !isOpen();
/** Waits for a moment in which a picture is in nobody's way. */
const goodMoment = (film) => waitWhile(() => !film.closed && ((film.have.size > 0 && isLate() && !wishes.some((one) => !one.film.have.size)) || (took > SLOW && restsFor() < HAND)));

/** So often a picture may fail before a film counts as one that can't be opened. */
const TRIES = 3;

async function work() {
	working = true;
	let open = null;
	while (wishes.length) {
		// Opening a file takes longest, so first all of the one that is open.
		const nextOne = () => Math.max(wishes.findIndex(({ film }) => (isLate() ? !film.have.size : film === open)), 0);
		await goodMoment(wishes[nextOne()].film);
		// Others may be wanted by now.
		if (!wishes.length) break;
		const [{ film, index }] = wishes.splice(nextOne(), 1);
		if (film.closed || film.broken || film.have.has(index)) continue;
		const wasOpen = film === open;
		open = film;
		try {
			const began = performance.now();
			const seconds = ((index + 0.5) * film.file.seconds) / film.count;
			const picture = await pictured(film.file, seconds, (paint) => [smallPicture(paint, SMALL_W, SMALL_H), film.whole && smallPicture(paint, ...film.whole)], [SMALL_W, SMALL_H]);
			if (wasOpen) took = performance.now() - began;
			// The picture of a 3D model waits for a quiet moment, and no other film waits for it.
			if (!picture && !film.closed) film.waits = setTimeout(() => {
				film.waits = 0;
				wake();
			}, LATER);
			else if (!film.closed) keep(film, index, ...picture);
		} catch (error) {
			// Once can be a busy computer: it is asked for again a moment later. A file that never opens is left alone.
			film.failed = (film.failed ?? 0) + 1;
			wishes = wishes.filter((other) => other.film !== film);
			film.broken = film.failed >= TRIES;
			if (film.broken) console.info(`No pictures of ${film.file.url}: ${error.message}`);
			else if (!film.closed) {
				film.waits = setTimeout(() => {
					film.waits = 0;
					wake();
				}, 500 * film.failed);
			}
		}
	}
	working = false;
}

/** What `use` makes of the picture of a file at a second of it, or null when a 3D model has none yet. */
async function pictured(file, seconds, use, most) {
	if (file.what !== "model") return withFrame(file, seconds, use, most);
	const seen = modelPicture(file);
	if (seen === null) throw Error("the model could not be drawn");
	return seen ? use((ink, width, height) => ink.drawImage(seen, 0, 0, width, height)) : null;
}

function keep(film, index, picture, whole) {
	film.failed = 0;
	came++;
	pictures.set(film.first + index, picture);
	film.have.add(index);
	if (whole) film.wholes.set(index, whole);
	made.push({ film, index });
	while (made.length + films.reduce((sum, { wholes }) => sum + wholes.size, 0) > MOST) {
		const old = made.shift();
		old.film.have.delete(old.index);
		old.film.wholes.delete(old.index);
		pictures.remove(old.film.first + old.index);
	}
	timer ||= setTimeout(() => {
		timer = 0;
		wake();
	}, TOGETHER);
}

const canvas = (width, height, options) => {
	const made = document.createElement("canvas");
	made.width = width;
	made.height = height;
	return made.getContext("2d", options);
};
const scratch = canvas(WHOLE, WHOLE);

/**
 * A small picture of whatever `paint` draws. It is kept in main memory, so that it is still there
 * after the graphics card was lost; only the scaling down of a large one is done by the card.
 */
function smallPicture(paint, width, height) {
	if (paint.isSmall) {
		const kept = canvas(width, height, { willReadFrequently: true });
		paint(kept, width, height);
		return kept.canvas;
	}
	scratch.clearRect(0, 0, WHOLE, WHOLE);
	paint(scratch, width, height);
	const kept = canvas(width, height, { willReadFrequently: true });
	kept.drawImage(scratch.canvas, 0, 0);
	return kept.canvas;
}
