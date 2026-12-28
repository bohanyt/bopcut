// The same server over real sockets.
import assert from "node:assert/strict";
import { request } from "node:http";
import { test } from "node:test";
import { makeProject, random, rename } from "../../web/host/tests/made-up.mjs";
import { decode } from "../../web/host/message.js";
import { serve } from "../http.js";
import { httpLink } from "../link.js";
import { allSettled, BUILD, fileText, makeHost, makeRooms, makeSeat, newProject, played, sleep, soon, takeNotes, tempRoot, textOf, tick } from "./setup.mjs";

const TIME = { timeout: 300000 };

/** A request with any headers, also those a page's own code may not set. Answers `{ status, head, body }`. */
function ask(url, { method = "GET", headers = {}, body } = {}) {
	return new Promise((resolve, reject) => {
		const sent = request(url, { method, headers, agent: false }, (response) => {
			const parts = [];
			response.on("data", (part) => parts.push(part));
			response.on("end", () => {
				const bytes = new Uint8Array(Buffer.concat(parts));
				resolve({ status: response.statusCode, ...decode(bytes) });
			});
		});
		sent.on("error", reject);
		sent.end(body);
	});
}

test("over HTTP: two tabs and an agent edit at once while connections are cut", TIME, async (t) => {
	const root = await tempRoot(t);
	const text = makeProject(6);
	await newProject(root, "p", text);
	const rooms = makeRooms(root, { saveAfter: 3 });
	const web = await serve(rooms);
	t.after(async () => {
		await web.close();
		await rooms.close();
	});
	const room = await rooms.open("p");
	const taken = takeNotes(room);
	const seat = (writer, mode) => makeSeat(rooms, "p", writer, { mode, link: httpLink(web.url, "p", { build: BUILD }) });
	const seats = [seat("tab-1", "forced"), seat("tab-2", "forced"), seat("agent", "strict")];
	await Promise.all(seats.map((one) => soon(one.join(), `${one.writer} to join`)));
	assert.equal(room.listeners.size, 4);

	const pick = random(11);
	let cuts = 0;
	for (let round = 0; round < 240; round += 1) {
		const one = pick.pick(seats);
		if (pick.below(10) < 8) one.run(`Rename ${round}`, [rename(`c${pick.below(4)}`, `${one.writer} ${round}`)]);
		else one.undo();
		if (pick.below(3) === 0) await tick();
		if (pick.below(12) === 0) await sleep(3);
		if (round % 60 === 30) {
			// Every connection ends, as when the network goes: listening, and steps on their way.
			web.cut();
			cuts += 1;
		}
	}
	await allSettled(room, seats, "the writers to settle over HTTP");
	const saved = await ask(`${web.url}/p/save`, { method: "POST" });
	assert.equal(saved.status, 200);
	assert.equal(saved.head.ok, true);

	const want = textOf(room.host);
	for (const one of seats) assert.equal(textOf(one.host), want, `${one.writer} has the server's text`);
	assert.equal(played(text, taken), want);
	assert.equal(await fileText(root, "p"), want);
	const joins = seats.reduce((sum, one) => sum + one.joins, 0);
	assert.ok(joins >= seats.length + cuts, "every writer found its way back after each cut");
	t.diagnostic(`${taken.length} steps taken, ${cuts} times every connection cut, ${joins} times a writer started to listen`);

	// When a tab goes, the server lets go of it.
	for (const one of seats) one.leave();
	await soon(
		(async () => {
			while (room.listeners.size > 1) await sleep(2);
		})(),
		"the server to notice that the tabs left",
	);
});

test("over HTTP: what is asked for, and who may ask", TIME, async (t) => {
	const root = await tempRoot(t);
	const text = makeProject(3);
	await newProject(root, "p", text);
	await newProject(root, "cut", text.slice(0, 200));
	const rooms = makeRooms(root);
	const web = await serve(rooms);
	t.after(async () => {
		await web.close();
		await rooms.close();
	});

	const loaded = await ask(`${web.url}/p`);
	assert.equal(loaded.status, 200);
	assert.equal(loaded.head.build, BUILD);
	assert.equal(loaded.head.last, 0);
	assert.equal(new TextDecoder().decode(loaded.body), text);

	// A step, as a tool without a seat sends it.
	const tool = makeHost();
	tool.open(text, { as: "writer", writer: "tool" });
	const step = tool.run("Rename", [rename("c0", "by a tool")], "strict").send[0];
	const taken = await ask(`${web.url}/p/steps?build=${BUILD}`, { method: "POST", body: step });
	assert.equal(taken.status, 200);
	assert.equal(taken.head.answer, "accepted");
	assert.equal(taken.head.number, 1);
	const twice = await ask(`${web.url}/p/steps`, { method: "POST", body: step });
	assert.equal(twice.head.answer, "known");
	const nonsense = await ask(`${web.url}/p/steps`, { method: "POST", body: "{" });
	assert.equal(nonsense.status, 200);
	assert.equal(nonsense.head.answer, "bad");

	// Reasons, not failures.
	const other = await ask(`${web.url}/p?build=another`);
	assert.equal(other.status, 409);
	assert.equal(other.head.kind, "build");
	const nobody = await ask(`${web.url}/nobody`);
	assert.equal(nobody.status, 404);
	assert.equal(nobody.head.kind, "gone");
	const damaged = await ask(`${web.url}/cut`);
	assert.equal(damaged.status, 422);
	assert.equal(damaged.head.kind, "damage");
	assert.ok(damaged.head.why.length > 8);
	assert.equal((await ask(`${web.url}/p/else`)).status, 404);
	assert.equal((await ask(`${web.url}/..%2Fp`)).status, 400);
	assert.equal((await ask(`${web.url.replace("/steps", "/other")}`)).status, 404);

	// A page of another site makes the browser ask: refused, and nothing is done.
	const before = (await rooms.open("p")).delivered;
	const tool2 = tool.run("Rename", [rename("c1", "by another site")], "strict").send[0];
	for (const headers of [{ origin: "https://example.com" }, { "sec-fetch-site": "cross-site" }]) {
		const refused = await ask(`${web.url}/p/steps`, { method: "POST", headers, body: tool2 });
		assert.equal(refused.status, 403);
		assert.equal((await ask(`${web.url}/p`, { headers })).status, 403);
	}
	assert.equal((await rooms.open("p")).delivered, before);
	// The server's own page says where it is from, and is let in.
	const own = await ask(`${web.url}/p`, { headers: { origin: `http://127.0.0.1:${web.port}`, "sec-fetch-site": "same-origin" } });
	assert.equal(own.status, 200);
});
