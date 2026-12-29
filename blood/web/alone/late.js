// What a page did in its last moment. The page goes, and the worker with it, before a save is over: what is not saved
// yet goes where the browser writes at once. The next page puts it into the store.
import { ask } from "./ask.js";

/** Before the id of a project, where the browser keeps it. */
const LATE = "editor.aside.";
/** Milliseconds: a page that was reloaded comes before the one it follows has let go of the project. */
export const PATIENCE = 2000;

/** Keeps `{ n, text, files }` of a project, `n` the last save it knew of or had begun. Answers false when it is too large for that. */
export function putAside(id, late) {
	try {
		localStorage.setItem(LATE + id, JSON.stringify(late));
		return true;
	} catch {
		return false;
	}
}

export function forgetAside(id) {
	try {
		localStorage.removeItem(LATE + id);
	} catch {
		// Nothing was kept there then.
	}
}

/** Puts what was set aside of a project into the store. It goes away only when the store has it, or something newer. */
export async function bringBack(id) {
	try {
		const late = localStorage.getItem(LATE + id);
		if (late === null) return;
		const { n, text, files } = JSON.parse(late);
		await ask("rescue", [id, { n, text: new TextEncoder().encode(text), files }, PATIENCE]);
		// The page before this one may have written once more in between.
		if (localStorage.getItem(LATE + id) === late) forgetAside(id);
	} catch (error) {
		// It stays there for the next time.
		console.info(`What was set aside is not saved yet: ${error.message}`);
	}
}

/** The same of every project. */
export async function bringAllBack() {
	let ids = [];
	try {
		ids = Object.keys(localStorage).filter((key) => key.startsWith(LATE)).map((key) => key.slice(LATE.length));
	} catch {
		// This browser keeps nothing.
	}
	await Promise.all(ids.map(bringBack));
}
