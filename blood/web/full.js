// The full versions of videos from links. A small copy comes first, so that it can be used at once, and the server fetches
// the full one after it: here is how far that is, and what stops it or begins it again. The export waits for it (export.js).
import { coming } from "./coming.js";
import { askMedia, onFiles } from "./projects.js";
import { say } from "./words.js";

/** How long the line says that it is there, in milliseconds, and how long a server that is not there is left alone. */
const SHOWN = 4000;
const AWAY = 3000;

/** The small copies of the open project, by id: `{ id, name, is, row }`, `is` one of "coming", "stopped" and "failed". */
let all = new Map();
/** The project they are of, as the list of the files says it. */
let of = null;
const listeners = new Set();
const changed = () => listeners.forEach((one) => one());

/** Calls `listener` when a full version is there, failed, was stopped or begun again. Answers what ends that. */
export function onFull(listener) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}
/** What becomes of the full version of this file: "coming", "stopped", "failed", or undefined when it is no small copy. */
export const fullOf = (id) => all.get(id)?.is;
/** Whether one of the open project is on its way. */
export const isComing = () => [...all.values()].some(({ is }) => is === "coming");

/** Fetches the full version after all. */
export function getFull(id) {
	const one = all.get(id);
	if (!one || one.is === "coming") return;
	one.row?.gone();
	bring(one);
}

async function bring(one) {
	const mine = all;
	const goesOn = () => mine === all && one.is === "coming";
	one.is = "coming";
	const row = coming(one.name, () => {
		one.is = "stopped";
		// The ask that waits for it hears that it is over.
		askMedia({ do: "full", media: one.id, stop: true }).catch(() => {});
		changed();
	});
	one.row = row;
	const far = ({ part } = {}) => row.far(`${say("Full quality", "Kualitas penuh")}${part > 0 ? ` ${Math.floor(part * 100)}%` : ""}`, part);
	far();
	changed();
	while (goesOn()) {
		try {
			const got = await askMedia({ do: "full", media: one.id }, { goesOn, tell: far });
			if (!goesOn()) break;
			if (got?.stopped) {
				one.is = "stopped";
				break;
			}
			all.delete(one.id);
			changed();
			row.far(say("Full quality is in", "Kualitas penuh sudah masuk"), 1);
			return void setTimeout(row.gone, SHOWN);
		} catch (error) {
			if (!goesOn()) break;
			// The server is not there for a moment, as when it changes to a newer one: what was fetched goes on with it.
			if (error.name === "TypeError") {
				await new Promise((next) => setTimeout(next, AWAY));
				continue;
			}
			one.is = "failed";
			changed();
			return row.failed(`${say("No full quality", "Kualitas penuh gagal diambil")}: ${error.message}`, () => mine === all && bring(one));
		}
	}
	row.gone();
	changed();
}

onFiles((files, project) => {
	if (of !== project) {
		for (const { row } of all.values()) row?.gone();
		[of, all] = [project, new Map()];
	}
	const there = new Map(files.map((file) => [file.id, file]));
	for (const [id, one] of all) {
		const file = there.get(id);
		if (file?.light || (file && one.is === "coming")) continue;
		// It is gone from the project, or somebody else got the full one.
		one.is = "";
		one.row?.gone();
		all.delete(id);
	}
	for (const { id, name, light, missing } of files) {
		if (!light || missing || all.has(id)) continue;
		const one = { id, name, is: "stopped", row: null };
		all.set(id, one);
		if (!light.stopped) bring(one);
	}
	changed();
});
