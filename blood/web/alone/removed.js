// What was thrown away in a browser without a server (../removed.js): the projects of its store, and the styles and curves
// that were kept in it. They are gone for good after as many days as with a server.
import { endedIn, LASTS, putBackIn, removedIn } from "../removed-lists.js";
import { keepsRemoved } from "../removed.js";
import { titleOf } from "../words.js";
import { ask } from "./ask.js";

/** The packages whose lists this browser keeps, and under what name (../wants.js). */
export const HERE = ["text", "animation"];
const WHAT = { styles: "style", gone: "style", curves: "curve" };
export const nameOf = (pack) => `editor.library.${pack}`;

export function libraryHere(pack) {
	try {
		const all = JSON.parse(localStorage.getItem(nameOf(pack))) ?? {};
		return all.removed ? endedIn(all, ({ at }) => at + LASTS <= Date.now()) : all;
	} catch {
		return {};
	}
}

export function putHere(pack, library) {
	try {
		localStorage.setItem(nameOf(pack), JSON.stringify(library));
	} catch {
		// No room or no storage: they last as long as the page.
	}
}

const listKey = (pack) => ({ list, name }) => `list/${pack}/${list}/${name}`;

/** Puts a style or a curve back into its list. */
export async function listBack(key) {
	const [, pack, list, ...rest] = key.split("/");
	const name = rest.join("/");
	const now = putBackIn(libraryHere(pack), list, name);
	if (now) putHere(pack, now);
	return { what: WHAT[list], pack, name };
}

/** Has the window and the line of ../removed.js ask this browser. */
export function removedHere() {
	keepsRemoved({
		async list() {
			const projects = (await ask("removed")).map(({ id, name, at, bytes }) => ({ key: `project/${id}`, what: "project", name: titleOf(name), at, bytes }));
			const lists = HERE.flatMap((pack) => removedIn(libraryHere(pack)).map((one) => ({ key: listKey(pack)(one), what: WHAT[one.list], name: one.name, at: one.at, bytes: 0 })));
			return [...projects, ...lists].sort((a, b) => b.at - a.at).map((one) => ({ ...one, until: one.at + LASTS }));
		},
		async back(key) {
			const [what, id] = key.split("/");
			if (what === "list") return listBack(key);
			await ask("back", [id]);
			return { what, id };
		},
		async end(keys) {
			let bytes = 0;
			for (const key of keys) if (key.startsWith("project/")) bytes += await ask("end", [key.slice(8)]);
			for (const pack of HERE) putHere(pack, endedIn(libraryHere(pack), (one) => keys.includes(listKey(pack)(one))));
			return bytes;
		},
	});
}
