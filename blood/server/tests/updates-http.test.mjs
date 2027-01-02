// The button that changes to a newer version, without an editor behind it (app/updates-http.js): what it waits for, who may
// press it, and what the pages hear.
import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { busyBy, goingHandler, holdsOf, updatesHandler } from "../../app/updates-http.js";
import { sleep, until } from "./setup.mjs";
import { A, B, C } from "./shelf-kit.mjs";

const TIME = { timeout: 30000 };

async function button(t, { waits = B, before = null } = {}) {
	const it = { told: [], changed: [], busy: [], on: true, why: null, rests: 0, now: A };
	const requests = busyBy();
	let end = null;
	const updates = {
		id: A,
		isOn: async () => it.on,
		turn: async (on) => void (it.on = on),
		offer: () => waits && { id: waits, news: { en: ["Better"], id: ["Lebih baik"] } },
		back: () => before && { id: before, newer: false },
		change: (id) => {
			if (it.trouble) throw it.trouble;
			it.written = id;
		},
		look: async ({ asked }) => (assert.equal(asked, true), it.why),
	};
	const handle = updatesHandler({ updates, rooms: { tellAll: ({ e }) => it.told.push(e) }, busy: () => [...it.busy, ...requests.now()], rest: () => it.rests++, change: (id) => it.changed.push(id), look: 20 });
	const slow = requests.through([
		async (_request, response) => {
			await new Promise((done) => (end = done));
			response.end();
			return true;
		},
	])[0];
	const server = http.createServer(async (request, response) => (await handle(request, response)) || (await slow(request, response)));
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	t.after(() => (handle.close(), server.closeAllConnections(), server.close()));
	const at = `http://127.0.0.1:${server.address().port}`;
	const ask = async (said, headers = { origin: at }) => {
		const response = await fetch(`${at}/updates`, said ? { method: "POST", body: JSON.stringify(said), headers } : { headers: {} });
		return { status: response.status, ...(await response.json()) };
	};
	return { it, ask, at, updates, endSlow: () => end() };
}

test("it says what there is, and changes when nothing is under way", TIME, async (t) => {
	const { it, ask } = await button(t);
	const first = await ask();
	assert.deepEqual([first.id, first.on, first.waits, first.back, first.taking], [A, true, { id: B, news: { en: ["Better"], id: ["Lebih baik"] } }, null, null]);
	assert.match(first.run, /^[0-9a-f-]{36}$/);
	assert.equal((await ask()).run, first.run);
	const taken = await ask({ take: B });
	assert.deepEqual(taken.taking, { id: B, waits: [] });
	await until(() => it.changed.length, "the change");
	assert.deepEqual([it.told, it.changed], [["update"], [B]]);
	// A second press, or another mind, is too late.
	await ask({ take: B });
	await ask({ cancel: true });
	await sleep(60);
	assert.deepEqual([it.told, it.changed], [["update"], [B]]);
});

test("it waits for what is under way, says for what, and goes on by itself", TIME, async (t) => {
	const { it, ask, at, endSlow } = await button(t);
	await ask({ hold: "export", page: "tab-1", on: true });
	await ask({ hold: "export", page: "tab-2", on: true });
	it.busy = ["small"];
	const call = fetch(`${at}/agent/mcp`, { method: "POST", body: "{}" });
	await until(async () => (await ask({ take: B })).taking.waits.includes("agent"), "the call of an agent");
	assert.deepEqual((await ask()).taking, { id: B, waits: ["export", "small", "agent"] });
	it.busy = [];
	endSlow();
	await call;
	// A page says where the person is after each press: no AI works then.
	const where = fetch(`${at}/agent/at`, { method: "POST", body: "{}" });
	await sleep(60);
	assert.deepEqual((await ask()).taking.waits, ["export"]);
	endSlow();
	await where;
	await ask({ hold: "export", page: "tab-1", on: false });
	await until(async () => (await ask()).taking.waits.join() === "export", "the export of the other page");
	assert.ok(it.rests > 1, "nothing long begins while it waits");
	assert.deepEqual([it.told, it.changed], [[], []]);
	await ask({ hold: "export", page: "tab-2", on: false });
	await until(() => it.changed.length, "the change");
	assert.deepEqual([it.told, it.changed], [["update"], [B]]);
});

test("when the change can't be written down nobody is told of one, and it says why", TIME, async (t) => {
	const { it, ask, updates } = await button(t);
	it.trouble = Object.assign(Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
	await ask({ hold: "export", page: "tab", on: true });
	assert.deepEqual((await ask({ take: B })).taking, { id: B, waits: ["export"] });
	assert.equal(updates.taking, B, "it stays while it is waited for");
	await ask({ hold: "export", page: "tab", on: false });
	await until(async () => (await ask()).why, "the reason");
	const after = await ask();
	assert.deepEqual([after.why, after.taking, after.waits.id, updates.taking], ["The disk is full.", null, B, null]);
	assert.equal((await ask({ take: B })).why, "The disk is full.", "at once, too");
	await sleep(60);
	assert.deepEqual([it.told, it.changed, it.written], [[], [], undefined]);
	it.trouble = null;
	assert.equal((await ask({ take: B })).why, undefined);
	await until(() => it.changed.length, "the change");
	assert.deepEqual([it.told, it.changed, it.written], [["update"], [B], B]);
});

test("while it waits it can be called off", TIME, async (t) => {
	const { it, ask } = await button(t);
	await ask({ hold: "recording", page: "tab", on: true });
	assert.deepEqual((await ask({ take: B })).taking.waits, ["recording"]);
	assert.equal((await ask({ cancel: true })).taking, null);
	await ask({ hold: "recording", page: "tab", on: false });
	await sleep(100);
	assert.deepEqual([it.told, it.changed], [[], []]);
});

test("it waits for text that somebody typed and did not save, in whichever tab", TIME, async (t) => {
	const { it, ask } = await button(t);
	await ask({ hold: "typed", page: "tab", on: true });
	assert.deepEqual((await ask({ take: B })).taking.waits, ["typed"]);
	await sleep(60);
	assert.deepEqual(it.changed, []);
	await ask({ hold: "typed", page: "tab", on: false });
	await until(() => it.changed.length, "the change");
});

test("a page that is gone holds nothing for long, and one that slept with the computer goes on", TIME, async (t) => {
	t.mock.timers.enable({ apis: ["Date", "setInterval"], now: Date.now() });
	const { it, ask } = await button(t);
	await ask({ hold: "export", page: "gone", on: true });
	await ask({ hold: "export", page: "tab", on: true });
	// A night: the clock goes on, and nothing else did. Who asks first is not the tab.
	t.mock.timers.setTime(Date.now() + 8 * 3600 * 1000);
	assert.deepEqual((await ask({ take: B })).taking.waits, ["export"], "right after the sleep");
	t.mock.timers.tick(30000);
	await ask({ hold: "export", page: "tab", on: true });
	t.mock.timers.tick(170000);
	assert.deepEqual((await ask()).taking.waits, ["export"], "the tab said it again");
	await sleep(60);
	assert.deepEqual(it.changed, []);
	t.mock.timers.tick(15000);
	await until(() => it.changed.length, "the change");
});

test("only a page of this editor presses it, and only for a version that is there", TIME, async (t) => {
	const { it, ask, at } = await button(t, { before: C });
	assert.equal((await ask({ take: B }, {})).status, 403, "an agent");
	assert.equal((await ask({ take: B }, { origin: "http://elsewhere.test" })).status, 403);
	assert.equal((await ask({ take: "12-000000000000" })).status, 409);
	for (const said of [{ take: "../x" }, {}, { hold: "sleep", page: "a" }, { on: "yes" }]) assert.equal((await ask(said)).status, 400, JSON.stringify(said));
	assert.equal((await fetch(`${at}/updates`, { method: "DELETE" })).status, 405);
	assert.deepEqual(it.changed, []);
	await ask({ take: C });
	await until(() => it.changed.length, "the way back");
	assert.deepEqual(it.changed, [C]);
});

test("the switch, a look now, and a version that came", TIME, async (t) => {
	const { it, ask, updates } = await button(t, { waits: null });
	assert.equal((await ask({ on: false })).on, false);
	assert.equal((await ask({ on: true })).on, true);
	assert.equal((await ask({ look: true })).why, undefined);
	it.why = "the signature is not ours";
	assert.equal((await ask({ look: true })).why, "the signature is not ours");
	updates.here();
	assert.deepEqual(it.told, ["newer"]);
});

test("also where nobody looks for newer versions the window hears what goes on, but not of its own page's export", TIME, async (t) => {
	let goes = [];
	const handle = goingHandler({ holds: holdsOf(), goesOn: () => goes });
	const server = http.createServer(async (request, response) => (await handle(request, response)) || response.writeHead(404).end());
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	t.after(() => (server.closeAllConnections(), server.close()));
	const at = `http://127.0.0.1:${server.address().port}`;
	const going = async (page) => (await (await fetch(`${at}/going?page=${page}`)).json()).going;
	const tell = async (said, headers = { origin: at }) => (await fetch(`${at}/going`, { method: "POST", body: JSON.stringify(said), headers })).status;
	assert.deepEqual(await going("mine"), []);
	assert.equal(await tell({ hold: "export", page: "other", on: true }), 200);
	assert.equal(await tell({ hold: "recording", page: "other", on: true }), 200);
	assert.deepEqual([await going("mine"), await going("other")], [["export"], []]);
	// Nothing in the page itself says these to the window.
	for (const hold of ["cutout", "speech"]) assert.equal(await tell({ hold, page: "other", on: true }), 200);
	assert.deepEqual(await going("other"), ["cutout", "speech"]);
	for (const hold of ["cutout", "speech"]) assert.equal(await tell({ hold, page: "other", on: false }), 200);
	// Its page says this one itself, and that it ends with the editor is no reason to keep another window open.
	assert.equal(await tell({ hold: "typed", page: "other", on: true }), 200);
	assert.deepEqual(await going("mine"), ["export"]);
	goes = ["work", "export"];
	assert.deepEqual(await going("mine"), ["work", "export"]);
	assert.equal(await tell({ hold: "export", page: "other", on: false }), 200);
	goes = [];
	assert.deepEqual(await going("mine"), []);
	assert.deepEqual([await tell({ hold: "sleep", page: "other" }), await tell({ hold: "export", page: "x" }, { origin: "https://example.com" })], [400, 403]);
	assert.deepEqual(await going("mine"), []);
});
