// Steps the server has not taken for a second or longer, as while its disk is full or it is away. They are kept where
// another tab finds them: the one they were made in may be closed, or end by itself, before the server is there again.
// What a page needs that loads again in the same tab is kept apart (host/keep.js).
import { unansweredOf } from "./host/keep.js";

const BEGINS = "editor.left.";
/** How long a step waits before it is kept, in milliseconds. */
const WAITS = 800;
/** The most of the history that is kept with them, in letters: all projects share the room. */
const MOST_HISTORY = 2e5;

const keyOf = (project, writer) => `${BEGINS}${project}.${writer}`;
const storage = (() => {
	try {
		return localStorage;
	} catch {
		return null;
	}
})();

function put(key, value) {
	try {
		storage.setItem(key, JSON.stringify(value));
		return true;
	} catch {
		return false;
	}
}

/** Keeps the steps of a seat that wait, as long as they do. `waits()` is called with each step; nothing runs while none waits. */
export class Waiting {
	#timer = null;
	/** The counts of the first and the last step that were kept, or "". */
	#has = "";

	constructor(seat, project) {
		Object.assign(this, { seat, project });
	}

	waits() {
		this.#timer ??= setTimeout(() => {
			this.#timer = null;
			this.keep();
			if (this.seat.host.pending.size) this.waits();
		}, WAITS);
	}

	/** Writes down what waits now, or takes it away when nothing does. */
	keep() {
		const { host, line } = this.seat;
		const key = keyOf(this.project, this.seat.writer);
		const counts = [...host.pending.keys()];
		const now = counts.length ? `${Math.min(...counts)}-${Math.max(...counts)}` : "";
		if (now === this.#has) return;
		if (!now) storage?.removeItem(key);
		else {
			const value = unansweredOf(host, line, MOST_HISTORY);
			if (!put(key, value) && !put(key, { ...value, history: null })) return;
		}
		this.#has = now;
	}

	/** The page lets go of the project. What waits stays kept. */
	end() {
		clearTimeout(this.#timer);
		this.#timer = null;
		this.keep();
	}
}

/**
 * What a page that is gone kept of this project, as `take` of host/keep.js gives it, or null. `isFree(writer)` answers
 * whether no page has that name any more, and holds it then. It stays kept until the new page says otherwise (`Waiting.keep`).
 */
export async function leftBy(project, isFree) {
	try {
		const names = Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((name) => name?.startsWith(`${BEGINS}${project}.`));
		for (const name of names) {
			const value = JSON.parse(storage.getItem(name));
			if (value?.v === 1 && value.steps?.length && name === keyOf(project, value.writer) && (await isFree(value.writer))) return value;
		}
	} catch {
		// Nothing can be kept in this browser, or another version wrote it.
	}
	return null;
}

/** The page has it, in the same tab or from there. */
export function forget(project, writer) {
	try {
		storage.removeItem(keyOf(project, writer));
	} catch {
		// See above.
	}
}
