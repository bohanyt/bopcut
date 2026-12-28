// How many pixels the preview gets of those there is room for. "automatic" watches the pictures come while it plays:
// when too many are late it goes a step down, after a good while it tries the step above again, and standing still it
// is always full.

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
/** A wait longer than this is no slow picture: the page was hidden, or the computer slept. */
const AWAY = 2000;

export class Quality {
	#name = "full";
	#step = 0;
	#last = null;
	#quiet = 0;
	#watched = 0;
	#missing = 0;
	#smooth = 0;
	#patience = TRIES;
	#tried = false;

	get name() {
		return this.#name;
	}

	set name(name) {
		if (!QUALITIES.includes(name)) throw Error(`The preview has no quality "${name}": it is one of ${QUALITIES.join(", ")}.`);
		this.#name = name;
		this.#step = 0;
		this.#patience = TRIES;
		this.#tried = false;
		this.begin();
	}

	/** The share of the width and of the height that is drawn, playing or standing still. */
	share(isPlaying) {
		if (this.#name !== "automatic") return NAMED[this.#name];
		return isPlaying ? STEPS[this.#step] : 1;
	}

	/** Playing begins, or goes on somewhere else, or the size changed. */
	begin() {
		this.#last = null;
		this.#quiet = SETTLES;
		this.#clear();
		this.#smooth = 0;
	}

	#clear() {
		this.#watched = 0;
		this.#missing = 0;
	}

	/**
	 * The screen asks for a picture at `now`, in milliseconds, of a film with `fps` pictures a second. True when the
	 * size has to change for it.
	 */
	tick(now, fps) {
		if (this.#name !== "automatic") return false;
		const wait = this.#last === null ? 0 : now - this.#last;
		this.#last = now;
		if (wait <= 0) return false;
		if (wait > AWAY) {
			this.begin();
			return false;
		}
		if (this.#quiet > 0) {
			this.#quiet -= wait;
			return false;
		}
		// A screen shows 60 pictures a second, whatever the film has more.
		const due = Math.max(1000 / fps, 1000 / 60);
		this.#watched += wait;
		this.#missing += Math.max(0, Math.round(wait / due) - 1) * due;
		if (this.#watched < WATCHED) return false;
		const isLate = this.#missing > MISSING * this.#watched;
		this.#smooth = isLate ? 0 : this.#smooth + this.#watched;
		this.#clear();
		if (isLate && this.#step < STEPS.length - 1) {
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
