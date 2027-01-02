// The same server over real sockets.
import assert from "node:assert/strict";
import { request } from "node:http";
import { test } from "node:test";
import { makeProject, random, rename } from "../../web/host/tests/made-up.mjs";
import { decode } from "../../web/host/message.js";
import { serve } from "../http.js";
import { httpLink } from "../link.js";
import { allSettled, BUILD, fileText, makeHost, makeRooms, makeSeat, newProject, played, sleep, soon, takeNotes, tempRoot, textOf, tick, until } from "./setup.mjs";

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

	// A page of another site makes the browser ask, also by a name of its own that points to this computer: refused, and nothing is done.
	const before = (await rooms.open("p")).delivered;
	const tool2 = tool.run("Rename", [rename("c1", "by another site")], "strict").send[0];
	for (const headers of [{ origin: "https://example.com" }, { "sec-fetch-site": "cross-site" }, { host: `example.com:${web.port}`, origin: `http://example.com:${web.port}` }]) {
		const refused = await ask(`${web.url}/p/steps`, { method: "POST", headers, body: tool2 });
		assert.equal(refused.status, 403);
		assert.equal((await ask(`${web.url}/p`, { headers })).status, 403);
	}
	assert.equal((await rooms.open("p")).delivered, before);
	// The server's own page says where it is from, and is let in.
	const own = await ask(`${web.url}/p`, { headers: { origin: `http://127.0.0.1:${web.port}`, "sec-fetch-site": "same-origin" } });
	assert.equal(own.status, 200);
	assert.equal(loaded.head.builds, undefined, "a server with one build names no others");
});

test("over HTTP: a page whose module has the editor's module in it is let in when the server was told of that build", TIME, async (t) => {
	const root = await tempRoot(t);
	const text = makeProject(3);
	await newProject(root, "p", text);
	const rooms = makeRooms(root, { builds: ["the-interface-module"] });
	const web = await serve(rooms);
	t.after(async () => {
		await web.close();
		await rooms.close();
	});
	assert.equal(rooms.knows(BUILD), true);
	assert.equal(rooms.knows("the-interface-module"), true);
	const loaded = await ask(`${web.url}/p?build=the-interface-module`);
	assert.equal(loaded.status, 200);
	assert.deepEqual(loaded.head.builds, [BUILD, "the-interface-module"]);
	assert.equal((await ask(`${web.url}/p?build=${BUILD}`)).status, 200);
	const other = await ask(`${web.url}/p?build=an-older-interface-module`);
	assert.equal(other.status, 409);
	assert.equal(other.head.kind, "build");
	// A seat of such a page joins and sends its steps; one with a build the server does not know stops with the reason.
	const page = makeSeat(rooms, "p", "tab-1", { link: httpLink(web.url, "p", { build: "the-interface-module" }) });
	await soon(page.join(), "the page to join");
	page.run("Rename", [rename("c0", "from the page")]);
	await soon(page.settled(), "the page's step");
	assert.equal((await rooms.open("p")).delivered, 1);
	const stale = makeSeat(rooms, "p", "tab-2", { link: httpLink(web.url, "p", { build: "an-older-interface-module" }) });
	await assert.rejects(soon(stale.join(), "the stale page to be told"), { kind: "build" });
	assert.equal(stale.stopped.kind, "build");
	page.leave();
});

test("over HTTP: a step that is too large is refused with the reason, and the server goes on", TIME, async (t) => {
	const root = await tempRoot(t);
	const text = makeProject(3);
	await newProject(root, "p", text);
	const rooms = makeRooms(root);
	const web = await serve(rooms, { largestStep: 256 * 1024 });
	t.after(async () => {
		await web.close();
		await rooms.close();
	});
	const room = await rooms.open("p");

	// Its length is said in front: it is refused before any of it is read.
	const told = await ask(`${web.url}/p/steps`, { method: "POST", body: Buffer.alloc(1024 * 1024, 0x20) });
	assert.equal(told.status, 413);
	assert.equal(told.head.kind, "call");
	assert.equal(told.head.why, "This is too large to be a step.");

	// Its length is not said: it is refused when it has grown too large, while it still comes.
	const piece = Buffer.alloc(64 * 1024, 0x20);
	const most = 400;
	const grown = await new Promise((resolve, reject) => {
		let written = 0;
		let answered = false;
		const sent = request(`${web.url}/p/steps`, { method: "POST", agent: false }, (response) => {
			const parts = [];
			response.on("data", (part) => parts.push(part));
			response.on("end", () => {
				answered = true;
				resolve({ status: response.statusCode, written, ...decode(new Uint8Array(Buffer.concat(parts))) });
			});
		});
		sent.on("error", reject);
		const more = () => {
			if (answered || written >= most) return sent.end();
			written += 1;
			sent.write(piece, () => setTimeout(more, 2));
		};
		more();
	});
	assert.equal(grown.status, 413);
	assert.equal(grown.head.why, "This is too large to be a step.");
	assert.ok(grown.written < most, `the reason came after ${grown.written} pieces, while the step was still on its way`);
	t.diagnostic(`refused after ${grown.written} pieces of 64 KB, with 256 KB allowed`);

	// Nothing of it reached the project, and the next step is taken as ever.
	assert.equal(room.delivered, 0);
	const tool = makeHost();
	tool.open(text, { as: "writer", writer: "tool" });
	const step = tool.run("Rename", [rename("c0", "after the large one")], "strict").send[0];
	const taken = await ask(`${web.url}/p/steps`, { method: "POST", body: step });
	assert.equal(taken.status, 200);
	assert.equal(taken.head.answer, "accepted");
});

test("over HTTP: a listener that does not read is let go, and comes back by itself", TIME, async (t) => {
	const root = await tempRoot(t);
	const text = makeProject(3);
	await newProject(root, "p", text);
	const rooms = makeRooms(root);
	const web = await serve(rooms, { slowLimit: 256 * 1024, slowAfter: 40 });
	t.after(async () => {
		await web.close();
		await rooms.close();
	});
	const room = await rooms.open("p");
	const fast = makeSeat(rooms, "p", "tab-1", { link: httpLink(web.url, "p", { build: BUILD }) });
	await soon(fast.join(), "the first tab to join");

	// The second tab's window hangs: it listens, and reads nothing of what comes.
	let hangs = true;
	let wake;
	const asleep = new Promise((resolve) => {
		wake = resolve;
	});
	const hanging = async (url, init) => {
		const response = await fetch(url, init);
		if (!hangs || init?.method === "POST" || !String(url).includes("/steps?")) return response;
		hangs = false;
		const reader = response.body.getReader();
		return {
			ok: response.ok,
			status: response.status,
			arrayBuffer: () => response.arrayBuffer(),
			body: {
				getReader: () => ({
					async read() {
						await asleep;
						return reader.read();
					},
				}),
			},
		};
	};
	const slow = makeSeat(rooms, "p", "tab-2", { link: httpLink(web.url, "p", { build: BUILD, fetch: hanging }) });
	const back = slow.join();
	await until(() => room.listeners.size === 2, "the second tab to listen");

	// The first tab works on. Each step is about 200 KB: what waits for the second tab grows.
	const long = "x".repeat(96 * 1024);
	let made = 0;
	while (room.listeners.size > 1 && made < 800) {
		made += 1;
		fast.run(`Rename ${made}`, [rename("c0", `${made} ${long}`)]);
		await allSettled(room, [fast], "the first tab's step");
		if (made % 8 === 0) await sleep(10);
	}
	assert.equal(room.listeners.size, 1, `after ${made} steps the server let go of the tab that reads nothing`);
	assert.equal(slow.online, false);

	// The window wakes up, finds its connection gone, and listens again from the step it has.
	wake();
	await soon(back, "the second tab to come back");
	await allSettled(room, [fast, slow], "the second tab to have every step");
	assert.equal(textOf(slow.host), textOf(room.host));
	assert.equal(room.listeners.size, 2);
	t.diagnostic(`let go after ${made} steps of about 200 KB; the tab then listened ${slow.joins} time(s) and loaded the text ${slow.loads} time(s)`);
	fast.leave();
	slow.leave();
});

test("over HTTP: pages listen through a socket, which other sites and other addresses do not get, and without sockets it goes on", TIME, async (t) => {
	const root = await tempRoot(t);
	await newProject(root, "p", makeProject(4));
	const rooms = makeRooms(root);
	const web = await serve(rooms);
	t.after(async () => {
		await web.close();
		await rooms.close();
	});
	/** Asks for a socket. Answers the status the server gave, 101 when it took it. */
	const upgrade = (path, headers = {}) =>
		new Promise((resolve, reject) => {
			const sent = request(`${web.at}${path}`, { headers: { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==", ...headers }, agent: false });
			sent.on("upgrade", (response, socket) => {
				socket.destroy();
				resolve([response.statusCode, response.headers["sec-websocket-accept"]]);
			});
			sent.on("response", (response) => resolve([response.statusCode, undefined]));
			sent.on("error", reject);
			sent.end();
		});
	// The key and the answer to it that RFC 6455 has as its example.
	assert.deepEqual(await upgrade("/steps/p/steps"), [101, "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="]);
	assert.deepEqual(await upgrade("/steps/p/steps", { origin: "https://elsewhere.example" }), [403, undefined]);
	assert.deepEqual(await upgrade("/steps/p/steps", { host: `elsewhere.example:${web.port}`, origin: `http://elsewhere.example:${web.port}` }), [403, undefined]);
	assert.deepEqual(await upgrade("/steps/p"), [404, undefined]);
	assert.deepEqual(await upgrade("/projects"), [404, undefined]);
	assert.deepEqual(await upgrade("/steps/p/steps", { "sec-websocket-version": "8" }), [400, undefined]);
	// Who only offers HTTP/2 is answered as ever.
	assert.deepEqual(await upgrade("/steps/p", { upgrade: "h2c" }), [200, undefined]);

	// Steps cross in every size a message has its own head for.
	const [one, two] = ["tab-1", "tab-2"].map((writer) => makeSeat(rooms, "p", writer, { mode: "forced", link: httpLink(web.url, "p", { build: BUILD }) }));
	await Promise.all([one, two].map((seat) => soon(seat.join(), `${seat.writer} to join`)));
	const room = await rooms.open("p");
	for (const length of [5, 300, 70_000]) {
		one.run("Rename", [rename("c1", "x".repeat(length))]);
		await allSettled(room, [one, two], `a name of ${length} letters`);
		assert.equal(textOf(two.host), textOf(room.host));
	}
	// Where no socket is taken, the plain answer stays open as before.
	class None {
		constructor() {
			queueMicrotask(() => this.onclose());
		}
		close() {}
	}
	const three = makeSeat(rooms, "p", "tab-3", { mode: "forced", link: httpLink(web.url, "p", { build: BUILD, Socket: None }) });
	await soon(three.join(), "the one without sockets to join");
	one.run("Rename", [rename("c1", "last")]);
	await allSettled(room, [one, two, three], "all three");
	assert.equal(textOf(three.host), textOf(room.host));
	for (const seat of [one, two, three]) seat.leave();
	await until(() => room.listeners.size === 0, "the server to let go of them");
	// One that refuses is asked twice, one that only takes too long every time.
	const asked = async (Socket) => {
		const link = httpLink(web.url, "p", { build: BUILD, Socket, handshake: 20 });
		for (let i = 0; i < 4; i++)
			await new Promise((done) => {
				const heard = link.listen({ writer: "tab-4", after: 0, line: "" }, (head) => (head.e === "closed" ? done() : setTimeout(heard_close)));
				const heard_close = () => heard.close();
			});
		return Socket.made;
	};
	class Slow {
		static made = 0;
		constructor() {
			Slow.made += 1;
		}
		close() {}
	}
	class Refuses extends None {
		static made = 0;
		constructor() {
			super();
			Refuses.made += 1;
		}
	}
	assert.equal(await asked(Refuses), 2);
	assert.equal(await asked(Slow), 4);
});
