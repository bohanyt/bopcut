// The button that changes to a newer version, over HTTP, for the pages of this same editor. A page asks only where the
// editor looks for newer versions at all: its header `server-timing` has "updates" then (pages.js).
//
//   GET  /updates            { ok: true, run, id, on, waits, back, taking, comes, why }
//                              run       another one after each start of the editor
//                              id        the version that runs
//                              on        whether it looks for newer ones by itself
//                              waits     { id, news: { en, id } }: the newer version that is here, or null
//                              back      { id, newer }: the version before, or null. `newer`: it is the one that was left
//                              taking    { id, waits: ["export", …] }: it changes as soon as nothing of that is under way
//                              comes     { id, part }: a newer version is being fetched, `part` of it from 0 to 1, or null
//                              why       why the change that was pressed for did not begin, for a person. Else it is not there
//   POST /updates            {"take":ID}     changes to the version that waits, or that was before
//                            {"cancel":true} not after all, while it still waits
//                            {"on":false}    looks for no newer ones any more, {"on":true} again
//                            {"look":true}   looks now. `why` in the answer says what came in between, for a person
//                            {"hold":"export","page":NAME,"on":true}   a page does something that must not be cut off.
//                                            It says so again every half minute, and "on":false when it is done
//
// Each answers what GET does. When it changes, who listens to a project hears { "e": "update" }, and { "e": "newer" }
// when a version came. Which version starts from now on is written down first: when that can't be, as on a full disk, this
// one goes on as if nothing was pressed. The change itself is the caller's (`change`): the server ends, and the starter
// starts the other.

import { randomUUID } from "node:crypto";
import { notLocal } from "../server/agent-http.js";
import { foreign } from "../server/http.js";
import { messageOf, refuse, say } from "../server/media-http.js";
import { isId } from "./choose.js";
import { saidOf } from "./updates.js";

/** A page that says nothing for so long is gone, in milliseconds. A browser lets a hidden one speak once a minute. */
const LEASE = 180000;
/** That time is counted in steps of so long. What the computer sleeps through is none: it wakes with the page in the middle of its work. */
const STEP = 5000;
/** How often is looked whether something is still under way. */
const LOOK = 500;
/** What a page may be doing. */
const HOLDS = ["export", "recording", "cutout", "speech", "typed"];
/** What a request to an address does that changes something. The steps are answered at once, and sent again when not. */
const WORK = { agent: "agent", media: "file", projects: "file", voice: "speech", matte: "cutout", films: "export" };
const NO_WORK = ["steps", "updates", "tools", "alive"];

/** Counts what requests do: `through(handlers)` are the same handlers, `now()` is what is under way, each once. */
export function busyBy() {
	const under = new Map();
	return {
		now: () => [...under.keys()],
		through: (handlers) =>
			handlers.map((handle) => async (request, response) => {
				const [, top, ...rest] = new URL(request.url, "http://server").pathname.split("/");
				// A project that is downloaded as one file is no small thing either.
				// Where the person is (agent-http.js) is told after each press, and is no work of an AI.
				const what = NO_WORK.includes(top) || (top === "agent" && rest[0] === "at") ? null : request.method !== "GET" && request.method !== "HEAD" ? (WORK[top] ?? "work") : rest.at(-1) === "file" ? "file" : null;
				if (!what) return handle(request, response);
				under.set(what, (under.get(what) ?? 0) + 1);
				try {
					return await handle(request, response);
				} finally {
					const left = under.get(what) - 1;
					if (left) under.set(what, left);
					else under.delete(what);
				}
			}),
	};
}

/** What pages say that they do and must not be cut off, each again every half minute, until it is done. */
export function holdsOf() {
	const holds = new Map();
	let clock = null;
	const step = () => {
		for (const [key, hold] of holds) if ((hold.left -= STEP) <= 0) holds.delete(key);
		if (holds.size) return;
		clearInterval(clock);
		clock = null;
	};
	return {
		/** Takes `{ hold, page, on }`. Answers whether it was that. */
		take({ hold, page, on }) {
			if (!HOLDS.includes(hold) || typeof page !== "string" || page.length > 80) return false;
			const key = `${page} ${hold}`;
			if (on === false) holds.delete(key);
			else if (holds.size < 200 || holds.has(key)) holds.set(key, { what: hold, page, left: LEASE });
			if (holds.size && !clock) (clock = setInterval(step, STEP)).unref();
			return true;
		},
		/** What goes on. The export of the page `but` is left out: it knows of that itself, and sooner. */
		now: (but = null) => [...holds.values()].filter(({ what, page }) => page !== but || what !== "export").map(({ what }) => what),
	};
}

/**
 * What the end of the editor would cut off, for the page whose window closes (web/before-close.js):
 *   GET  /going?page=NAME   { ok: true, going: ["export", …] }: what the server does and the pages, but for the export of that one
 *   POST /going             {"hold":"export","page":NAME,"on":true}, as above
 * A recording is not among it, and no text that is typed: its page keeps the one, and says the other itself.
 */
export function goingHandler({ holds, goesOn }) {
	return async (request, response) => {
		const url = new URL(request.url, "http://server");
		if (url.pathname !== "/going") return false;
		if (notLocal(request)) return refuse(response, 403, "call", "Only this computer may ask for this."), true;
		if (foreign(request)) return refuse(response, 403, "call", "Only this editor's own pages may ask for this."), true;
		if (request.method === "POST") {
			try {
				if (!holds.take(await messageOf(request, response))) return refuse(response, 400, "call", 'Send {"hold":"export","page":NAME,"on":true}.'), true;
			} catch (error) {
				return refuse(response, error.status ?? 503, error.kind ?? "trouble", error.message), true;
			}
		} else if (request.method !== "GET") return refuse(response, 405, "call", "Send GET or POST.", { allow: "GET, POST" }), true;
		say(response, 200, { ok: true, going: [...new Set([...goesOn(), ...holds.now(url.searchParams.get("page"))])].filter((what) => what !== "recording" && what !== "typed") });
		return true;
	};
}

/**
 * `updates` as in updates.js. `busy()` is what the server does now that must not be cut off, `rest()` is called again and
 * again while a change waits: nothing long begins then. `change(id)` ends this server for the other version.
 */
export function updatesHandler({ updates, rooms, holds = holdsOf(), busy = () => [], rest = () => {}, change, look = LOOK }) {
	const run = randomUUID();
	let taking = null;
	let timer = null;
	let why = null;
	updates.here = () => rooms.tellAll({ e: "newer" });

	const under = () => [...new Set([...holds.now(), ...busy()])];

	async function state(more = {}) {
		return { ok: true, run, id: updates.id, on: await updates.isOn(), waits: updates.offer(), back: updates.back(), taking: taking && { id: taking.id, waits: taking.waits }, comes: updates.comes ? { id: updates.comes.id, part: updates.comes.bytes / (updates.comes.of || 1) } : null, ...(why && { why }), ...more };
	}

	const take = (one) => {
		taking = one;
		updates.taking = one?.id ?? null;
	};

	/** Changes now, or as soon as nothing is under way. */
	function go() {
		clearTimeout(timer);
		if (!taking || taking.goes) return;
		rest();
		taking.waits = under();
		if (taking.waits.length) {
			timer = setTimeout(go, look);
			return;
		}
		try {
			updates.change(taking.id);
		} catch (error) {
			console.error(`The version could not be changed: ${error.message}`);
			why = saidOf(error);
			return take(null);
		}
		taking.goes = true;
		rooms.tellAll({ e: "update" });
		// The word is out before the connections end.
		timer = setTimeout(change, look, taking.id);
	}

	async function handle(request, response) {
		if (new URL(request.url, "http://server").pathname !== "/updates") return false;
		if (notLocal(request)) return refuse(response, 403, "call", "Only this computer may ask for this."), true;
		if (foreign(request)) return refuse(response, 403, "call", "Only this editor's own pages may ask for this."), true;
		if (request.method === "GET") return say(response, 200, await state()), true;
		if (request.method !== "POST") return refuse(response, 405, "call", "Send GET or POST.", { allow: "GET, POST" }), true;
		// A browser always says which page it is. An agent does not change the editor for the person.
		if (!request.headers.origin) return refuse(response, 403, "call", "Only the person can say this, in the editor's own page."), true;
		try {
			const said = await messageOf(request, response);
			if (holds.take(said)) {
				// Nothing else: it says so below how it is now.
			} else if (isId(said.take)) {
				if (said.take !== updates.offer()?.id && said.take !== updates.back()?.id) return refuse(response, 409, "gone", "This version is not here any more."), true;
				if (!taking?.goes) {
					why = null;
					take({ id: said.take, waits: [], goes: false });
				}
				go();
			} else if (said.cancel === true) {
				if (taking && !taking.goes) {
					take(null);
					clearTimeout(timer);
				}
			} else if (typeof said.on === "boolean") await updates.turn(said.on);
			else if (said.look === true) {
				const between = await updates.look({ asked: true });
				return say(response, 200, await state({ why: between ?? undefined })), true;
			} else return refuse(response, 400, "call", 'Send {"take":ID}, {"cancel":true}, {"on":false}, {"look":true} or {"hold":"export","page":NAME}.'), true;
			say(response, 200, await state());
		} catch (error) {
			if (error?.name === "Refusal") refuse(response, error.status ?? 422, error.kind, error.message);
			else refuse(response, 503, "trouble", `This did not work: ${error?.code ?? error?.message ?? error}`);
		}
		return true;
	}
	handle.close = () => clearTimeout(timer);
	return handle;
}
