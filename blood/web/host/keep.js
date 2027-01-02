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

import { toBytes, toText } from "./message.js";

const KEEP_FORMAT = 1;
const BEGINS = "editor.unanswered.";
const key = (project) => `${BEGINS}${project}`;
/** The most of a history that is kept, in letters: a browser has room for five million of all projects of a tab. */
const MOST_HISTORY = 1e6;

/** The newest steps of a history, as many as there is room for. */
export function newestOf(history, most = MOST_HISTORY) {
	if (!history || history.length <= most) return history;
	const all = JSON.parse(history);
	let left = most;
	const last = (list = [], room = left) => {
		let from = list.length;
		for (; from > 0; from -= 1) {
			const size = JSON.stringify(list[from - 1]).length + 1;
			if (size > room) break;
			room -= size;
			left -= size;
		}
		return list.slice(from);
	};
	// What can be redone gets a part of it, and what can be undone the rest.
	return JSON.stringify({ v: all.v, cleared: last(all.cleared, left / 8), undone: last(all.undone, left / 4), done: last(all.done), taken: last(all.taken) });
}

/**
 * The history without the steps of `steps` up to the count `answered`, and those they did again: others may have come
 * before them in the log, so what the history has to take them back may be out of date.
 */
export function withoutThose(history, steps, answered) {
	const gone = new Set();
	for (const text of steps) {
		const { writer, seq, undo, redo } = JSON.parse(toText(toBytes(text)));
		if (seq <= answered && !undo) gone.add(redo ?? `${writer}#${seq}`);
	}
	if (!history || !gone.size) return history;
	const all = JSON.parse(history);
	for (const [name, list] of Object.entries(all)) if (Array.isArray(list)) all[name] = list.filter(({ id }) => !gone.has(id));
	return JSON.stringify(all);
}

/**
 * Stores what `host.leave()` gives, with the line of steps it follows (`line`); without the history when the storage has too little room for both. False when it
 * refused the steps too (it is full, or switched off).
 */
export function keep(storage, project, host, line = "") {
	const value = unansweredOf(host, line);
	return putBack(storage, project, value) || putBack(storage, project, { ...value, history: null });
}

/** What a writer's host has that the server may not know: as `take` gives it back. */
export function unansweredOf(host, line, mostHistory = MOST_HISTORY) {
	const left = host.leave();
	return {
		v: KEEP_FORMAT,
		writer: left.writer,
		line,
		seen: left.seen,
		next: left.next,
		history: newestOf(left.history, mostHistory),
		steps: left.steps.map(toText),
	};
}

/** Stores what `take` gave again: for a page that goes before it could use it. */
export function putBack(storage, project, kept) {
	const text = JSON.stringify(kept);
	const put = () => {
		try {
			storage.setItem(key(project), text);
			return true;
		} catch {
			return false;
		}
	};
	return put() || (makeRoom(storage, project) && put()) || (forgetList(storage, project) && put());
}

/** Where the list of what an agent changed is kept (ai-changes.js): whole projects as they were. An undo matters more. */
const LISTS = "editor.ai-changes.";
function forgetList(storage, project) {
	try {
		const isThere = storage.getItem(LISTS + project) !== null;
		storage.removeItem(LISTS + project);
		return isThere;
	} catch {
		return false;
	}
}

/** Takes away what is kept of other projects, when nothing of it is still to be sent, and their lists. Answers whether there was any. */
function makeRoom(storage, project) {
	try {
		const names = Array.from({ length: storage.length ?? 0 }, (_, i) => storage.key(i)).filter(Boolean);
		const others = names.filter((name) => name.startsWith(BEGINS) && name !== key(project));
		const idle = [...others.filter((name) => !JSON.parse(storage.getItem(name))?.steps?.length), ...names.filter((name) => name.startsWith(LISTS) && name !== LISTS + project)];
		for (const name of idle) storage.removeItem(name);
		return idle.length > 0;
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
