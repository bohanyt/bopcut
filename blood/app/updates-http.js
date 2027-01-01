// The button that changes to a newer version, over HTTP, for the pages of this same editor. A page asks only where the
// editor looks for newer versions at all: its header `server-timing` has "updates" then (pages.js).
//
//   GET  /updates            { ok: true, run, id, on, waits, back, taking }
//                              run       another one after each start of the editor
//                              id        the version that runs
//                              on        whether it looks for newer ones by itself
//                              waits     { id, news: { en, id } }: the newer version that is here, or null
//                              back      { id, newer }: the version before, or null. `newer`: it is the one that was left
//                              taking    { id, waits: ["export", …] }: it changes as soon as nothing of that is under way
//   POST /updates            {"take":ID}     changes to the version that waits, or that was before
//                            {"cancel":true} not after all, while it still waits
//                            {"on":false}    looks for no newer ones any more, {"on":true} again
//                            {"look":true}   looks now. `why` in the answer says what came in between
//                            {"hold":"export","page":NAME,"on":true}   a page does something that must not be cut off.
//                                            It says so again every half minute, and "on":false when it is done
//
// Each answers what GET does. When it changes, who listens to a project hears { "e": "update" }, and { "e": "newer" }
// when a version came. The change itself is the caller's (`change`): the server ends, and the starter starts the other.

import { randomUUID } from "node:crypto";
import { notLocal } from "../server/agent-http.js";
import { foreign } from "../server/http.js";
import { messageOf, refuse, say } from "../server/media-http.js";
import { isId } from "./choose.js";

/** A page that says nothing for so long is gone, in milliseconds. A browser lets a hidden one speak once a minute. */
const LEASE = 180000;
/** How often is looked whether something is still under way. */
const LOOK = 500;
/** What a page may be doing. */
const HOLDS = ["export", "recording", "cutout", "speech"];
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
				const what = NO_WORK.includes(top) ? null : request.method !== "GET" && request.method !== "HEAD" ? (WORK[top] ?? "work") : rest.at(-1) === "file" ? "file" : null;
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

/**
 * `updates` as in updates.js. `busy()` is what the server does now that must not be cut off, `rest()` is called again and
 * again while a change waits: nothing long begins then. `change(id)` ends this server for the other version.
 */
export function updatesHandler({ updates, rooms, busy = () => [], rest = () => {}, change, look = LOOK }) {
	const run = randomUUID();
	const holds = new Map();
	let taking = null;
	let timer = null;
	updates.here = () => rooms.tellAll({ e: "newer" });

	function held() {
		for (const [key, { until }] of holds) if (until < Date.now()) holds.delete(key);
		return [...holds.values()].map(({ what }) => what);
	}
	const under = () => [...new Set([...held(), ...busy()])];

	async function state(more = {}) {
		return { ok: true, run, id: updates.id, on: await updates.isOn(), waits: updates.offer(), back: updates.back(), taking: taking && { id: taking.id, waits: taking.waits }, ...more };
	}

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
			if (HOLDS.includes(said.hold) && typeof said.page === "string" && said.page.length <= 80) {
				const key = `${said.page} ${said.hold}`;
				if (said.on === false) holds.delete(key);
				else if (holds.size < 200 || holds.has(key)) holds.set(key, { what: said.hold, until: Date.now() + LEASE });
			} else if (isId(said.take)) {
				if (said.take !== updates.offer()?.id && said.take !== updates.back()?.id) return refuse(response, 409, "gone", "This version is not here any more."), true;
				if (!taking?.goes) taking = { id: said.take, waits: [], goes: false };
				go();
			} else if (said.cancel === true) {
				if (taking && !taking.goes) {
					taking = null;
					clearTimeout(timer);
				}
			} else if (typeof said.on === "boolean") await updates.turn(said.on);
			else if (said.look === true) {
				const why = await updates.look({ asked: true });
				return say(response, 200, await state(why ? { why } : {})), true;
			} else return refuse(response, 400, "call", 'Send {"take":ID}, {"cancel":true}, {"on":false}, {"look":true} or {"hold":"export","page":NAME}.'), true;
			say(response, 200, await state());
		} catch (error) {
			if (error?.name === "Refusal") refuse(response, error.status ?? 422, error.kind, error.message);
			else refuse(response, 503, "trouble", `This did not work: ${error?.code ?? error?.message ?? error}`);
		}
		return true;
	}
	handle.close = () => clearTimeout(timer);
	/** What pages said that they do. */
	handle.held = held;
	return handle;
}
