// A writer's history and its unanswered steps, kept in the browser's storage while the page loads again: after an
// update of the editor, or when the person loads it again or comes back in the same tab.
//
//   keep(sessionStorage, projectId, host)      before the page goes
//   const kept = take(sessionStorage, projectId)   in the new page, after `host.open` with `kept`
//   host.takeUp(kept.steps)                    and send what it answers again
//
// A seat of the server does the last two by itself when it is given `kept` (seat.js).
//
// `storage` is anything with getItem, setItem and removeItem.

import { toText } from "./message.js";

const KEEP_FORMAT = 1;
const key = (project) => `editor.unanswered.${project}`;

/**
 * Stores what `host.leave()` gives, with the line of steps it follows (`line`); without the history when the storage has too little room for both. False when it
 * refused the steps too (it is full, or switched off).
 */
export function keep(storage, project, host, line = "") {
	const left = host.leave();
	const value = {
		v: KEEP_FORMAT,
		writer: left.writer,
		line,
		seen: left.seen,
		next: left.next,
		history: left.history,
		steps: left.steps.map(toText),
	};
	return putBack(storage, project, value) || putBack(storage, project, { ...value, history: null });
}

/** Stores what `take` gave again: for a page that goes before it could use it. */
export function putBack(storage, project, kept) {
	try {
		storage.setItem(key(project), JSON.stringify(kept));
		return true;
	} catch {
		return false;
	}
}

/** What was kept, once: it is removed. Null when there is nothing this version can read. */
export function take(storage, project) {
	let value = null;
	try {
		value = JSON.parse(storage.getItem(key(project)) ?? "null");
		storage.removeItem(key(project));
	} catch {
		return null;
	}
	if (!value || value.v !== KEEP_FORMAT || !Array.isArray(value.steps))
		return null;
	return value;
}
