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
	/** When each of the steps that wait was made, by their counts, the oldest first. */
	#made = new Map();
	/** The counts of the first and the last step that were kept, or "". Null: something is kept, and it is not known what. */
	#has = "";

	constructor(seat, project) {
		Object.assign(this, { seat, project });
	}

	/** What was kept of this writer before is this seat's now. It goes, or is written anew, once it is clear what still waits: until then another tab finds it. */
	tookOver() {
		this.#has = null;
		if (!this.seat.host.pending.size) return this.keep();
		this.waits();
		this.seat.settled().then(
			() => this.keep(),
			() => {},
		);
	}

	waits() {
		const now = performance.now();
		for (const count of this.seat.host.pending.keys()) if (!this.#made.has(count)) this.#made.set(count, now);
		this.#timer ??= setTimeout(() => this.#look(), WAITS);
	}

	/** While somebody works there is nearly always one on its way: only when one really waits is anything written down. */
	#look() {
		this.#timer = null;
		const { pending } = this.seat.host;
		for (const count of this.#made.keys()) if (!pending.has(count)) this.#made.delete(count);
		if (!pending.size) return this.keep();
		const [first] = this.#made.values();
		const left = WAITS - (performance.now() - (first ?? 0));
		// A timer may come a moment early.
		if (left < 5) this.keep();
		this.#timer = setTimeout(() => this.#look(), left < 5 ? WAITS : left);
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

const namesOf = (project) => Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((name) => name?.startsWith(`${BEGINS}${project}.`));

/**
 * What a page that is gone kept of this project, as `take` of host/keep.js gives it, or null. `isFree(writer)` answers
 * whether no page has that name any more, and holds it then: it may wait for one that is just ending. What is found stays
 * kept until `Waiting.tookOver` of the new page.
 */
export async function leftBy(project, isFree) {
	let names = [];
	try {
		names = namesOf(project);
	} catch {
		// Nothing can be kept in this browser.
	}
	for (const name of names)
		try {
			const read = () => JSON.parse(storage.getItem(name));
			const value = read();
			if (value?.v !== 1 || !value.steps?.length || name !== keyOf(project, value.writer) || !(await isFree(value.writer))) continue;
			// The server may have answered that page before it ended.
			const now = read();
			if (now) return now;
		} catch {
			// Another version wrote it.
		}
	return null;
}

/** The project was deleted: another one may get its name, and has nothing to do with these. */
export function forgetProject(project) {
	try {
		for (const name of namesOf(project)) storage.removeItem(name);
	} catch {
		// See above.
	}
}
