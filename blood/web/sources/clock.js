// Waiting a moment, also in a page nobody sees. There the browser holds the timers of a page back, to one a second and
// after a while to one a minute: an export that waits a moment at each cut, or rests to leave the computer usable, would
// hardly go on behind another window. The timers of a worker are not held back.

let worker = null;
let isBroken = false;
let count = 0;
const waits = new Map();

function begun() {
	const made = new Worker(new URL("./clock-worker.js", import.meta.url), { type: "module" });
	made.onmessage = ({ data: id }) => {
		const done = waits.get(id);
		waits.delete(id);
		done?.();
	};
	// Without it those who wait go on at once, and the next ones have the timers of the page.
	made.onerror = () => {
		isBroken = true;
		const all = [...waits.values()];
		waits.clear();
		for (const done of all) done();
	};
	return made;
}

/** Calls `done` after so many milliseconds. Answers a function that calls it off. */
export function after(ms, done) {
	if (isBroken || !globalThis.document?.hidden) {
		const timer = setTimeout(done, ms);
		return () => clearTimeout(timer);
	}
	worker ??= begun();
	const id = (count += 1);
	waits.set(id, done);
	worker.postMessage([id, ms]);
	return () => waits.delete(id);
}
