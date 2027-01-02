// The full versions of videos from links. A small copy comes first, so that it can be used at once, and the server fetches
// the full one after it: here is how far that is, and what stops it or begins it again. The export waits for it (export.js).
import { coming } from "./coming.js";
import { askMedia, lookAgain, onFiles } from "./projects.js";
import { inWords } from "./refusals.js";
import { say } from "./words.js";

/** How long the line says that it is there, in milliseconds, and how long a server that is not there is left alone. */
const SHOWN = 4000;
const AWAY = 3000;

/**
 * The small copies of the open project, by id: `{ id, name, is, row, why, isAsked }`. `is` is "coming", "stopped" or "failed",
 * `why` what is in the way of the full one, and `isAsked` says that the server is just being told of a press.
 */
let all = new Map();
/** The project they are of, as the list of the files says it. */
let of = null;
/** Those of `all` that are followed: see `follow`. */
let followed = null;
const listeners = new Set();
const changed = () => listeners.forEach((one) => one());

/** Calls `listener` when a full version is there, failed, was stopped or begun again. Answers what ends that. */
export function onFull(listener) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}
/** What becomes of the full version of this file: "coming", "stopped", "failed", or undefined when it is no small copy. */
export const fullOf = (id) => all.get(id)?.is;
const isComing = () => [...all.values()].some(({ is }) => is === "coming");

/** Fetches the full version after all. One that can't take the place of the small copy says so first: it may be gigabytes. */
export function getFull(id) {
	const one = all.get(id);
	if (!one || one.is === "coming") return;
	if (one.why) missed(one, one.why);
	else begin(one);
}

async function begin(one) {
	comes(one);
	try {
		await tell(one);
	} catch (error) {
		if (of && all.get(one.id) === one) missed(one, error.name === "TypeError" ? say("bopcut doesn't answer. Is it still running?", "bopcut tidak menjawab. Masih jalan?") : error.message);
		return;
	}
	follow();
}

/** Tells the server of a press. What it said before of this one does not count until it has heard. */
async function tell(one, more) {
	one.isAsked = true;
	try {
		await askMedia({ do: "full", media: one.id, ...more });
	} finally {
		one.isAsked = false;
	}
}

const far = (one, part = 0) => one.row.far(`${say("Full quality", "Kualitas penuh")}${part > 0 ? ` ${Math.floor(part * 100)}%` : ""}`, part);

/** It is on its way, with a line at the edge. */
function comes(one) {
	one.row?.gone();
	one.is = "coming";
	one.row = coming(one.name, () => {
		if (one.is !== "coming") return;
		one.is = "stopped";
		tell(one, { stop: true }).catch(() => {});
		changed();
	});
	far(one);
	changed();
}

function missed(one, why) {
	one.row?.gone();
	one.is = "failed";
	one.row = coming(one.name, () => {});
	one.row.failed(`${say("No full quality", "Kualitas penuh gagal diambil")}: ${why}`, () => all.get(one.id) === one && begin(one));
	changed();
}

/** What the server says of all of them: `{ id: { is, part, why } }`. */
function hear(full) {
	let isThere = false;
	for (const one of [...all.values()]) {
		if (one.isAsked) continue;
		const now = full[one.id];
		if (!now) isThere = true;
		else if (now.is === "coming") {
			if (one.is !== "coming") comes(one);
			far(one, now.part);
		} else if (one.is === "coming" && now.is === "failed") missed(one, inWords(now.why));
		else if (one.is === "coming") {
			one.is = "stopped";
			one.row.gone();
			changed();
		}
	}
	// It is no small copy any more: the list of the files has the full one.
	if (isThere) lookAgain();
}

/**
 * Asks how far they are as long as one is on its way. One ask is for all of them: a browser has six connections to a server,
 * and the steps and the files need them too. It begins nothing: that is for a press.
 */
async function follow() {
	if (followed === all) return;
	const mine = (followed = all);
	const goesOn = () => mine === all && isComing();
	while (goesOn()) {
		try {
			const got = await askMedia({ do: "full" }, { goesOn, tell: ({ full }) => hear(full) });
			if (!got || mine !== all) break;
			hear(got.full);
			if (!goesOn()) break;
		} catch {
			// The server is not there for a moment, as when it changes to a newer one: what was fetched goes on with it.
			if (!goesOn()) break;
		}
		await new Promise((next) => setTimeout(next, AWAY));
	}
	if (followed === mine) followed = null;
}

onFiles((files, project) => {
	if (of !== project) {
		for (const { row } of all.values()) row?.gone();
		[of, all] = [project, new Map()];
	}
	const there = new Map(files.map((file) => [file.id, file]));
	for (const [id, one] of all) {
		const file = there.get(id);
		if (file?.light) continue;
		all.delete(id);
		if (file && one.is === "coming") {
			one.row.far(say("Full quality is in", "Kualitas penuh sudah masuk"), 1);
			setTimeout(one.row.gone, SHOWN);
		} else one.row?.gone();
		one.is = "";
	}
	for (const { id, name, light, missing } of files) {
		if (!light || missing) continue;
		if (!all.has(id)) all.set(id, { id, name, is: "stopped", row: null, why: "", isAsked: false });
		const one = all.get(id);
		one.why = light.why ? inWords(light.why) : "";
		// It is on its way, or somebody else began it again.
		if (!light.stopped && one.is === "stopped" && !one.isAsked) comes(one);
	}
	changed();
	follow();
});
