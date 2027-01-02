// Reads the sound of a file piece after piece. A decoder that begins in the middle of a file is wrong for some packets,
// and files tell the times of their packets to a millisecond or worse: so what follows on the piece before goes on with
// the same decoder, without a seam. Only what is asked for out of its turn begins anew, a little earlier.

/** Seconds a new decoder gets before what is asked for. */
const BEFORE = 0.15;
/** So many decoders wait for what comes next in a file: as many clips of it can play at once. */
const MOST = 3;

export class Onward {
	#sink;
	#first;
	/** By the second they go on from: `{ rows, held }`, the samples that come, and those that belong to the next piece too. */
	#waiting = new Map();

	/** `first` is when the sound of the file begins, which can be before 0. */
	constructor(sink, first) {
		this.#sink = sink;
		this.#first = first;
	}

	/**
	 * Hands the samples from `start` to `end` seconds and `over` seconds more to `take`, one after the other. They stay
	 * this one's: whoever wants to keep one copies it. The next piece begins at `end`. Where `take` answers false it is left
	 * there. Answers whether all of it was read.
	 */
	async read(start, end, over, take) {
		const waits = this.#waiting.get(start);
		this.#waiting.delete(start);
		if (waits)
			try {
				return await this.#go(waits, end, over, take);
			} catch {
				// The browser may take a decoder away that waited for long: a new one reads the piece.
			}
		const rows = this.#sink.samples(Math.max(this.#first, start - BEFORE));
		return this.#go({ rows, held: [] }, end, over, take);
	}

	async #go({ rows, held }, end, over, take) {
		const next = [];
		let isLeft = false;
		/** Whether the piece goes on after this sample, which the next one may need as well. */
		const goesOn = async (sample) => {
			const isOver = sample.timestamp >= end + over;
			if (sample.timestamp + sample.duration > end) next.push(sample);
			if (!isOver) isLeft = (await take(sample)) === false;
			if (next.at(-1) !== sample) sample.close();
			return !isOver && !isLeft;
		};
		try {
			while (held.length) if (!(await goesOn(held.shift()))) break;
			let isOver = held.length > 0 || (next.length > 0 && next.at(-1).timestamp >= end + over);
			while (!isOver && !isLeft) {
				const { done, value } = await rows.next();
				// The file is at its end: nothing waits for more.
				if (done) {
					close(next);
					return true;
				}
				isOver = !(await goesOn(value));
			}
		} catch (error) {
			close([...next, ...held]);
			rows.return().catch(() => {});
			throw error;
		}
		if (isLeft) {
			close([...next, ...held]);
			rows.return().catch(() => {});
			return false;
		}
		this.#waiting.set(end, { rows, held: [...next, ...held] });
		if (this.#waiting.size > MOST) this.#leave(this.#waiting.keys().next().value);
		return true;
	}

	/** Nobody goes on at `start`. */
	forget(start) {
		if (this.#waiting.has(start)) this.#leave(start);
	}

	#leave(start) {
		const { rows, held } = this.#waiting.get(start);
		this.#waiting.delete(start);
		close(held);
		rows.return().catch(() => {});
	}

	/** Lets go of all decoders. Before the file is closed. */
	close() {
		for (const start of [...this.#waiting.keys()]) this.#leave(start);
	}
}

function close(samples) {
	for (const sample of samples) sample.close();
}
