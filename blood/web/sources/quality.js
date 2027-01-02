// How many pixels the preview gets of those there is room for. "automatic" watches the pictures come while it plays:
// when too many are late it goes a step down, after a good while it tries the step above again, and standing still it
// is always full. Fewer pixels help only where the pixels are what is slow: a small preview keeps all it has, and a
// step that made nothing faster is taken back.

/** The steps, as shares of the width and the height. */
const STEPS = [1, 0.5, 0.25];
const NAMED = { full: 1, half: 0.5, quarter: 0.25 };
export const QUALITIES = [...Object.keys(NAMED), "automatic"];

/** So long it watches before it judges, in milliseconds, and so many of the pictures may be missing in it. */
const WATCHED = 700;
const MISSING = 0.12;
/** After a change of the size everything is made anew once: that is not counted. */
const SETTLES = 250;
/** Smooth for so long, it tries more pixels; when those were too many, it waits twice as long the next time. */
const TRIES = 4000;
const LONGEST = 60000;
/** Under so many pixels it is never made: a card draws them in no time, and a person sees each one that is missing. */
const FEWEST = 50000;
/** A step has helped when the pictures come in less than this part of the time from before. */
const HELPED = 0.85;
/** After one that did not it goes no step down for so long, and for twice as long the next time. */
const HOLDS = 5000;
/** A wait longer than this is no slow picture: the page was hidden, or the computer slept. */
const AWAY = 2000;

/** Counts the pictures that are missing while a film plays. */
class Watch {
	#last = null;
	#quiet = 0;
	#watched = 0;
	#missing = 0;
	#count = 0;

	begin() {
		this.#last = null;
		this.#quiet = SETTLES;
		this.#clear();
	}

	#clear() {
		this.#watched = this.#missing = this.#count = 0;
	}

	/**
	 * The screen asks for a picture at `now`, in milliseconds, of a film with `fps` pictures a second. Once it has watched long
	 * enough it answers `{ watched, each, missing }`: how long, the time from one picture to the next, and the share that was
	 * missing. "away" after a wait that is none of a film, and else nothing.
	 */
	tick(now, fps) {
		const wait = this.#last === null ? 0 : now - this.#last;
		this.#last = now;
		if (wait <= 0) return null;
		if (wait > AWAY) return "away";
		if (this.#quiet > 0) {
			this.#quiet -= wait;
			return null;
		}
		// A screen shows 60 pictures a second, whatever the film has more.
		const due = Math.max(1000 / fps, 1000 / 60);
		this.#count++;
		this.#watched += wait;
		this.#missing += Math.max(0, Math.round(wait / due) - 1) * due;
		if (this.#watched < WATCHED) return null;
		const seen = { watched: this.#watched, each: this.#watched / this.#count, missing: this.#missing / this.#watched };
		this.#clear();
		return seen;
	}
}

/**
 * Whether a computer is too slow for a film and all that moves beside it. Then what is beside it moves seldom, so that the
 * film gets that time. Smooth for a good while, all of it is tried again; each time in vain it waits twice as long.
 */
export class Spares {
	#watch = new Watch();
	#smooth = 0;
	#patience = TRIES;
	isBehind = false;

	begin() {
		this.#watch.begin();
	}

	tick(now, fps) {
		const seen = this.#watch.tick(now, fps);
		if (seen === "away") return this.begin();
		if (!seen) return;
		const isLate = seen.missing > MISSING;
		this.#smooth = isLate ? 0 : this.#smooth + seen.watched;
		if (isLate && !this.isBehind) {
			this.isBehind = true;
			this.#patience = Math.min(LONGEST, this.#patience * 2);
		} else if (this.isBehind && this.#smooth >= this.#patience) {
			this.isBehind = false;
			this.#smooth = 0;
		}
	}
}

export class Quality {
	#name = "full";
	#step = 0;
	#watch = new Watch();
	#smooth = 0;
	#patience = TRIES;
	#tried = false;
	/** From one picture to the next before the last step down, until it is known whether that helped. */
	#before = null;
	#holds = 0;
	#held = HOLDS;
	/** Where "automatic" begins: on a weak computer a step down, and more pixels when that went well for a while. */
	#first;
	/** How many pixels there is room for. */
	pixels = Infinity;

	constructor(isWeak = false) {
		this.#first = isWeak ? 1 : 0;
	}

	get name() {
		return this.#name;
	}

	set name(name) {
		if (!QUALITIES.includes(name)) throw Error(`The preview has no quality "${name}": it is one of ${QUALITIES.join(", ")}.`);
		this.#name = name;
		this.#step = this.#first;
		this.#patience = TRIES;
		this.#tried = false;
		this.#before = null;
		this.#holds = 0;
		this.#held = HOLDS;
		this.begin();
	}

	/** The share of the width and of the height that is drawn, playing or standing still. */
	share(isPlaying) {
		if (this.#name !== "automatic") return NAMED[this.#name];
		return isPlaying ? STEPS[this.#step] : 1;
	}

	/** Playing begins, or goes on somewhere else, or the size changed. */
	begin() {
		this.#watch.begin();
		this.#smooth = 0;
	}

	/**
	 * The screen asks for a picture at `now`, in milliseconds, of a film with `fps` pictures a second. True when the
	 * size has to change for it.
	 */
	tick(now, fps) {
		if (this.#name !== "automatic") return false;
		const seen = this.#watch.tick(now, fps);
		if (seen === "away") this.begin();
		if (!seen || seen === "away") return false;
		const { watched, each } = seen;
		const isLate = seen.missing > MISSING;
		this.#smooth = isLate ? 0 : this.#smooth + watched;
		this.#holds = Math.max(0, this.#holds - watched);
		const inVain = isLate && this.#before !== null && each > this.#before * HELPED;
		this.#before = null;
		const canGoDown = this.#step < STEPS.length - 1 && !this.#holds && this.pixels * STEPS[this.#step + 1] ** 2 >= FEWEST;
		if (inVain) {
			this.#holds = this.#held;
			this.#held = Math.min(LONGEST, this.#held * 2);
			this.#tried = false;
			this.#step--;
		} else if (isLate && canGoDown) {
			this.#before = each;
			if (this.#tried) this.#patience = Math.min(LONGEST, this.#patience * 2);
			this.#tried = false;
			this.#step++;
		} else if (!isLate && this.#step > 0 && this.#smooth >= this.#patience) {
			this.#tried = true;
			this.#step--;
		} else {
			// What was tried has held.
			if (this.#smooth >= this.#patience) this.#tried = false;
			return false;
		}
		this.begin();
		return true;
	}
}
