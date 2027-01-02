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

/** Has the window and the line of ../removed.js ask this browser. */
export function removedHere() {
	keepsRemoved({
		async list() {
			const projects = (await ask("removed")).map(({ id, name, at, bytes }) => ({ key: `project/${id}`, what: "project", name: titleOf(name), at, until: at + LASTS, bytes }));
			const lists = HERE.flatMap((pack) => removedIn(libraryHere(pack)).map(({ at, list, name }) => ({ key: `list/${pack}/${list}/${name}`, what: WHAT[list], name, at, until: at + LASTS, bytes: 0 })));
			return [...projects, ...lists].sort((a, b) => b.at - a.at);
		},
		async back(key) {
			const [what, first, list, ...name] = key.split("/");
			if (what === "project") {
				await ask("back", [first]);
				return { what, id: first };
			}
			const now = putBackIn(libraryHere(first), list, name.join("/"));
			if (now) putHere(first, now);
			return { what: WHAT[list], pack: first, name: name.join("/") };
		},
		async end(keys) {
			let bytes = 0;
			for (const key of keys) if (key.startsWith("project/")) bytes += await ask("end", [key.slice(8)]);
			for (const pack of HERE) putHere(pack, endedIn(libraryHere(pack), ({ list, name }) => keys.includes(`list/${pack}/${list}/${name}`)));
			return bytes;
		},
	});
}
