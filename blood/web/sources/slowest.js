// The slowest pictures of a film while it plays, and what was made for each: to find out where a film stops for a moment.
//
//   show.measure();                     // from now on; play the film
//   show.measured.list                  // the slowest first
//
// A picture is one of the screen. `gap` are the milliseconds until the one after it, `drawing` those that drawing it took
// on the page, `ahead` what getting ready took after it. `firsts` is what had to be made while it was drawn.

export class Slowest {
	/** Pictures so far, and how many of them drew a frame of the film. */
	count = 0;
	drawn = 0;
	/** The longest step of getting ready between two pictures, in milliseconds, and what it was. */
	longestStep = { ms: 0, what: "" };
	#most;
	#all = [];
	#now = null;

	constructor(most = 20) {
		this.#most = most;
	}

	/** A picture of the screen begins at `at`: the one before it is over. */
	begins(at, seconds) {
		const now = this.#now;
		if (now) {
			now.gap = at - now.at;
			this.#all.push(now);
			if (this.#all.length > this.#most * 4) this.#sort();
		}
		this.count++;
		this.#now = { at, seconds, gap: 0, drawing: 0, ahead: 0, firsts: [] };
	}

	drew(ms, firsts) {
		if (!this.#now) return;
		this.drawn++;
		this.#now.drawing += ms;
		this.#now.firsts.push(...firsts);
	}

	worked(ms, step) {
		if (step.ms > this.longestStep.ms) this.longestStep = step;
		if (this.#now) this.#now.ahead += ms;
	}

	/** The film stopped: what comes after it is no gap, but what the last picture took is. */
	ends() {
		if (this.#now) this.#all.push({ ...this.#now, gap: this.#now.drawing + this.#now.ahead });
		this.#now = null;
	}

	#sort() {
		this.#all.sort((a, b) => b.gap - a.gap);
		this.#all.length = Math.min(this.#all.length, this.#most);
	}

	get list() {
		this.#sort();
		return this.#all.map(({ seconds, gap, drawing, ahead, firsts }) => ({ seconds, gap, drawing, ahead, firsts }));
	}
}
