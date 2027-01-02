// The two clocks of a computer while somebody speaks: one that a person or the system can set, and one that only counts.

/** So long nothing came from the microphone, and time went on: the computer slept. Milliseconds. */
const SLEPT = 3000;
/** The clock of the computer was set when it is off by more than this from one that only counts. Milliseconds. */
const SET = 500;

export class Clocks {
	#now;
	#steady;
	#apart;
	/** When the last piece came and when it was heard, and how many came since nothing did for a while. */
	#last = null;

	constructor(now = Date.now, steady = () => performance.now()) {
		[this.#now, this.#steady] = [now, steady];
		this.#apart = now() - steady();
	}

	/** How far the clock was set since this began. */
	get set() {
		const by = this.#now() - this.#steady() - this.#apart;
		return Math.abs(by) > SET ? by : 0;
	}

	/** Whether the computer slept right before this piece. One that was begun before that comes first. */
	slept(piece, rate) {
		const last = this.#last;
		const came = this.#steady();
		const length = (piece.samples.length / rate) * 1000;
		const since = last && came - last.came > SLEPT ? 0 : (last?.since ?? Infinity) + 1;
		this.#last = { came, heard: piece.ms, since };
		return !!last && since < 10 && piece.ms - last.heard - length > SLEPT;
	}
}
