// Whether the film a take is spoken over still goes on by itself. Somebody who pauses it or moves the playhead ends the
// take. A computer that was too busy for a moment doesn't: its next frame is an old one, and the one after that is where
// the film really is, which looks like a jump and is none.

/** Seconds the playhead can be ahead of where it was going before somebody moved it. */
const MOVED = 0.5;
/** Seconds in which it is learned where the film is going: the first frame can be an old one too. */
const LEARNS = 1;

export class Going {
	#was = null;
	#began = 0;
	/** The time at the film's beginning, as told by the frame that came the least late. */
	#start = Infinity;

	/** After a frame: `at` is the playhead, `time` the clock, both in seconds. True when somebody stopped or moved the film. */
	isLeft({ at, time, playing, length = Infinity }) {
		const was = this.#was;
		this.#was = { at, playing };
		const start = time - at;
		if (!was) this.#began = time;
		// When it only came to its end, people speak on.
		else if (was.playing && !playing) return at < length;
		else if (!playing) return at !== was.at;
		else if (at < was.at) return true;
		else if (time - this.#began > LEARNS && start < this.#start - MOVED) return true;
		if (playing) this.#start = Math.min(this.#start, start);
		return false;
	}
}
