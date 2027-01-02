// Pictures that were painted for a moment to come. Who paints keeps one for each row of the reader: one that was painted
// early waits here under what it shows, and takes the place of the row's own when that is asked for.

export class Early {
	#made = new Map();
	/** What rows had before: painted again in place of a new one. */
	#spare = [];

	/** What was painted under this name, or nothing. It stays here. */
	find(key) {
		return this.#made.get(key)?.entry ?? null;
	}

	put(key, entry) {
		this.#made.set(key, { entry, at: performance.now() });
	}

	/** The same for the row that shows it now, in place of `old`. */
	take(key, old) {
		if (!this.#made.size) return null;
		const found = this.find(key);
		if (!found) return null;
		this.#made.delete(key);
		if (old.canvas) this.#spare.push(old);
		return found;
	}

	/** One to paint into, or nothing. */
	spare() {
		return this.#spare.pop() ?? null;
	}

	/** Lets go of what waits since before `time`. */
	letGo(time = Infinity) {
		for (const [key, { at }] of this.#made) if (at < time) this.#made.delete(key);
		if (!this.#made.size) this.#spare.length = 0;
	}
}
