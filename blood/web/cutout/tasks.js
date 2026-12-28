// The two ways to cut something out, over the pictures of one file: every drawn character, or the one thing in a box.
// Both say which mask a picture gets; `cut` goes through the film with either and writes the mask.
import { onColours } from "./edge.js";
import { MaskFilm, sizeOf } from "./film.js";
import { boxOf, isDrawn, LOST, momentsOf, onlyFollowed, pick, SEEN, shapeAt, shareOf, spread, Way } from "./follow.js";
import { Line } from "./line.js";
import { DRAWN } from "./models.js";
import { around, boxesIn, clean, isCutOff, laidOver, onlyIn, viewOf, wholeView } from "./shape.js";

/** In a film with more pictures than this a second, at most so many are looked at; the others get the shape between two masks. The last one is always looked at. */
const LOOKS = 30;
/** A followed thing is looked at so often. */
const FOLLOWED = 15;
/** Going backwards, a stretch of so many seconds is read forwards and kept: 4 MB for each picture. */
const STRETCH = 2;
/** How many moments say where the characters are. */
const FEWEST = 6;
const MOST = 12;
/** The view of a followed thing holds where it is so long before and after, in seconds. */
const AHEAD = 0.4;
/** How far off the followed shape's edge may be, in its own pixels. */
const OFF = 1.5;

/** What cannot be cut out, in words for a person. */
export class Nothing extends Error {
	constructor(why, code = "nothing") {
		super(why);
		this.name = "Nothing";
		this.code = code;
	}
}

/** Canvases for the pictures a model sees. One each: they are read back at once. */
const canvases = new Map();
function coloursOf(frame, view, width, height = width) {
	const key = `${width}x${height}`;
	let ink = canvases.get(key);
	if (!ink) canvases.set(key, (ink = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true })));
	frame.draw(ink, view, width, height);
	return ink.getImageData(0, 0, width, height).data;
}

const isOneView = (a, b) => a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
function isSame(a, b) {
	const [one, other] = [new Uint32Array(a.buffer), new Uint32Array(b.buffer)];
	for (let i = 0; i < one.length; i++) if (one[i] !== other[i]) return false;
	return true;
}

/** Every drawn character of a picture. */
export class EveryCharacter {
	constructor(characters, film) {
		Object.assign(this, { characters, film, view: null, places: null });
	}

	/** Finds where the characters are, from a few moments of the film. */
	async ready(from, to, tell = () => {}) {
		const { film } = this;
		const count = film.isStill ? 1 : Math.max(FEWEST, Math.min(MOST, Math.round((to - from) * 1.5)));
		const whole = wholeView(film);
		const looks = [];
		for (const moment of momentsOf(from, to, count)) {
			const frame = await film.at(moment);
			try {
				const mask = clean(await this.characters.look(coloursOf(frame, whole, DRAWN)));
				looks.push(boxesIn(mask, whole, film));
			} finally {
				frame.close();
			}
			tell(looks.length / count);
		}
		this.places = laidOver(looks);
		const boxes = this.places ?? looks.flat();
		if (!boxes.length) throw new Nothing("No drawn character was found. Draw a box around what should stay.");
		this.view = viewOf(boxes, film);
	}

	viewAt() {
		return this.view;
	}

	/** About how many seconds of work a second of film is, when one look took `took`. */
	async perSecond(took) {
		return Math.min(LOOKS, await this.film.rate()) * took;
	}

	/** What the model says of a picture, and what it was asked with. */
	start(frame, view, before) {
		const colours = coloursOf(frame, view, DRAWN);
		if (before && isOneView(before.view, view) && isSame(before.colours, colours)) return { colours, view, again: true };
		return { colours, view, raw: this.characters.look(colours) };
	}

	async finish({ view }, raw) {
		const mask = { ...clean(raw), view };
		if (this.places) onlyIn(mask, view, this.film, this.places);
		else if (isCutOff(mask, view, this.film)) {
			// Somebody goes further than in the first looks: from here on all of the picture is looked at.
			this.view = wholeView(this.film);
			return null;
		}
		return mask;
	}
}

/** The one thing that a box is around at one moment. */
export class OneThing {
	constructor(characters, follower, film, box, at) {
		Object.assign(this, { characters, follower, film, box, at, looks: [], drawn: null, view: null });
	}

	#all() {
		return { left: 0, top: 0, width: this.film.width, height: this.film.height };
	}

	/** Finds it in the box, and whether it is a drawn character there. */
	async find() {
		const frame = await this.film.at(this.at);
		try {
			const colours = coloursOf(frame, this.#all(), SEEN);
			const began = performance.now();
			this.picked = await pick(this.follower, colours, this.box);
			this.took = (1.5 * (performance.now() - began)) / 1000;
			this.first = { time: frame.time, shape: this.picked.shape };
			if (!(this.picked.sure > 0) || !boxOf(this.picked.shape)) throw new Nothing("Nothing to cut out was found in the box. Draw it around one whole character or thing.");
			this.looks = [this.first];
			this.shares = [await this.#shareAt(frame)];
			this.drawn = isDrawn(this.shares);
		} finally {
			frame.close();
		}
	}

	/** As above. Following something that is no drawn character, the colours at its edge are most of the rest. */
	async perSecond(took) {
		const rate = await this.film.rate();
		return Math.min(FOLLOWED, rate) * this.took + Math.min(LOOKS, rate) * took;
	}

	async #shareAt(frame) {
		const scores = shapeAt(this.looks, frame.time);
		const box = boxOf(scores);
		if (!box) return null;
		const view = viewOf([box], this.film);
		return shareOf(clean(await this.characters.look(coloursOf(frame, view, DRAWN))), scores, view, this.film);
	}

	/** Goes after it through the film, both ways from the pick. */
	async ready(from, to, tell = () => {}) {
		if (!this.picked) await this.find();
		if (this.film.isStill) return;
		const { film, first, picked } = this;
		const [start, end] = [Math.min(from, first.time), Math.max(to, first.time)];
		const long = Math.max(0.01, end - start);
		const looks = [first];
		let way = new Way(this.follower, picked);
		let last = first.time;
		for await (const frame of film.frames(first.time, end)) {
			try {
				if (frame.time - last < 1 / FOLLOWED - 0.006) continue;
				last = frame.time;
				looks.push({ time: frame.time, ...(await way.next(coloursOf(frame, this.#all(), SEEN))) });
				tell((frame.time - first.time) / long);
			} finally {
				frame.close();
			}
		}
		way = new Way(this.follower, picked);
		for (let until = first.time; until > start + 0.001; ) {
			const begin = Math.max(start, until - STRETCH);
			const stretch = [];
			for await (const frame of film.frames(begin, until)) {
				try {
					if (stretch.length && frame.time - stretch.at(-1).time < 1 / FOLLOWED - 0.006) continue;
					if (frame.time < until - 0.001) stretch.push({ time: frame.time, colours: coloursOf(frame, this.#all(), SEEN) });
				} finally {
					frame.close();
				}
			}
			for (const { time, colours } of stretch.reverse()) {
				looks.push({ time, ...(await way.next(colours)) });
				tell((end - time) / long);
			}
			until = Math.min(begin, stretch.at(-1)?.time ?? begin);
		}
		this.looks = looks.sort((a, b) => a.time - b.time);
		if (!this.drawn) return;
		// One that is a drawn character at the pick may be a doll in a hand, or the light may change: it is asked again.
		for (const moment of momentsOf(from, to)) {
			const frame = await film.at(moment);
			try {
				this.shares.push(await this.#shareAt(frame));
			} finally {
				frame.close();
			}
		}
		this.drawn = isDrawn(this.shares);
	}

	/** A square around the thing. It stays where it is for as long as the thing is well inside. */
	viewAt(time) {
		if (!this.drawn) return this.#all();
		const { film } = this;
		const near = this.looks.filter((look) => Math.abs(look.time - time) <= AHEAD);
		const boxes = [...near.map(({ shape }) => boxOf(shape)), boxOf(shapeAt(this.looks, time))].filter(Boolean);
		if (!boxes.length) return this.view ?? wholeView(film);
		const wanted = viewOf(boxes, film);
		if (this.view) {
			const box = around(boxes);
			const [view, room] = [this.view, 0.05 * this.view.width];
			const holds =
				(view.left <= 0 || box.left * film.width >= view.left + room) &&
				(view.top <= 0 || box.top * film.height >= view.top + room) &&
				(view.left + view.width >= film.width || (box.left + box.width) * film.width <= view.left + view.width - room) &&
				(view.top + view.height >= film.height || (box.top + box.height) * film.height <= view.top + view.height - room);
			if (holds && wanted.width > 0.6 * view.width) return view;
		}
		return (this.view = wanted);
	}

	start(frame, view, before) {
		const scores = shapeAt(this.looks, frame.time);
		if (!boxOf(scores)) return { view, scores, raw: null };
		if (!this.drawn) return { view, scores, raw: null, edge: this.#picture(frame) };
		const colours = coloursOf(frame, view, DRAWN);
		if (before?.colours && isOneView(before.view, view) && isSame(before.colours, colours)) return { colours, view, again: true };
		return { colours, view, scores, raw: this.characters.look(colours), edge: this.#picture(frame, true) };
	}

	/** The whole picture at half the size of its mask, for the edge by its colours. `later`: only when it is needed. */
	#picture(frame, later = false) {
		const size = sizeOf(this.film);
		const [width, height] = [size.width / 2, size.height / 2];
		const read = () => ({ colours: coloursOf(frame, this.#all(), width, height), width, height });
		return later ? read : read();
	}

	#byColours(scores, edge) {
		const { colours, width, height } = typeof edge === "function" ? edge() : edge;
		const rough = { data: spread(scores, this.#all(), this.film, width, height), width, height };
		return { ...onColours(rough, colours, Math.max(2, Math.round((OFF * Math.max(width, height)) / 256))), view: this.#all() };
	}

	async finish({ view, scores, edge }, raw) {
		if (!edge) return { data: new Uint8Array(4), width: 2, height: 2, view: this.#all() };
		if (!raw) return this.#byColours(scores, edge);
		const mask = { ...clean(raw), view };
		const share = shareOf(mask, scores, view, this.film);
		if (share !== null && share < LOST) return this.#byColours(scores, edge);
		return onlyFollowed(mask, scores, view, this.film);
	}
}

/** Lays masks on a canvas that shows the whole picture: white where it stays, nothing where it goes. */
export class Painter {
	#own = new Map();

	constructor(film, canvas) {
		this.film = film;
		this.ink = canvas.getContext("2d");
	}

	paint({ data, width, height, view }) {
		const key = `${width}x${height}`;
		let own = this.#own.get(key);
		if (!own) {
			const ink = new OffscreenCanvas(width, height).getContext("2d");
			this.#own.set(key, (own = { ink, image: ink.createImageData(width, height) }));
			own.image.data.fill(255);
		}
		for (let i = 0; i < data.length; i++) own.image.data[4 * i + 3] = data[i];
		own.ink.putImageData(own.image, 0, 0);
		const { ink, film } = this;
		const [x, y] = [ink.canvas.width / film.width, ink.canvas.height / film.height];
		ink.imageSmoothingQuality = "high";
		ink.drawImage(own.ink.canvas, view.left * x, view.top * y, view.width * x, view.height * y);
	}
}

/** The mask of one picture. */
async function maskOf(task, frame) {
	for (;;) {
		const asked = task.start(frame, task.viewAt(frame.time));
		const mask = await task.finish(asked, await asked.raw);
		if (mask) return mask;
	}
}

/** The picture at a second with only what would stay, for a person to look at. */
export async function lookAt(task, film, time, longest = 960) {
	const frame = await film.at(time);
	try {
		const mask = await maskOf(task, frame);
		const less = Math.min(1, longest / Math.max(film.width, film.height));
		const canvas = new OffscreenCanvas(Math.max(1, Math.round(film.width * less)), Math.max(1, Math.round(film.height * less)));
		const painter = new Painter(film, canvas);
		painter.paint(mask);
		painter.ink.globalCompositeOperation = "source-in";
		const picture = new OffscreenCanvas(canvas.width, canvas.height);
		frame.draw(picture.getContext("2d"), { left: 0, top: 0, width: film.width, height: film.height }, canvas.width, canvas.height);
		painter.ink.drawImage(picture, 0, 0);
		return canvas.convertToBlob({ type: "image/png" });
	} finally {
		frame.close();
	}
}

/**
 * Cuts the seconds `from` to `to` out: `{ file, from, to, width, height }`, `file` a grey WebM, or a PNG for a picture.
 * The mask has a picture for each one of the film, its second 0 is the second `from` that is answered.
 */
export async function cut(media, task, film, from, to, tell = () => {}) {
	const size = sizeOf(film);
	const canvas = new OffscreenCanvas(size.width, size.height);
	const painter = new Painter(film, canvas);
	const paint = (mask) => {
		painter.ink.fillStyle = "#000";
		painter.ink.fillRect(0, 0, size.width, size.height);
		painter.paint(mask);
	};
	if (film.isStill) {
		paint(await maskOf(task, await film.at(0)));
		return { file: await canvas.convertToBlob({ type: "image/png" }), from: 0, to: 0, ...size };
	}
	const out = await MaskFilm.begin(media, size);
	let first = null;
	let over = from;
	try {
		const line = new Line(async ({ time, seconds }, mask) => {
			paint(mask);
			await out.add(canvas, time - first, seconds);
			over = time + seconds;
			tell((over - from) / (to - from));
		});
		// While the graphics card works on one picture, the mask of the one before is finished here.
		let before = null;
		let looked = -Infinity;
		// Only where the pictures follow each other fast: in a slow film whose pictures jump, half of two is none of them.
		const pause = (await film.rate()) > LOOKS + 1 ? 1 / LOOKS - 0.006 : 0;
		const waiting = [];
		const finished = async (one) => {
			const raw = await one.asked.raw;
			return async () => {
				if (one.asked.again) one.mask = { ...one.like.mask, data: one.like.mask.data.slice() };
				else one.mask = (await task.finish(one.asked, raw)) ?? (await maskOf(task, one.frame));
				one.like = null;
				one.asked.raw = null;
				await line.add(one.info, { ...one.mask, data: one.mask.data.slice() });
				one.frame.close();
				for (const info of one.after) await line.add(info);
			};
		};
		const look = async (frame, info) => {
			looked = frame.time;
			const finish = waiting.length ? await finished(waiting.shift()) : null;
			const one = { frame, info, after: [], like: before, asked: task.start(frame, task.viewAt(frame.time), before?.asked) };
			// Whoever waits for it hears of a mistake; until then it is not one that nobody heard of.
			one.asked.raw?.catch?.(() => {});
			waiting.push(one);
			before = one;
			await finish?.();
		};
		// The picture that was passed over last stays open: it may be the last of all.
		let passed = null;
		for await (const frame of film.frames(from, to)) {
			first ??= frame.time;
			const info = { time: frame.time, seconds: frame.seconds };
			passed?.close();
			passed = null;
			if (frame.time - looked < pause) {
				passed = frame;
				waiting.at(-1).after.push(info);
			} else await look(frame, info);
		}
		if (passed) await look(passed, waiting.at(-1).after.pop());
		while (waiting.length) await (await finished(waiting.shift()))();
		if (first === null) throw Error("There is nothing to cut out: the file has no picture at that time.");
		await line.end();
		return { file: await out.done(), from: first, to: over, ...size };
	} catch (error) {
		await out.stop().catch(() => {});
		throw error;
	}
}
