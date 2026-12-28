// The small pictures of film strips. Each is made when the interface draws it for the first time, one
// after the other: first the ones that are on the screen now. Until then the closest picture of the
// same file stands in.
import { wake } from "./bridge.js";
import { pictures } from "./draw/pictures.js";
import { withFrame } from "./frames.js";

const SMALL_W = 128;
const SMALL_H = 72;
/** So many pictures are kept, 37 kB each. Then the ones that were made first go. */
const MOST = 2000;
/** The window is drawn again this long after a new picture, in milliseconds, with all until then. */
const TOGETHER = 60;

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
		broken: false,
		close() {
			film.closed = true;
			for (const i of film.have) pictures.remove(film.first + i);
			film.have.clear();
			films = films.filter((other) => other !== film);
			made = made.filter((other) => other.film !== film);
		},
	};
	nextPicture += count;
	if (count) films.push(film);
	return film;
}

/** Whether every picture that was asked for is here. */
export const filmsReady = () => !working && !timer && !wishes.length;

pictures.findWith((id) => {
	const film = filmWith(id);
	if (!film || film.closed || film.broken) return undefined;
	const index = id - film.first;
	wish(film, index);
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

async function work() {
	working = true;
	let open = null;
	while (wishes.length) {
		// Opening a file takes longest, so first all of the one that is open.
		const same = wishes.findIndex(({ film }) => film === open);
		const [{ film, index }] = wishes.splice(Math.max(same, 0), 1);
		if (film.closed || film.broken || film.have.has(index)) continue;
		open = film;
		try {
			const seconds = ((index + 0.5) * film.file.seconds) / film.count;
			const picture = await withFrame(film.file, seconds, smallPicture);
			if (!film.closed) keep(film, index, picture);
		} catch (error) {
			film.broken = true;
			console.info(`No pictures of ${film.file.url}: ${error.message}`);
		}
	}
	working = false;
}

function keep(film, index, picture) {
	pictures.set(film.first + index, picture);
	film.have.add(index);
	made.push({ film, index });
	if (made.length > MOST) {
		const old = made.shift();
		old.film.have.delete(old.index);
		pictures.remove(old.film.first + old.index);
	}
	timer ||= setTimeout(() => {
		timer = 0;
		wake();
	}, TOGETHER);
}

const canvas = (options) => {
	const made = document.createElement("canvas");
	made.width = SMALL_W;
	made.height = SMALL_H;
	return made.getContext("2d", options);
};
const scratch = canvas();

/**
 * A small picture of whatever `paint` draws. It is kept in main memory, so that it is still there
 * after the graphics card was lost; only the scaling down is done by the card.
 */
function smallPicture(paint) {
	scratch.clearRect(0, 0, SMALL_W, SMALL_H);
	paint(scratch, SMALL_W, SMALL_H);
	const kept = canvas({ willReadFrequently: true });
	kept.drawImage(scratch.canvas, 0, 0);
	return kept.canvas;
}
