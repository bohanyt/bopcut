// What makes a project again after its module is gone: the calls that opened it, and every call
// since that changed it. All of it is bytes outside wasm memory.
//
// The module gives the same answers to the same calls in the same order, so playing the journal
// into a new module gives the project back, with its history and the steps that wait for the log.

export class Journal {
	/** The calls that open the project as of the last checkpoint: `open`, and `setHistory` for a writer. */
	start = [];
	/** The calls since, oldest first, as `{ name, bytes, ok }`. */
	calls = [];
	/** How many calls were dropped from the front of `calls` so far. */
	dropped = 0;

	/** A place in the journal that stays the same when its front is dropped. */
	get place() {
		return this.dropped + this.calls.length;
	}

	get bytes() {
		let sum = 0;
		for (const call of this.start) sum += call.bytes.length;
		for (const call of this.calls) sum += call.bytes.length;
		return sum;
	}

	begin(start) {
		this.start = start;
		this.dropped += this.calls.length;
		this.calls = [];
	}

	/**
	 * Adds a call that the module took. A drag sends `again` for every move of the pointer, each in
	 * place of the one before: only the last one is kept.
	 */
	add(name, bytes, ok) {
		const last = this.calls.at(-1);
		const entry = { name, bytes, ok };
		if (name === "again" && ok && last?.name === "again" && last.ok)
			this.calls[this.calls.length - 1] = entry;
		else this.calls.push(entry);
	}

	/** A checkpoint holds everything before `place`: new opening calls, and the calls before it go. */
	checkpoint(start, place = this.place) {
		const gone = Math.max(0, Math.min(place - this.dropped, this.calls.length));
		this.start = start;
		this.calls = this.calls.slice(gone);
		this.dropped += gone;
	}

	/** Every call in the order to play it. */
	all() {
		return [...this.start, ...this.calls];
	}

	clear() {
		this.begin([]);
	}
}
