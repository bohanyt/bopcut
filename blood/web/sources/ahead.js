// Gets ready what a film shows soon, so that nothing has to be made while the picture that needs it first is drawn. It
// looks at the frames to come, and where something is new in one of them that frame is a plan: what it needs is opened,
// painted, sent to the card and compiled piece by piece, in the time that is left between two pictures. Without a plan
// it does nothing, and only a film that plays has one.

import { Reader, Room } from "../frame/read.js";
import { castOf } from "./cast.js";
import { filled, framesAt, tickOf } from "./rooms.js";

const SECOND = 120000;
/** So many seconds ahead 3D is loaded and compiled, and pipelines are made. A film played faster is looked at further. */
const FAR = 2;
/** So many seconds ahead files are opened and decoded, and pictures are painted and sent to the card: those take memory. */
const NEAR = 0.8;
/** What is ready and was not shown after so many milliseconds is let go of. */
const KEPT = 4000;
/** A frame that is never done is left after so many steps. */
const MOST_STEPS = 400;

export class Ahead {
	#film;
	#sources;
	#player;
	#room;
	#reader = new Reader();
	/** The frame that is read now, where its room was filled, and by which module. */
	#read = { nth: -1, frame: null, memory: null, made: null };
	/** The words of the frame that was met last, and its number. */
	#cast = null;
	#met = -1;
	/** There are frames to meet before the next pause. */
	#isBehind = false;
	#plans = [];
	/** The step that took longest, in milliseconds, and what it was. */
	longest = { ms: 0, what: "" };

	constructor({ film, sources, player }) {
		[this.#film, this.#sources, this.#player] = [film, sources, player];
		this.#room = new Room(film.wasm);
	}

	/** Clips stand elsewhere, or the film goes on from elsewhere: it looks afresh. */
	anew() {
		this.#plans = [];
		this.#cast = null;
		this.#met = -1;
		this.#isBehind = false;
		this.#read.nth = -1;
	}

	/** Looks at what comes from the second `now` on. To be called now and then while it plays. */
	look(now, speed = 1) {
		// What begins shortly is opened at once; the rest is looked at between pictures.
		this.#meet(now, NEAR, Infinity);
		for (const plan of this.#plans) if (!plan.isNear && plan.seconds - now <= NEAR) this.#open(plan);
		this.#isBehind = this.#met < this.#last(now, FAR * Math.max(1, speed));
		this.letGo(performance.now() - KEPT);
	}

	/** Whether there is something to do now. */
	isBusy(now) {
		return this.#isBehind || this.#plans.some((plan) => this.#canGoOn(plan, now));
	}

	/** Does the next pieces of work, until the clock of the page says `until`; one at least. */
	work(now, until, speed = 1) {
		// Who is about to draw the same frame needs nothing from here.
		while (this.#plans.length && this.#plans[0].seconds <= now) this.#plans.shift();
		do {
			const plan = this.#plans.find((each) => this.#canGoOn(each, now));
			const began = performance.now();
			let what = "looking ahead";
			if (plan) what = this.#go(plan, now);
			else if (this.#isBehind) this.#isBehind = this.#meet(now, FAR * Math.max(1, speed), until);
			else return;
			const ms = performance.now() - began;
			if (ms > this.longest.ms) this.longest = { ms, what };
		} while (performance.now() < until);
	}

	/** Gives back what was made ready before `time`, by the clock of the page, and never shown. */
	letGo(time = Infinity) {
		this.#sources.letGoSoon(time);
		this.#player.drawer.letGoSoon(time);
	}

	close() {
		this.anew();
		this.#room.free();
	}

	#last(now, seconds) {
		const fps = this.#film.fps || 30;
		return Math.min(Math.floor((now + seconds) * fps), Math.ceil(this.#film.seconds * fps) - 1);
	}

	/** Looks at the frames up to `seconds` from now. Every one of them: so a clip is met where it begins, and opened at the frame it shows first. True when `until` came before the last. */
	#meet(now, seconds, until) {
		const fps = this.#film.fps || 30;
		const last = this.#last(now, seconds);
		for (let nth = Math.max(this.#met + 1, Math.floor(now * fps + 1e-4)); nth <= last; nth++) {
			if (performance.now() > until) return true;
			this.#met = nth;
			const frame = this.#frame(nth);
			if (!frame) continue;
			const cast = new Set(castOf(frame).values());
			// What shows already needs nothing.
			const fresh = this.#cast && new Set([...cast].filter((words) => !this.#cast.has(words)));
			this.#cast = cast;
			if (!fresh?.size) continue;
			const plan = { nth, seconds: nth / fps, fresh, works: new Map(), isNear: false, isDone: false, isFull: false, hasRooms: false, steps: 0, opened: null, waits: null };
			plan.isBehind = (words) => this.#isMadeBefore(plan, words);
			this.#plans.push(plan);
			if (plan.seconds - now <= NEAR) this.#open(plan);
		}
		return false;
	}

	/** Whether a plan for an earlier frame is at getting all of this ready in 3D. */
	#isMadeBefore(plan, words) {
		const earlier = this.#plans.slice(0, Math.max(0, this.#plans.indexOf(plan)));
		return earlier.some(({ isDone, works }) => !isDone && [...works.values()].some(({ round }) => round && words.every((each) => round.words.includes(each))));
	}

	#frame(nth) {
		const [film, read] = [this.#film, this.#read];
		const isThere = read.nth === nth && read.made === film.made;
		if (!isThere) {
			if (read.made !== film.made) this.#reader = new Reader();
			Object.assign(read, { nth: -1, made: film.made });
			if (filled(film, this.#room, framesAt(film, tickOf(film, nth / (film.fps || 30)))) === null) return null;
		}
		// The memory may have grown and moved since.
		const { buffer } = film.wasm.memory;
		if (!isThere || read.memory !== buffer) read.frame = this.#reader.read(buffer, this.#room.at);
		Object.assign(read, { nth, memory: buffer });
		return read.frame;
	}

	/** Goes up when something has come that a plan may wait for. */
	get #news() {
		return `${this.#sources.arrivals} ${this.#player.drawer.coming}`;
	}

	#canGoOn(plan, now) {
		if (plan.isDone || plan.seconds <= now) return false;
		if (!plan.isNear && plan.seconds - now <= NEAR) return true;
		return !plan.waits || (!plan.waits.isOver && (plan.waits.news !== this.#news || plan.waits.ready.some((isReady) => isReady())));
	}

	/** The files of a plan may be opened now: it begins soon. */
	#open(plan) {
		plan.isNear = true;
		plan.waits = null;
		this.#warm(plan, this.#frame(plan.nth));
	}

	#warm(plan, frame) {
		if (!frame || plan.opened === this.#news) return;
		this.#sources.warm(frame, this.#early, !plan.isNear);
		plan.opened = this.#news;
	}

	/** One frame of the film in ticks. */
	get #early() {
		return SECOND / (this.#film.fps || 30);
	}

	#go(plan, now) {
		if (!plan.isNear && plan.seconds - now <= NEAR) this.#open(plan);
		plan.waits = null;
		if (++plan.steps > MOST_STEPS) plan.isDone = true;
		try {
			return plan.isDone ? "" : this.#step(plan);
		} catch (error) {
			// The film goes on: what is not ready is made when it shows, and says then what is wrong with it.
			plan.isDone = true;
			console.info(`A moment could not be made ready: ${error?.message ?? error}`);
			return "";
		}
	}

	/** Does one thing for a plan and answers what, or has it wait, or done. */
	#step(plan) {
		const [sources, player] = [this.#sources, this.#player];
		const { soon } = sources;
		const { drawer } = player;
		const frame = this.#frame(plan.nth);
		if (!frame) {
			plan.isDone = true;
			return "";
		}
		this.#warm(plan, frame);
		soon.look(castOf(frame), plan, this.#early);
		const joined = player.soon(frame, soon);
		// Painted, or a step of 3D: that was this one's turn.
		if (soon.did) return soon.what;
		const lacks = drawer.lacks(joined);
		if (!lacks) {
			plan.isDone = true;
			return "";
		}
		drawer.ready(lacks.pipelines);
		if (plan.isNear) {
			if (lacks.gradients.length) {
				drawer.readyGradient(...lacks.gradients[0]);
				return "gradient";
			}
			// The letters of a mask may be among what is on its way.
			if (lacks.shapes.length && !lacks.pipelines.size && !soon.isComing) {
				drawer.readyShape(lacks.shapes[0]);
				return "shape of a mask";
			}
			if (lacks.pictures.length && !plan.isFull) {
				plan.isFull = drawer.send(lacks.pictures[0]) === "full";
				return "picture";
			}
			if (lacks.rooms.length && !lacks.pipelines.size && !soon.isComing && !plan.hasRooms) {
				plan.hasRooms = true;
				drawer.readyRooms(lacks.rooms);
				return "rooms";
			}
		}
		if (lacks.pipelines.size || soon.isComing) plan.waits = { news: this.#news, ready: soon.waits, isOver: false };
		else if (plan.isNear) plan.isDone = true;
		// Until its files may be opened.
		else plan.waits = { news: "", ready: [], isOver: true };
		return "a look";
	}
}
