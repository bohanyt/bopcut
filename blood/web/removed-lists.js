// What a person took out of a list that is kept for them or for a project: files, styles, curves, poses, lights, rules.
// It stays in the same small file, under "removed", until somebody puts it back or its time is over: so one write does
// both, and the file gets no longer by it. The server keeps them so (server/outside.js), and a browser on its own (wants.js).
//
//   { "curves": ["0.3 0 0.7 1"], "removed": [{ "at": 1767300000000, "list": "curves", "name": "0.1 0 0.9 1", "item": "0.1 0 0.9 1" }] }

/** So many days what was thrown away stays, whatever it is. */
export const DAYS = 30;
export const LASTS = DAYS * 86_400_000;
/** So many of what is as small as a line are kept: the oldest go first. A file of a project waits for its time. */
const MOST = 200;

/** The lists of each package in which a person throws things away. Of a style `also` is what said that it is the usual one. */
const LISTS = { media: ["files"], text: ["styles", "gone"], animation: ["curves"], model: ["poses", "lights"], habits: ["rules"] };
const ALSO = ["default", "captions"];

/** A list as `[[name, item]]`: of words, of things with an id or a name, or things by their names. */
function entriesOf(list) {
	if (Array.isArray(list)) return list.map((item) => [typeof item === "string" ? item : String(item?.id ?? item?.name ?? ""), item]);
	return list && typeof list === "object" ? Object.entries(list) : [];
}

export const removedIn = (kept) => (Array.isArray(kept?.removed) ? kept.removed.filter((one) => one && typeof one.name === "string" && Number.isFinite(one.at)) : []);

/** A style that comes with the editor has nothing to keep but its name: that it is away is the thing that was added. */
const isStarter = (item) => item && typeof item === "object" && item.look === undefined;

/**
 * `after` with what was thrown away: all that `before` had under "removed", and what it had in its lists and `after` has
 * not any more. `isFinal(name)`: this one goes for good. What is in a list again is not removed.
 */
export function carried(pack, before, after, { at = Date.now(), isFinal = () => false } = {}) {
	if (!after || !LISTS[pack]) return after;
	const had = new Map();
	for (const list of LISTS[pack]) {
		const [were, are] = [before, after].map((kept) => entriesOf(kept?.[list]));
		const names = new Set(are.map(([name]) => name));
		if (list === "gone") {
			const known = new Set(were.filter(([, item]) => isStarter(item)).map(([name]) => name));
			for (const [name, item] of are) if (isStarter(item) && !known.has(name)) had.set(`${list} ${name}`, { at, list, name, item });
			continue;
		}
		for (const [place, [name, item]] of were.entries()) {
			if (!name || names.has(name) || isFinal(name)) continue;
			const also = ALSO.filter((key) => pack === "text" && before[key] === name && after[key] === undefined);
			// A file goes back to where it stood among the others.
			had.set(`${list} ${name}`, { at, list, name, item, ...(pack === "media" && { place }), ...(also.length && { also }) });
		}
	}
	const isThere = ({ list, name }) => entriesOf(after[list]).some(([other, item]) => other === name && (list !== "gone" || isStarter(item))) !== (list === "gone");
	const stay = removedIn(before).filter((one) => !had.has(`${one.list} ${one.name}`) && !isThere(one) && !isFinal(one.name));
	const all = [...had.values(), ...stay];
	const removed = pack === "media" ? all : all.slice(0, MOST);
	const { removed: _, ...rest } = after;
	return removed.length ? { ...rest, removed } : rest;
}

/** The same with one of them in its list again, in its old place or at the end. Null when it is not there. Of several the one that went last comes first: then each place is right. */
export function putBackIn(kept, list, name) {
	const one = removedIn(kept).find((other) => other.list === list && other.name === name);
	if (!one) return null;
	const { removed, ...rest } = kept;
	const now = rest[list];
	if (list === "gone") rest.gone = (now ?? []).filter((item) => !(isStarter(item) && item.name === name));
	else if (Array.isArray(now) || Array.isArray(one.item) || ["files", "curves", "rules"].includes(list)) rest[list] = (now ?? []).toSpliced(one.place ?? Infinity, 0, one.item);
	else {
		rest[list] = { ...now, [name]: one.item };
		// What `text.bring_back` would bring is there again.
		if (list === "styles" && Array.isArray(rest.gone)) rest.gone = rest.gone.filter((item) => !(item.name === name && item.look !== undefined));
	}
	for (const key of one.also ?? []) rest[key] ??= name;
	const left = removed.filter((other) => other !== one);
	return left.length ? { ...rest, removed: left } : rest;
}

/** The same without those for which `isOver(one)`. */
export function endedIn(kept, isOver) {
	const { removed, ...rest } = kept;
	const left = removedIn(kept).filter((one) => !isOver(one));
	return left.length ? { ...rest, removed: left } : rest;
}
