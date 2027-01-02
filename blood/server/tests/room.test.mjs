// node --test "blood/server/tests/*.test.mjs"     (CORE_WASM=path/to/core-check.wasm for the real module)
import assert from "node:assert/strict";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { clip, makeProject, random, rename } from "../../web/host/tests/made-up.mjs";
import { disk as realDisk, hasNoLinks } from "../disk.js";
import { take } from "../../web/host/keep.js";
import { directLink } from "../link.js";
import { Seat } from "../seat.js";
import { adoptProject, makeProject as storeProject, originalChanged, Store } from "../store.js";
import { Versions } from "../versions.js";
import { Died, faultyDisk } from "./faulty-disk.mjs";
import {
	allSettled,
	away,
	fileText,
	flaky,
	makeHost,
	makeRooms,
	makeSeat,
	newProject,
	played,
	proposed,
	REAL,
	sleep,
	soon,
	takeNotes,
	tempRoot,
	textOf,
	tick,
	trapNext,
	until,
} from "./setup.mjs";

const TIME = { timeout: 300000 };
const joinAll = (seats) => Promise.all(seats.map((seat) => soon(seat.join(), `${seat.writer} to join`)));
const leaveAll = (seats) => seats.forEach((seat) => seat.leave());
const name = (text, id) => JSON.parse(text).scenes[0].tracks.main.elements.find((c) => c.id === id).name;

test("an agent and two tabs edit one project at once: the file on disk is the log played from the start", TIME, async (t) => {
	const root = await tempRoot(t);
	const text = makeProject(6);
	await newProject(root, "p", text);
	// The text is stored a few milliseconds after a step, so saves fall into the middle of the work.
	const rooms = makeRooms(root, { saveAfter: 3 });
	t.after(() => rooms.close());
	const room = await rooms.open("p");
	const taken = takeNotes(room);
	const tabs = [makeSeat(rooms, "p", "tab-1"), makeSeat(rooms, "p", "tab-2")];
	const agent = makeSeat(rooms, "p", "agent", { mode: "strict" });
	const seats = [...tabs, agent];
	await joinAll(seats);

	const pick = random(7);
	let made = 0;
	for (let round = 0; round < 400; round += 1) {
		const seat = pick.pick(seats);
		const what = pick.below(10);
		const did =
			what < 7
				? seat.run(`Rename ${round}`, [rename(`c${pick.below(3)}`, `${seat.writer} ${round}`)])
				: what < 9
					? seat.undo()
					: seat.redo();
		made += did.send?.length ?? 0;
		// Mostly nobody waits for anybody: steps cross on their way.
		if (pick.below(4) === 0) await tick();
		if (pick.below(40) === 0) await sleep(5);
	}
	await allSettled(room, seats);
	assert.equal((await room.flush()).ok, true);

	const want = textOf(room.host);
	for (const seat of seats) assert.equal(textOf(seat.host), want, `${seat.writer} has the server's text`);
	assert.deepEqual(taken.map((step) => step.number), taken.map((_, i) => i + 1), "the steps are numbered without a gap");
	assert.equal(room.delivered, taken.length);
	assert.equal(played(text, taken), want, "the log played from the start is the server's text");
	assert.equal(await fileText(root, "p"), want, "the file on disk is that text");

	const refused = agent.tells.filter((told) => told.kind === "refused");
	assert.ok(refused.length > 0, "the agent met a change of a person at least once");
	assert.match(refused[0].why, /changed in the meantime/);
	assert.ok(room.saves > 1, "the text was stored while the work went on");
	t.diagnostic(
		`${made} steps made, ${taken.length} taken, the agent refused ${refused.length} times, the text stored ${room.saves} times`,
	);

	// A server that starts again has the same project.
	leaveAll(seats);
	await rooms.close();
	const again = makeRooms(root);
	const room2 = await again.open("p");
	assert.equal(textOf(room2.host), want);
	assert.equal(room2.delivered, taken.length);
	await again.close();
});

test("a lost connection: steps wait in their tab, arrive once, and a refusal that was not heard is told", TIME, async (t) => {
	const root = await tempRoot(t);
	const text = makeProject(3);
	await newProject(root, "p", text);
	const rooms = makeRooms(root);
	t.after(() => rooms.close());
	const room = await rooms.open("p");
	const taken = takeNotes(room);
	const lineA = flaky(directLink(rooms, "p"));
	const a = makeSeat(rooms, "p", "tab-1", { link: lineA });
	const b = makeSeat(rooms, "p", "tab-2");
	await joinAll([a, b]);

	// The first tab loses its connection and goes on working.
	lineA.cut();
	a.run("One", [rename("c0", "one")]);
	a.run("Two", [rename("c1", "two")]);
	a.run("Three", [rename("c0", "three")]);
	b.run("Four", [rename("c2", "four")]);
	b.run("Five", [rename("c1", "five")]);
	await until(() => room.delivered === 2 && b.host.seen === 2, "the second tab's steps");
	await until(() => a.tells.some((told) => told.kind === "offline"), "the first tab to notice");
	assert.equal(a.host.pending.size, 3);
	assert.equal(a.host.seen, 0);
	assert.equal(a.online, false);

	lineA.mend();
	await allSettled(room, [a, b], "the first tab to come back");
	assert.equal(room.delivered, 5);
	assert.equal(textOf(a.host), textOf(room.host));
	assert.equal(textOf(b.host), textOf(room.host));
	assert.equal(a.loads, 1, "it heard what it missed step by step, without loading the project again");

	// The step arrives and its answer is lost: it is sent again and taken once.
	lineA.state.loseAnswers = true;
	a.run("Six", [rename("c2", "six")]);
	await until(() => room.delivered === 6, "the step");
	lineA.state.loseAnswers = false;
	await allSettled(room, [a, b]);
	assert.equal(room.delivered, 6);

	// An agent's step is refused while the agent can't hear it.
	const lineC = flaky(directLink(rooms, "p"));
	const agent = makeSeat(rooms, "p", "agent", { mode: "strict", link: lineC });
	await joinAll([agent]);
	b.run("Seven", [rename("c0", "a person's name")]);
	agent.run("Agent", [rename("c0", "an agent's name")]);
	lineC.cut();
	await until(() => room.heard.get("agent") === 1, "the server to answer the agent");
	await allSettled(room, [a, b]);
	assert.equal(agent.tells.filter((told) => told.kind === "refused").length, 0);
	lineC.mend();
	await allSettled(room, [a, b, agent], "the agent to come back");
	const refused = agent.tells.filter((told) => told.kind === "refused");
	assert.equal(refused.length, 1);
	assert.match(refused[0].why, /changed in the meantime/, "with the server's own reason");
	assert.equal(textOf(agent.host), textOf(room.host));
	assert.equal(played(text, taken), textOf(room.host));
	leaveAll([a, b, agent]);
});

test("a page that loads again goes on with its history and the steps it had not sent, and a seat says when it hears the server again", TIME, async (t) => {
	const root = await tempRoot(t);
	const text = makeProject(4);
	await newProject(root, "p", text);
	const rooms = makeRooms(root);
	t.after(() => rooms.close());
	const room = await rooms.open("p");
	const taken = takeNotes(room);
	const lineA = flaky(directLink(rooms, "p"));
	const a = makeSeat(rooms, "p", "tab-1", { link: lineA });
	const b = makeSeat(rooms, "p", "tab-2");
	await joinAll([a, b]);
	a.run("Sent", [rename("c0", "sent")]);
	await allSettled(room, [a, b]);
	assert.deepEqual(a.tells.map((told) => told.kind), [], "a seat that never lost the server says nothing");
	// An agent needs what only a page can make: each one hears it, with what is missing.
	const got = { needs: ["mask"], clip: "c0" };
	room.tell({ e: "asks", got });
	await until(() => a.tells.length && b.tells.length, "the tabs to hear of it");
	for (const seat of [a, b]) assert.deepEqual(seat.tells.splice(0), [{ kind: "asks", got }]);

	// The connection is lost and found: each is told once.
	lineA.cut();
	await until(() => a.tells.some((told) => told.kind === "offline"), "the tab to notice");
	lineA.mend();
	await allSettled(room, [a, b], "the tab to come back");
	// What is no step may have changed meanwhile: the page asks for it again.
	assert.deepEqual(a.tells.map((told) => told.kind), ["offline", "online", "files", "versions", "script"]);
	assert.match(a.tells[1].why, /heard again/);

	// Lost again. The person goes on, and then the page loads again: what it has goes into the storage.
	lineA.cut();
	a.run("One", [rename("c1", "one")]);
	a.run("Two", [rename("c2", "two")]);
	await until(() => a.tells.filter((told) => told.kind === "offline").length === 2, "the tab to notice again");
	const stored = new Map();
	const storage = {
		getItem: (key) => stored.get(key) ?? null,
		setItem: (key, value) => void stored.set(key, value),
		removeItem: (key) => void stored.delete(key),
	};
	assert.equal(a.keep(storage, "p"), true);
	a.leave();
	a.host.dispose();
	b.run("Meanwhile", [rename("c3", "meanwhile")]);
	await allSettled(room, [b]);

	// A page that goes before it could load the project keeps what it was given.
	const hasty = makeSeat(rooms, "p", "tab-1", { kept: take(storage, "p") });
	assert.equal(stored.size, 0);
	assert.equal(hasty.keep(storage, "p"), true);

	// The new page: the same writer, the server's text, and its own steps on top, sent by themselves.
	const kept = take(storage, "p");
	assert.equal(kept.writer, "tab-1");
	assert.equal(kept.steps.length, 2);
	const page = makeSeat(rooms, "p", kept.writer, { kept });
	await joinAll([page]);
	await allSettled(room, [page, b], "the steps of the page before");
	assert.equal(room.delivered, 4);
	const now = textOf(room.host);
	assert.equal(name(now, "c1"), "one");
	assert.equal(name(now, "c2"), "two");
	assert.equal(name(now, "c3"), "meanwhile");
	assert.equal(textOf(page.host), now);
	assert.deepEqual(page.tells, []);
	// Its history is the one of the page before: undo takes back what was done there, also what was sent long ago.
	assert.equal(page.host.state().undo, "Two");
	for (const label of ["Two", "One", "Sent"]) assert.equal(page.undo().ok, true, `undo of "${label}"`);
	await allSettled(room, [page, b]);
	const end = textOf(room.host);
	assert.equal(name(end, "c0"), "clip 0");
	assert.equal(name(end, "c1"), "clip 1");
	assert.equal(name(end, "c3"), "meanwhile");
	// The next step of this writer counts on from the page before.
	assert.equal(page.run("Next", [rename("c0", "next")]).ok, true);
	await allSettled(room, [page, b]);
	assert.equal(played(text, taken), textOf(room.host));

	// A step the server refused while no page was there to hear it is told to the new page.
	const lineC = flaky(directLink(rooms, "p"));
	const agent = makeSeat(rooms, "p", "agent", { mode: "strict", link: lineC });
	await joinAll([agent]);
	b.run("Seven", [rename("c0", "a person's name")]);
	agent.run("Agent", [rename("c0", "an agent's name")]);
	lineC.cut();
	await until(() => room.heard.get("agent") === 1, "the server to answer the agent");
	await allSettled(room, [page, b]);
	assert.equal(agent.keep(storage, "p"), true);
	agent.leave();
	agent.host.dispose();
	const agentAgain = makeSeat(rooms, "p", "agent", { mode: "strict", kept: take(storage, "p") });
	await joinAll([agentAgain]);
	await allSettled(room, [page, b, agentAgain], "the agent's new seat");
	const refused = agentAgain.tells.filter((told) => told.kind === "refused");
	assert.equal(refused.length, 1);
	assert.match(refused[0].why, /changed in the meantime/, "with the server's own reason");
	assert.equal(textOf(agentAgain.host), textOf(room.host));
	assert.equal(name(textOf(room.host), "c0"), "a person's name");
	// What was kept for another writer is not taken up.
	const other = makeSeat(rooms, "p", "tab-9", { kept });
	await joinAll([other]);
	await allSettled(room, [page, b, agentAgain, other]);
	assert.equal(room.delivered, taken.length);
	leaveAll([page, b, agentAgain, other]);
});

test("after steps that a tab never heard of, its own undo is exact or refused, and the history of another state is not used", { ...TIME, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	await newProject(root, "p", makeProject(3));
	// It keeps none of the steps that the stored text has, as after very many of them.
	const rooms = makeRooms(root, { recent: { steps: 0, bytes: 0 } });
	t.after(() => rooms.close());
	const room = await rooms.open("p");
	const line = flaky(directLink(rooms, "p"));
	const a = makeSeat(rooms, "p", "tab-1", { link: line });
	const b = makeSeat(rooms, "p", "tab-2");
	await joinAll([a, b]);
	a.run("One", [rename("c1", "one")]);
	a.run("Zero", [rename("c0", "mine")]);
	await allSettled(room, [a, b]);
	const stored = new Map();
	const storage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => void stored.set(key, value), removeItem: (key) => void stored.delete(key) };
	assert.equal(a.keep(storage, "p"), true);
	const kept = take(storage, "p");

	// Away while another tab goes on and the steps are let go of: it loads the whole text.
	line.cut();
	await until(() => a.tells.some((told) => told.kind === "offline"), "the tab to notice");
	b.run("Theirs", [rename("c0", "theirs")]);
	await allSettled(room, [b]);
	await room.flush();
	line.mend();
	await allSettled(room, [a, b], "the tab to come back");
	assert.equal(a.loads, 2);
	const no = a.undo();
	assert.equal(no.ok, false, "a tab's own step is not forced over what it never heard of");
	assert.match(no.why, /changed in the meantime/);
	assert.equal(a.host.skip().done, true);
	assert.equal(a.undo().ok, true);
	await allSettled(room, [a, b]);
	assert.deepEqual([name(textOf(room.host), "c0"), name(textOf(room.host), "c1")], ["theirs", "clip 1"]);
	leaveAll([a]);
	a.host.dispose();

	// The same for a page that loads again. On another line of steps, or an earlier state, nothing of it is there to undo.
	const again = async (kept) => {
		const seat = makeSeat(rooms, "p", "tab-1", { kept });
		await joinAll([seat]);
		const { done } = seat.host.past();
		const { ok } = seat.undo();
		leaveAll([seat]);
		return [done.length, ok];
	};
	assert.deepEqual(await again({ ...kept }), [2, false]);
	assert.deepEqual(await again({ ...kept, line: "another" }), [0, true]);
	assert.deepEqual(await again({ ...kept, seen: 99 }), [0, true]);
	leaveAll([b]);
});

test("a page that loads again has in its history what came meanwhile, and a step that was refused meanwhile as it is", { ...TIME, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	await newProject(root, "p", makeProject(4));
	const rooms = makeRooms(root);
	t.after(() => rooms.close());
	const room = await rooms.open("p");
	const stored = new Map();
	const storage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => void stored.set(key, value), removeItem: (key) => void stored.delete(key) };
	/** The page goes. Answers what it kept. */
	const goes = (seat) => {
		assert.equal(seat.keep(storage, "p"), true);
		seat.leave();
		seat.host.dispose();
		return take(storage, "p");
	};
	const now = (...ids) => ids.map((id) => name(textOf(room.host), id));
	const agent = makeSeat(rooms, "p", "agent-1", { mode: "strict" });
	let line = flaky(directLink(rooms, "p"));
	const first = makeSeat(rooms, "p", "tab-1", { link: line });
	await joinAll([agent, first]);
	first.run("Mine", [rename("c1", "mine")]);
	await allSettled(room, [agent, first]);
	// One more is not sent when the page goes, and an agent is first at the same clip.
	line.cut();
	await until(() => first.tells.some((told) => told.kind === "offline"), "the tab to notice");
	first.run("Late", [rename("c0", "late")]);
	const kept = goes(first);
	agent.host.turn("Helper");
	agent.run("Theirs", [rename("c0", "theirs")]);
	await allSettled(room, [agent]);

	line = flaky(directLink(rooms, "p"));
	const page = makeSeat(rooms, "p", "tab-1", { link: line, kept });
	await joinAll([page]);
	await allSettled(room, [agent, page]);
	assert.deepEqual(page.host.past().done.map(({ label, by }) => [label, by]), [["Late", undefined], ["Theirs", "Helper"], ["Mine", undefined]]);
	assert.deepEqual(now("c0", "c1"), ["late", "mine"]);
	page.undo();
	await allSettled(room, [agent, page]);
	assert.deepEqual(now("c0", "c1"), ["theirs", "mine"]);
	page.undo();
	await allSettled(room, [agent, page]);
	assert.deepEqual(now("c0", "c1"), ["clip 0", "mine"]);

	// An undo that the server refuses while no page is there: the step is done still, and the new page says why.
	const other = makeSeat(rooms, "p", "tab-2");
	await joinAll([other]);
	const before = room.heard.get("tab-1");
	other.run("Other", [rename("c1", "other")]);
	page.undo("strict");
	line.cut();
	await until(() => room.heard.get("tab-1") > before, "the server to answer");
	await allSettled(room, [agent, other]);
	const next = makeSeat(rooms, "p", "tab-1", { kept: goes(page) });
	await joinAll([next]);
	await allSettled(room, [agent, other, next]);
	assert.deepEqual(next.tells.filter(({ kind }) => kind === "refused").map(({ label }) => label), ["Mine"]);
	const { done, undone } = next.host.past();
	assert.ok(done.some(({ label }) => label === "Mine") && !undone.some(({ label }) => label === "Mine"), JSON.stringify({ done, undone }));
	assert.equal(textOf(next.host), textOf(room.host));
	assert.deepEqual(now("c1"), ["other"]);
	leaveAll([agent, other, next]);
});

test("a page that loads again can undo what the server took and stored meanwhile, also when the server is another one by then", { ...TIME, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	await newProject(root, "p", makeProject(4));
	let rooms = makeRooms(root);
	t.after(() => rooms.close());
	let room = await rooms.open("p");
	const stored = new Map();
	const storage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => void stored.set(key, value), removeItem: (key) => void stored.delete(key) };
	const other = makeSeat(rooms, "p", "tab-2");
	let page = makeSeat(rooms, "p", "tab-1", { link: flaky(directLink(rooms, "p")) });
	await joinAll([other, page]);
	page.run("First", [rename("c0", "first")]);
	await allSettled(room, [other, page]);
	for (const isNew of [false, true]) {
		// The page goes before it hears of these, and the text is stored before it comes again.
		const before = room.heard.get("tab-1");
		page.run("Second", [rename("c1", "second")]);
		page.run("Third", [rename("c2", "third")]);
		assert.equal(page.keep(storage, "p"), true);
		await until(() => room.heard.get("tab-1") === before + 2, "the server to take them");
		page.leave();
		page.host.dispose();
		other.run("Theirs", [rename("c3", `theirs ${isNew}`)]);
		await allSettled(room, [other]);
		if (isNew) {
			leaveAll([other]);
			await rooms.close();
			rooms = makeRooms(root);
			room = await rooms.open("p");
		} else assert.equal((await room.flush()).ok, true);
		page = makeSeat(rooms, "p", "tab-1", { kept: take(storage, "p") });
		await joinAll([page]);
		await allSettled(room, [page]);
		assert.deepEqual(page.host.past().done.map(({ label }) => label), ["Third", "Second", "First"], `a new server: ${isNew}`);
		for (let n = 0; n < 2; n += 1) assert.equal(page.undo().ok, true);
		await allSettled(room, [page]);
		assert.deepEqual(["c0", "c1", "c2", "c3"].map((id) => name(textOf(room.host), id)), ["first", "clip 1", "clip 2", `theirs ${isNew}`]);
	}
	leaveAll([page]);
});

test("the server stops at every place of a write: nothing it answered is lost, and the file is whole", TIME, async (t) => {
	const text = makeProject(3);
	const steps = 7;

	/** A tab makes seven steps, the text is stored twice in between; the server stops where `kill` says. */
	async function act(root, kill) {
		const disk = faultyDisk(realDisk);
		disk.state.kill = kill;
		const rooms = makeRooms(root, { disk });
		const tab = makeHost();
		tab.open(text, { as: "writer", writer: "tab-1" });
		const made = [];
		let answered = 0;
		let line = "";
		try {
			const room = await rooms.open("p");
			line = room.line;
			room.join({
				writer: "tab-1",
				after: 0,
				line,
				send(head, body) {
					if (head.e === "step") tab.receive(head.number, body);
				},
			});
			for (let i = 1; i <= steps; i += 1) {
				const did = tab.run(`Rename ${i}`, [rename(`c${i % 3}`, `take ${i}`)], "forced");
				made.push(did.send[0]);
				const answer = await room.propose(did.send[0]);
				if (answer.answer === "accepted") answered = i;
				if (i === 3 || i === 5) await room.flush();
			}
		} catch (error) {
			if (!(error instanceof Died)) throw error;
		}
		await rooms.close();
		return { disk, tab, made, answered, line };
	}

	const whole = await tempRoot(t);
	await newProject(whole, "p", text);
	const calm = await act(whole, null);
	const writes = calm.disk.state.ops;
	assert.equal(calm.answered, steps);
	assert.equal(await fileText(whole, "p"), proposed(text, calm.made).text);
	assert.ok(writes >= 16, `the work has ${writes} writes and renames`);

	let stops = 0;
	for (const how of ["before", "half", "after"]) {
		for (let at = 1; at <= writes; at += 1) {
			const where = `stopped ${how} write ${at} (${calm.disk.state.done[at - 1]})`;
			const root = await tempRoot(t);
			await newProject(root, "p", text);
			const run = await act(root, { at, how });
			assert.ok(run.disk.state.dead, where);
			stops += 1;

			// The file on disk is a whole project at every moment: the old text or the new one.
			const onDisk = await fileText(root, "p");
			assert.doesNotThrow(() => JSON.parse(onDisk), where);

			// A new server reads what the disk has.
			const rooms = makeRooms(root);
			const room = await rooms.open("p");
			const state = room.host.state();
			const took = state.answered.find(([writer]) => writer === "tab-1")?.[1] ?? 0;
			assert.ok(took >= run.answered, `${where}: ${run.answered} steps were answered, the disk has ${took}`);
			assert.ok(took <= run.made.length, where);
			const want = proposed(text, run.made.slice(0, took));
			assert.equal(textOf(room.host), want.text, `${where}: the project is what its first ${took} steps make`);
			assert.equal(state.last, want.last, where);

			// The tab is still there with what it made, and goes on from what it has.
			const seat = new Seat({ host: run.tab, link: directLink(rooms, "p"), writer: "tab-1", line: run.line, retry: [2] });
			await soon(seat.join(), `${where}: the tab to come back`);
			await allSettled(room, [seat], `${where}: the tab's steps`);
			const all = proposed(text, run.made).text;
			assert.equal(textOf(run.tab), all, where);
			assert.equal(textOf(room.host), all, where);
			assert.equal((await room.flush()).ok, true, where);
			assert.equal(await fileText(root, "p"), all, where);
			seat.leave();
			await rooms.close();
		}
	}
	t.diagnostic(`${stops} stops, at each of ${writes} writes and renames (the lock's two among them): before it, half-way through it, after it`);
});

test("a full disk: steps are held and the reason is told, the write is tried again, nothing is lost", TIME, async (t) => {
	const root = await tempRoot(t);
	const text = makeProject(3);
	await newProject(root, "p", text);
	const disk = faultyDisk(realDisk);
	let now = makeRooms(root, { disk });
	const first = now;
	const room = await now.open("p");
	const taken = takeNotes(room);
	const a = makeSeat(now, "p", "tab-1", { link: directLink(() => now, "p") });
	const b = makeSeat(now, "p", "tab-2", { link: directLink(() => now, "p") });
	await joinAll([a, b]);
	a.run("One", [rename("c0", "one")]);
	await allSettled(room, [a, b]);

	disk.state.full = true;
	a.run("Two", [rename("c1", "two")]);
	a.run("Three", [rename("c2", "three")]);
	b.run("Four", [rename("c0", "four")]);
	await until(() => a.trouble && b.trouble && room.held === 3, "both tabs to hear of the full disk");
	assert.match(a.trouble, /^The disk is full\. Your changes stay in this window/);
	assert.equal(room.delivered, 1, "nothing went out that is not on the disk");
	assert.equal(b.host.seen, 1);
	assert.equal(a.host.pending.size, 2);
	assert.equal(b.host.pending.size, 1);
	await assert.rejects(room.load(), /The disk is full\./, "nobody is given a text the disk does not have");

	// There is room again: the write is tried again by itself.
	disk.state.full = false;
	await allSettled(room, [a, b], "the held steps to go out");
	assert.equal(room.delivered, 4);
	assert.ok(a.tells.some((told) => told.kind === "fine"));
	assert.equal(a.trouble, null);

	// Full again while the text is stored: the file keeps its old text, whole.
	const before = await fileText(root, "p");
	disk.state.full = true;
	const stored = await room.flush();
	assert.equal(stored.ok, false);
	assert.match(stored.why, /The disk is full\./);
	assert.equal(await fileText(root, "p"), before);
	assert.equal(before, text);
	a.run("Five", [rename("c1", "five")]);
	await until(() => room.held === 1 && a.trouble, "the step to be held");

	// The server stops while the disk is full. The held step is with its tab.
	disk.state.dead = true;
	const next = makeRooms(root);
	t.after(() => next.close());
	now = next;
	await first.close();
	const room2 = await next.open("p");
	const taken2 = takeNotes(room2, taken.length);
	assert.ok(room2.delivered >= 4, "the four answered steps are on the disk");
	await allSettled(room2, [a, b], "the tabs to find the new server");
	assert.equal(room2.delivered, 5);
	assert.equal((await room2.flush()).ok, true);
	const want = textOf(room2.host);
	assert.equal(textOf(a.host), want);
	assert.equal(textOf(b.host), want);
	assert.equal(played(text, [...taken, ...taken2]), want);
	assert.equal(await fileText(root, "p"), want);
	leaveAll([a, b]);
});

test("another program holds the file: the save is told, tried again, and the steps are safe meanwhile", TIME, async (t) => {
	const root = await tempRoot(t);
	const text = makeProject(3);
	await newProject(root, "p", text);
	const disk = faultyDisk(realDisk);
	const rooms = makeRooms(root, { disk, saveAfter: 2 });
	t.after(() => rooms.close());
	const room = await rooms.open("p");
	const a = makeSeat(rooms, "p", "tab-1");
	await joinAll([a]);
	a.run("One", [rename("c0", "one")]);
	await allSettled(room, [a]);
	await until(() => room.saves === 1, "the first save");

	disk.state.busy = true;
	a.run("Two", [rename("c1", "two")]);
	await until(() => a.trouble, "the tab to hear that the file is held");
	assert.match(a.trouble, /^Another program holds the project's file\./);
	assert.equal(room.delivered, 2, "the step itself is on the disk and went out");
	assert.equal(a.host.pending.size, 0);
	disk.state.busy = false;
	await until(() => room.saves === 2 && !a.trouble, "the save to work");
	assert.equal(await fileText(root, "p"), textOf(room.host));
	a.leave();
});

test("the server starts again while tabs are open: they go on from the step they have", TIME, async (t) => {
	const root = await tempRoot(t);
	const text = makeProject(3);
	await newProject(root, "p", text);
	let now = makeRooms(root);
	const first = now;
	const room = await now.open("p");
	const taken = takeNotes(room);
	const a = makeSeat(now, "p", "tab-1", { link: directLink(() => now, "p") });
	const b = makeSeat(now, "p", "tab-2", { link: directLink(() => now, "p") });
	await joinAll([a, b]);
	a.run("One", [rename("c0", "one")]);
	b.run("Two", [rename("c1", "two")]);
	await allSettled(room, [a, b]);

	// The server stops, and stores what it has on its way out. One folder has one server at a time.
	now = away;
	await first.close();
	a.run("Three", [rename("c2", "three")]);
	await until(() => !a.online && !b.online, "the tabs to notice");
	const next = makeRooms(root);
	t.after(() => next.close());
	const room2 = await next.open("p");
	const taken2 = takeNotes(room2, taken.length);
	now = next;
	b.run("Four", [rename("c0", "four")]);
	await allSettled(room2, [a, b], "the tabs to find the new server");
	assert.equal(room2.line, room.line);
	assert.equal(a.loads + b.loads, 2, "nobody had to load the project again");
	const want = textOf(room2.host);
	assert.equal(textOf(a.host), want);
	assert.equal(textOf(b.host), want);
	assert.equal(played(text, [...taken, ...taken2]), want);
	leaveAll([a, b]);
});

test("two tabs cut one clip at different times before they hear of each other: no clip lies on another", { ...TIME, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const text = makeProject(3);
	await newProject(root, "p", text);
	const rooms = makeRooms(root);
	t.after(() => rooms.close());
	const room = await rooms.open("p");
	const a = makeSeat(rooms, "p", "tab-1");
	const b = makeSeat(rooms, "p", "tab-2");
	await joinAll([a, b]);

	// Clip c1 plays from 120000 to 240000. A cut at `at` ticks into it: it gets shorter, and a new clip plays the rest.
	const cut = (id, rest, from, length, at) => [
		{ do: "setClip", scene: "s", id, set: "duration", to: at },
		{ do: "insertClip", scene: "s", track: "t", value: { ...clip(1), id: rest, name: rest, startTime: from + at, duration: length - at, trimStart: at } },
	];
	const apart = (project) => {
		for (const scene of project.scenes) {
			const { tracks } = scene;
			for (const track of [...tracks.overlay, tracks.main, ...tracks.audio]) {
				const clips = track.elements;
				for (const one of clips)
					for (const other of clips)
						if (one !== other && one.startTime < other.startTime + other.duration && other.startTime < one.startTime + one.duration)
							return `${one.id} lies on ${other.id}`;
			}
		}
		return "";
	};
	assert.equal(apart(JSON.parse(text)), "");

	assert.equal(a.run("Split", cut("c1", "c1-a", 120000, 120000, 40000)).ok, true);
	assert.equal(b.run("Split", cut("c1", "c1-b", 120000, 120000, 80000)).ok, true);
	await allSettled(room, [a, b]);
	const want = textOf(room.host);
	assert.equal(apart(JSON.parse(want)), "");
	assert.equal(textOf(a.host), want);
	assert.equal(textOf(b.host), want);
	const ids = JSON.parse(want).scenes[0].tracks.main.elements.map((one) => one.id).sort();
	assert.deepEqual(ids, ["c0", "c1", "c1-a", "c2"], "the first cut is there, the second is not");
	const refused = b.tells.filter((told) => told.kind === "refused");
	assert.equal(refused.length, 1);
	assert.match(refused[0].why, /clip "c1" would lie on clip "c1-a" of its track/);
	assert.equal(a.tells.filter((told) => told.kind === "refused").length, 0);

	// The second tab sees the first cut now, and cuts the rest where it wanted to: 80000 into the old clip.
	assert.equal(b.run("Split", cut("c1-a", "c1-b", 160000, 80000, 40000)).ok, true);
	await allSettled(room, [a, b]);
	const after = JSON.parse(textOf(room.host));
	assert.equal(apart(after), "");
	assert.equal(after.scenes[0].tracks.main.elements.length, 5);
	assert.equal(textOf(a.host), textOf(room.host));
	leaveAll([a, b]);
});

test("two tabs put texts in at once, which get the same ids: each of them stays, can be undone, and nobody is told of a refusal", { ...TIME, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	await newProject(root, "p", makeProject(3));
	const rooms = makeRooms(root);
	t.after(() => rooms.close());
	const room = await rooms.open("p");
	const tabs = ["tab-1", "tab-2", "tab-3"].map((name) => makeSeat(rooms, "p", name));
	await joinAll(tabs);
	const scene = JSON.parse(textOf(tabs[0].host)).scenes[0].id;
	const want = [];
	for (let round = 0; round < 6; round += 1) {
		for (const [i, tab] of tabs.entries()) {
			const text = `${tab.writer} ${round}`;
			assert.ok(tab.message("text.title", { scene, text, start: 10 * i + round, duration: 0.9 }).ok);
			want.push(text);
		}
		// Sometimes several wait, sometimes they hear of each other in between.
		if (round % 2) await allSettled(room, tabs);
	}
	await allSettled(room, tabs);
	const texts = (host) => JSON.parse(textOf(host)).scenes[0].tracks.overlay.flatMap(({ elements }) => elements).map(({ params }) => params?.content).filter((text) => text?.startsWith("tab-")).sort();
	assert.deepEqual(texts(room.host), want.toSorted());
	for (const tab of tabs) {
		assert.equal(textOf(tab.host), textOf(room.host));
		assert.deepEqual(tab.tells.filter(({ kind }) => ["refused", "setAside", "dropped"].includes(kind)), []);
	}
	assert.ok(tabs[2].undo().ok);
	await allSettled(room, tabs);
	assert.deepEqual(texts(room.host), want.filter((text) => text !== "tab-3 5").sort());
	for (const tab of tabs) tab.leave();
});

test("on a full disk two tabs put a text in under the same id and change it: each changes its own", { ...TIME, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	await newProject(root, "p", makeProject(3));
	const disk = faultyDisk(realDisk);
	const rooms = makeRooms(root, { disk });
	t.after(() => rooms.close());
	const room = await rooms.open("p");
	const tabs = ["tab-1", "tab-2"].map((name) => makeSeat(rooms, "p", name));
	await joinAll(tabs);
	const scene = JSON.parse(textOf(tabs[0].host)).scenes[0].id;
	disk.state.full = true;
	const ids = tabs.map((tab, i) => {
		const made = tab.message("text.title", { scene, text: `Text of ${tab.writer}`, start: 10 * i, duration: 2 });
		assert.ok(made.ok, made.why);
		const id = made.got.clip;
		for (const name of ["first name", `named by ${tab.writer}`]) assert.ok(tab.run("Name", [{ do: "setClip", scene, id, set: "name", to: name }]).ok);
		return id;
	});
	assert.equal(ids[0], ids[1], "both windows give the same id, or this checks nothing");
	// All of it lies with the server before anybody hears of anything.
	await until(() => room.held === 6, "the steps to wait for the disk");
	disk.state.full = false;
	await allSettled(room, tabs);
	const texts = JSON.parse(textOf(room.host)).scenes[0].tracks.overlay.flatMap(({ elements }) => elements).filter(({ params }) => params?.content?.startsWith("Text of"));
	assert.deepEqual(texts.map(({ name, params }) => `${params.content}, ${name}`).sort(), ["Text of tab-1, named by tab-1", "Text of tab-2, named by tab-2"]);
	for (const tab of tabs) {
		assert.equal(textOf(tab.host), textOf(room.host));
		assert.deepEqual(tab.tells.filter(({ kind }) => ["refused", "setAside", "dropped"].includes(kind)), []);
	}
	// The next one starts from what the disk has, and has the same.
	const now = textOf(room.host);
	for (const tab of tabs) tab.leave();
	await rooms.close();
	const next = makeRooms(root);
	t.after(() => next.close());
	assert.equal(textOf((await next.open("p")).host), now);
});

test("after a clash of tracks a tab can put a text on the other one's track, and it stays there", { ...TIME, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	await newProject(root, "p", makeProject(3));
	const rooms = makeRooms(root);
	t.after(() => rooms.close());
	const room = await rooms.open("p");
	const tabs = ["tab-1", "tab-2"].map((name) => makeSeat(rooms, "p", name));
	await joinAll(tabs);
	const scene = JSON.parse(textOf(tabs[0].host)).scenes[0].id;
	const tracks = () => JSON.parse(textOf(room.host)).scenes[0].tracks.overlay;
	const trackOf = (text) => tracks().find(({ elements }) => elements.some(({ params }) => params?.content === text))?.id;
	for (const [i, tab] of tabs.entries()) assert.ok(tab.message("text.title", { scene, text: `First of ${i}`, start: 10 * i, duration: 2 }).ok);
	await allSettled(room, tabs);
	const track = trackOf("First of 0");
	assert.notEqual(trackOf("First of 1"), track);
	// Both put one more on the track of the first tab, at the same moment: their ids clash again.
	for (const [i, tab] of tabs.entries()) {
		const made = tab.message("text.title", { scene, text: `Second of ${i}`, start: 30 + 10 * i, duration: 2, track });
		assert.ok(made.ok, made.why);
	}
	await allSettled(room, tabs);
	assert.deepEqual([trackOf("Second of 0"), trackOf("Second of 1")], [track, track]);
	assert.deepEqual(tabs.flatMap(({ tells }) => tells.filter(({ kind }) => ["refused", "setAside", "dropped"].includes(kind))), []);
	for (const tab of tabs) tab.leave();
});

test("two tabs delete different clips of the main track at once, each closing its gap: no gap is left", { ...TIME, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const made = JSON.parse(makeProject(4));
	// A project whose main track closes its gaps.
	made.settings.ripplesMain = true;
	const text = JSON.stringify(made);
	await newProject(root, "p", text);
	const rooms = makeRooms(root);
	t.after(() => rooms.close());
	const room = await rooms.open("p");
	const a = makeSeat(rooms, "p", "tab-1");
	const b = makeSeat(rooms, "p", "tab-2");
	await joinAll([a, b]);

	const mainOf = (host) => JSON.parse(textOf(host)).scenes[0].tracks.main.elements;
	// What a tab makes of "delete this clip and close the gap", from what it sees.
	const deleteAndClose = (host, id) => {
		const clips = mainOf(host);
		const gone = clips.find((one) => one.id === id);
		return [
			{ do: "removeClip", scene: "s", id },
			...clips
				.filter((one) => one.startTime > gone.startTime)
				.map((one) => ({ do: "setClip", scene: "s", id: one.id, set: "start", to: one.startTime - gone.duration })),
		];
	};
	const closed = (host) => {
		let end = 0;
		for (const one of mainOf(host).sort((x, y) => x.startTime - y.startTime)) {
			if (one.startTime !== end) return `clip ${one.id} starts at ${one.startTime}, the one before it ends at ${end}`;
			end += one.duration;
		}
		return "";
	};
	assert.equal(closed(room.host), "");

	assert.equal(a.run("Delete", deleteAndClose(a.host, "c0")).ok, true);
	assert.equal(b.run("Delete", deleteAndClose(b.host, "c2")).ok, true);
	await allSettled(room, [a, b]);
	assert.equal(closed(room.host), "");
	assert.deepEqual(mainOf(room.host).map((one) => one.id).sort(), ["c1", "c2", "c3"], "the first delete is there, the second is not");
	const refused = b.tells.filter((told) => told.kind === "refused");
	assert.equal(refused.length, 1);
	assert.match(refused[0].why, /the main track would have a gap before clip "c3"/);
	assert.equal(textOf(b.host), textOf(room.host));

	// The second tab sees what is there now, and deletes again.
	assert.equal(b.run("Delete", deleteAndClose(b.host, "c2")).ok, true);
	await allSettled(room, [a, b]);
	assert.equal(closed(room.host), "");
	assert.deepEqual(mainOf(room.host).map((one) => one.id).sort(), ["c1", "c3"]);
	assert.equal(textOf(a.host), textOf(room.host));
	leaveAll([a, b]);
});

test("a step that makes the module fail in the server is refused there, and the project goes on", TIME, async (t) => {
	const root = await tempRoot(t);
	const text = makeProject(3);
	await newProject(root, "p", text);
	const disk = faultyDisk(realDisk);
	const rooms = makeRooms(root, { disk });
	const room = await rooms.open("p");
	const a = makeSeat(rooms, "p", "tab-1");
	const b = makeSeat(rooms, "p", "tab-2");
	await joinAll([a, b]);
	a.run("One", [rename("c0", "one")]);
	await allSettled(room, [a, b]);

	trapNext(room.host, 1);
	a.run("Bad luck", [rename("c1", "never")]);
	await until(() => a.tells.some((told) => told.kind === "refused"), "the tab to be told");
	assert.match(a.tells.find((told) => told.kind === "refused").why, /made the editor fail/);
	a.run("Three", [rename("c2", "three")]);
	await allSettled(room, [a, b]);
	assert.equal(room.delivered, 2);
	assert.equal(room.host.traps, 1);
	const want = textOf(room.host);
	assert.equal(textOf(a.host), want);
	assert.equal(textOf(b.host), want);
	assert.ok(!want.includes("never"));

	// The server stops without storing the text: the step log alone gives the same project.
	disk.state.dead = true;
	leaveAll([a, b]);
	await rooms.close();
	const again = makeRooms(root);
	const room2 = await again.open("p");
	assert.equal(textOf(room2.host), want);
	assert.deepEqual(room2.host.state().answered, [["tab-1", 3]]);
	await again.close();
});

test("a project of the editor before this one is opened as a copy, and its folder is never written", TIME, async (t) => {
	const root = await tempRoot(t);
	const text = makeProject(3);
	const old = `${root}/old/projects/p1`;
	await mkdir(old, { recursive: true });
	await writeFile(`${old}/project.json`, text);

	// Pointed at the old editor's folders by mistake, the server opens nothing there.
	const wrong = makeRooms(`${root}/old/projects`);
	await assert.rejects(wrong.open("p1"), (error) => error.kind === "notOurs" && /editor before this one/.test(error.message));
	assert.deepEqual(await readdir(old), ["project.json"]);
	await wrong.close();

	const copied = await adoptProject(`${old}/project.json`, `${root}/new/p1`, { name: "p1" });
	assert.equal(copied.bytes, text.length);
	const rooms = makeRooms(`${root}/new`);
	t.after(() => rooms.close());
	const room = await rooms.open("p1");
	const a = makeSeat(rooms, "p1", "tab-1");
	await joinAll([a]);
	a.run("One", [rename("c0", "changed in the new editor")]);
	await allSettled(room, [a]);
	assert.equal((await room.flush()).ok, true);
	assert.match(await fileText(`${root}/new`, "p1"), /changed in the new editor/);
	assert.equal(await readFile(`${old}/project.json`, "utf8"), text, "the original is as it was");
	assert.deepEqual(await readdir(old), ["project.json"]);
	assert.deepEqual((await readdir(`${root}/new/p1`)).sort(), ["lock-1", "owner.json", "project.before.json", "project.json", "steps.before.log", "steps.log"]);

	// The copy knows its original, and whether that changed since.
	assert.equal(await originalChanged(`${root}/new/p1`, `${old}/project.json`), false);
	await writeFile(`${old}/project.json`, makeProject(4));
	assert.equal(await originalChanged(`${root}/new/p1`, `${old}/project.json`), true);
	await assert.rejects(adoptProject(`${old}/project.json`, `${root}/new/p1`), (error) => error.kind === "taken");
	a.leave();
});

test("a damaged or too new file, or none, gives its reason", TIME, async (t) => {
	const root = await tempRoot(t);
	await newProject(root, "cut", makeProject(2).slice(0, 300));
	await newProject(root, "later", makeProject(2).replace('"version":31', '"version":99'));
	const rooms = makeRooms(root);
	await assert.rejects(rooms.open("cut"), (error) => error.kind === "damage" && error.message.length > 8);
	await assert.rejects(rooms.open("later"), (error) => error.kind === "damage" && error.message.length > 8);
	await assert.rejects(rooms.open("nobody"), (error) => error.kind === "gone");
	await assert.rejects(rooms.open("../cut"), (error) => error.kind === "call");
	await tick();
	assert.equal(rooms.size, 0);
	await rooms.close();
});

test("a file that was cut short goes on from the latest version that opens, and is kept beside it", TIME, async (t) => {
	const root = await tempRoot(t);
	const versions = new Versions({ root });
	const cut = makeProject(5).slice(0, 300);
	const made = makeHost();
	made.open(makeProject(3), { as: "log" });
	const good = textOf(made);
	made.dispose();
	for (const id of ["cut", "later"]) {
		await newProject(root, id, id === "cut" ? cut : makeProject(2).replace('"version":31', '"version":99'));
		versions.add(id, { at: "2026-01-02T03:04:05.000Z", kind: "draft" }, good);
		versions.add(id, { at: "2026-01-02T03:04:06.000Z", kind: "draft" }, "half a ver");
	}
	const rooms = makeRooms(root);
	const room = await rooms.open("cut");
	assert.equal(textOf(room.host), good);
	const a = makeSeat(rooms, "cut", "tab-1");
	await joinAll([a]);
	const told = a.tells.find((one) => one.kind === "recovered");
	assert.match(told.why, /^The project's file was damaged\. This is the version of 2026-01-02 03:04 \(UTC\)\. The damaged file is kept as project\.damaged-\d+\.json\.$/);
	assert.equal(await readFile(`${root}/cut/${told.why.match(/project\.damaged-\d+\.json/)[0]}`, "utf8"), cut);
	// Work goes on, and the next time it opens like any other.
	assert.equal(a.run("One", [rename("c0", "one")]).ok, true);
	await allSettled(room, [a]);
	const now = textOf(room.host);
	leaveAll([a]);
	await rooms.close();
	const next = makeRooms(root);
	const again = await next.open("cut");
	assert.deepEqual([textOf(again.host), again.notes], [now, []]);
	// A file of a newer version is not damaged: nothing takes its place.
	await assert.rejects(next.open("later"), (error) => error.kind === "damage");
	assert.match(await readFile(`${root}/later/project.json`, "utf8"), /"version":99/);
	await next.close();
});

test("a file that can't be read is made again from what it was made of, with every step since", TIME, async (t) => {
	const root = await tempRoot(t);
	await newProject(root, "p", makeProject(3));
	const disk = faultyDisk(realDisk);
	const rooms = makeRooms(root, { disk });
	const room = await rooms.open("p");
	const a = makeSeat(rooms, "p", "tab-1");
	await joinAll([a]);
	const texts = [];
	for (const [i, name] of ["one", "two", "three"].entries()) {
		a.run(name, [rename(`c${i}`, name)]);
		await allSettled(room, [a]);
		// The third is in the log only.
		if (i < 2) assert.equal((await room.flush()).ok, true);
		texts.push(textOf(room.host));
	}
	disk.state.dead = true;
	a.leave();
	const spoil = (name, how) => async (folder) => {
		const bytes = await readFile(`${folder}/${name}`);
		if (how === "gone") await rm(`${folder}/${name}`);
		else await writeFile(`${folder}/${name}`, { half: bytes.subarray(0, bytes.length >> 1), zeros: Buffer.alloc(bytes.length), empty: "" }[how]);
	};
	const cases = [
		...["half", "zeros", "empty", "gone"].map((how) => [[spoil("project.json", how)], texts[2], /^The project's file was (damaged|gone)\. Everything in it is back\./]),
		[[spoil("project.json", "zeros"), spoil("steps.log", "zeros")], texts[1], /This is the version of \d{4}-\d\d-\d\d \d\d:\d\d \(UTC\)\. The damaged file is kept as project\.damaged-\d+\.json, the changes since then as steps\.aside-\d+\.log\.$/],
		[[spoil("project.json", "zeros"), spoil("steps.log", "gone")], texts[1], /This is the version of \d{4}-\d\d-\d\d \d\d:\d\d \(UTC\)\. The damaged file is kept as project\.damaged-\d+\.json\.$/],
		// The log that goes with the text before is gone too: that text alone is an older state, and better than none.
		[[spoil("project.json", "zeros"), spoil("steps.before.log", "zeros")], texts[0], /This is the version of .* \(UTC\)\. The damaged file is kept as project\.damaged-\d+\.json, the changes since then as steps\.aside-\d+\.log\.$/],
		[[spoil("steps.log", "zeros")], texts[1], /^The last changes could not be read\. What is left of them is kept as steps\.damaged-\d+\.log\.$/],
		[[spoil("steps.log", "empty")], texts[1], /^The last changes are gone\. The project is as it was saved last\.$/],
		[[spoil("steps.log", "gone")], texts[1], /^The last changes are gone\. The project is as it was saved last\.$/],
		[[spoil("owner.json", "zeros")], texts[2], null],
	];
	for (const [i, [harms, want, line]] of cases.entries()) {
		const id = `case-${i}`;
		await cp(`${root}/p`, `${root}/${id}`, { recursive: true });
		for (const harm of harms) await harm(`${root}/${id}`);
		// Somebody only looks at it, twice: it is told once, and nothing is kept a second time.
		const looks = makeRooms(root);
		const seen = await looks.open(id);
		assert.equal(textOf(seen.host), want, `case ${i}`);
		if (line) assert.match(seen.notes[0]?.why, line, `case ${i}`);
		await looks.close();
		const files = (await readdir(`${root}/${id}`)).filter((name) => !name.startsWith("lock-")).sort();
		const quietly = makeRooms(root);
		assert.deepEqual([textOf((await quietly.open(id)).host), (await quietly.open(id)).notes], [want, []], `case ${i}, looked at again`);
		await quietly.close();
		assert.deepEqual((await readdir(`${root}/${id}`)).filter((name) => !name.startsWith("lock-")).sort(), files, `case ${i}`);
		await rm(`${root}/${id}`, { recursive: true });
		await cp(`${root}/p`, `${root}/${id}`, { recursive: true });
		for (const harm of harms) await harm(`${root}/${id}`);
		const next = makeRooms(root);
		const again = await next.open(id);
		assert.equal(textOf(again.host), want, `case ${i}`);
		if (line) assert.match(again.notes[0]?.why, line, `case ${i}`);
		else assert.deepEqual(again.notes, []);
		const b = makeSeat(next, id, "tab-2");
		await joinAll([b]);
		b.run("Four", [rename("c0", "four")]);
		await allSettled(again, [b]);
		const now = textOf(again.host);
		b.leave();
		await next.close();
		const last = makeRooms(root);
		const quiet = await last.open(id);
		assert.deepEqual([textOf(quiet.host), quiet.notes], [now, []], `case ${i}, the next time`);
		await last.close();
	}
	await rooms.close();
});

test("a file that can't be read once more, before the text was stored again, loses nothing either", TIME, async (t) => {
	const root = await tempRoot(t);
	await newProject(root, "p", makeProject(3));
	let rooms = makeRooms(root);
	t.after(() => rooms.close());
	let room = await rooms.open("p");
	const edit = async (writer, label, id) => {
		const seat = makeSeat(rooms, "p", writer);
		await joinAll([seat]);
		seat.run(label, [rename(id, label)]);
		await allSettled(room, [seat]);
		leaveAll([seat]);
	};
	for (const [i, label] of ["one", "two", "three"].entries()) {
		await edit("tab-1", label, `c${i}`);
		if (i < 2) assert.equal((await room.flush()).ok, true);
	}
	const spoilt = async () => {
		await rooms.close();
		await writeFile(`${root}/p/project.json`, "{");
		rooms = makeRooms(root);
		room = await rooms.open("p");
		return textOf(room.host);
	};
	const want = textOf(room.host);
	// The second time nothing was changed in between, and the third time one step is in the log only.
	for (let n = 0; n < 2; n += 1) assert.equal(await spoilt(), want, `time ${n + 1}`);
	await edit("tab-2", "four", "c0");
	const four = textOf(room.host);
	// A server that closes stores the text: one that is ended does not.
	await cp(`${root}/p`, `${root}/q`, { recursive: true, filter: (name) => !/lock-\d+$/.test(name) });
	await writeFile(`${root}/q/project.json`, "{");
	assert.equal(textOf((await rooms.open("q")).host), four);
});

test("a version that knows of no pair saved since: the newest there is counts, and nobody is told that all of it is back", TIME, async (t) => {
	const root = await tempRoot(t);
	await newProject(root, "p", makeProject(3));
	const folder = `${root}/p`;
	/** Each name is an edit that is saved. Answers the text after each. */
	const work = async (names) => {
		const rooms = makeRooms(root);
		const room = await rooms.open("p");
		const tab = makeSeat(rooms, "p", "tab-1");
		await joinAll([tab]);
		const texts = [];
		for (const name of names) {
			tab.run(name, [rename("c0", name)]);
			await allSettled(room, [tab]);
			assert.equal((await room.flush()).ok, true);
			texts.push(textOf(room.host));
		}
		tab.leave();
		await rooms.close();
		return texts;
	};
	const [, second] = await work(["one", "two"]);
	const pair = ["project.before.json", "steps.before.log"];
	const kept = await Promise.all(pair.map((name) => readFile(`${folder}/${name}`)));
	// One version back: it saves as the one before did, and leaves the pair as it is.
	const [, , last] = await work(["three", "four", "five"]);
	await Promise.all(pair.map((name, i) => writeFile(`${folder}/${name}`, kept[i])));
	await writeFile(`${folder}/project.json`, Buffer.alloc(900));
	await cp(folder, `${root}/q0`, { recursive: true });
	// The editor keeps the project as it is before an AI works at it: that is newer than the pair. Then somebody copies the
	// folder to another disk, and every file in it has the time of that.
	new Versions({ root }).add("q0", { at: new Date().toISOString(), kind: "draft" }, last);
	await sleep(20);
	await cp(`${root}/q0`, `${root}/q`, { recursive: true });
	const rooms = makeRooms(root);
	t.after(() => rooms.close());
	for (const [id, want] of [["p", second], ["q", last]]) {
		const room = await rooms.open(id);
		assert.equal(textOf(room.host), want, id);
		assert.equal(room.notes.length, 1);
		assert.match(room.notes[0].why, /^The project's file was damaged\. This is the version of .* \(UTC\)\. The damaged file is kept as project\.damaged-\d+\.json, the changes since then as steps\.aside-\d+\.log\.$/);
		assert.ok((await readdir(`${root}/${id}`)).includes(/steps\.aside-\d+\.log/.exec(room.notes[0].why)[0]));
	}
});

test("the log of the text before could not be kept: that text counts, and not the version of long ago", TIME, async (t) => {
	const root = await tempRoot(t);
	await newProject(root, "p", makeProject(3));
	new Versions({ root }).add("p", { at: "2026-01-02T03:04:05.000Z", kind: "draft" }, makeProject(2));
	let isHeld = false;
	const disk = { ...realDisk, keepAs: async (from, to) => (isHeld && to.endsWith(".log") ? Promise.reject(Object.assign(Error("held"), { code: "EPERM" })) : realDisk.keepAs(from, to)) };
	const rooms = makeRooms(root, { disk });
	const room = await rooms.open("p");
	const tab = makeSeat(rooms, "p", "tab-1");
	await joinAll([tab]);
	const texts = [];
	for (const name of ["one", "two", "three"]) {
		isHeld = name === "three";
		tab.run(name, [rename("c0", name)]);
		await allSettled(room, [tab]);
		assert.equal((await room.flush()).ok, true);
		texts.push(textOf(room.host));
	}
	tab.leave();
	await rooms.close();
	await writeFile(`${root}/p/project.json`, Buffer.alloc(500));
	const next = makeRooms(root);
	t.after(() => next.close());
	assert.equal(textOf((await next.open("p")).host), texts[1]);
});

test("a damaged project on a full disk: no try leaves a file, and with room it opens", TIME, async (t) => {
	const root = await tempRoot(t);
	await newProject(root, "p", makeProject(3));
	const first = makeRooms(root);
	const room = await first.open("p");
	const tab = makeSeat(first, "p", "tab-1");
	await joinAll([tab]);
	for (const name of ["one", "two"]) {
		tab.run(name, [rename("c0", name)]);
		await allSettled(room, [tab]);
		await room.flush();
	}
	tab.leave();
	await first.close();
	await cp(`${root}/p`, `${root}/log`, { recursive: true });
	await writeFile(`${root}/p/project.json`, Buffer.alloc(900));
	await writeFile(`${root}/log/steps.log`, Buffer.alloc(900));
	// The little file of the lock still has room, as on a real disk, and what comes of a large one is half of it.
	let isFull = true;
	const disk = {
		...realDisk,
		async write(path, bytes) {
			if (!isFull || bytes.length < 300) return realDisk.write(path, bytes);
			await realDisk.write(path, bytes.subarray(0, bytes.length >> 1));
			throw Object.assign(Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
		},
	};
	const rooms = makeRooms(root, { disk });
	t.after(() => rooms.close());
	for (const id of ["p", "log"]) {
		const files = async () => (await readdir(`${root}/${id}`)).filter((name) => !name.startsWith("lock-")).sort();
		const before = await files();
		for (let tries = 0; tries < 3; tries += 1) await assert.rejects(rooms.open(id));
		assert.deepEqual(await files(), before, id);
	}
	isFull = false;
	for (const id of ["p", "log"]) assert.equal((await rooms.open(id)).notes.length, 1, id);
});

test("a log that is damaged in its middle is told and kept once, and the steps before that are there", TIME, async (t) => {
	const root = await tempRoot(t);
	await newProject(root, "p", makeProject(3));
	const disk = faultyDisk(realDisk);
	const first = makeRooms(root, { disk });
	const room = await first.open("p");
	const tab = makeSeat(first, "p", "tab-1");
	await joinAll([tab]);
	let after = "";
	for (const [i, name] of ["one", "two", "three", "four"].entries()) {
		tab.run(name, [rename("c0", name)]);
		await allSettled(room, [tab]);
		if (!i) after = textOf(room.host);
	}
	disk.state.dead = true;
	tab.leave();
	const log = await readFile(`${root}/p/steps.log`);
	const second = log.indexOf('\n{"k":"step"', log.indexOf('\n{"k":"step"') + 5);
	log.fill(0, second + 110, second + 130);
	await writeFile(`${root}/p/steps.log`, log);
	for (const count of [1, 0, 0]) {
		// Nobody makes a step, and it ends without a word: nothing is saved in between.
		const mine = faultyDisk(realDisk);
		const rooms = makeRooms(root, { disk: mine });
		const now = await rooms.open("p");
		assert.equal(textOf(now.host), after);
		assert.equal(now.notes.length, count);
		mine.state.dead = true;
		const names = await readdir(`${root}/p`);
		assert.equal(names.filter((name) => name.startsWith("steps.damaged-")).length, 1);
		await rooms.close();
	}
	await first.close();
});

test("the text before could not be kept once: the pair of it and its log stays together", TIME, async (t) => {
	const root = await tempRoot(t);
	await newProject(root, "p", makeProject(3));
	let isHeld = false;
	const disk = { ...realDisk, keepAs: async (from, to) => (isHeld ? Promise.reject(Object.assign(Error("held"), { code: "EPERM" })) : realDisk.keepAs(from, to)) };
	const rooms = makeRooms(root, { disk });
	const room = await rooms.open("p");
	const tab = makeSeat(rooms, "p", "tab-1");
	await joinAll([tab]);
	const texts = [];
	for (const name of ["one", "two", "three"]) {
		isHeld = name === "three";
		tab.run(name, [rename("c0", name)]);
		await allSettled(room, [tab]);
		assert.equal((await room.flush()).ok, true);
		texts.push(textOf(room.host));
	}
	tab.leave();
	await rooms.close();
	await writeFile(`${root}/p/project.json`, "");
	const next = makeRooms(root);
	t.after(() => next.close());
	const again = await next.open("p");
	assert.equal(textOf(again.host), texts[1]);
	assert.match(again.notes[0].why, /^The project's file was gone\. This is the version of /);
});

test("a drive that knows no second names takes copies", async () => {
	for (const code of ["EISDIR", "EMLINK", "EPERM", "ENOTSUP"]) assert.equal(hasNoLinks({ code }), true, code);
	assert.equal(hasNoLinks({ code: "ENOSPC" }), false);
});

test("the project's file was changed by another program: its text counts, and the steps since are kept beside it", TIME, async (t) => {
	const root = await tempRoot(t);
	const text = makeProject(3);
	await newProject(root, "p", text);
	const disk = faultyDisk(realDisk);
	let now = makeRooms(root, { disk });
	const first = now;
	const room = await now.open("p");
	const a = makeSeat(now, "p", "tab-1", { link: directLink(() => now, "p") });
	await joinAll([a]);
	a.run("One", [rename("c0", "one")]);
	a.run("Two", [rename("c1", "two")]);
	await allSettled(room, [a]);

	// The server stops; its two steps are in the log, not in the text. Another program writes the file.
	disk.state.dead = true;
	const other = makeProject(5);
	await writeFile(`${root}/p/project.json`, other);
	const next = makeRooms(root);
	t.after(() => next.close());
	now = next;
	await first.close();
	const room2 = await next.open("p");
	assert.equal(textOf(room2.host), other);
	assert.notEqual(room2.line, room.line);
	assert.equal(room2.notes[0].kind, "changedOutside");
	assert.match(room2.notes[0].why, /The 2 steps made here since its last save are kept in steps\.aside-\d+\.log/);
	assert.ok((await readdir(`${root}/p`)).some((name) => /^steps\.aside-\d+\.log$/.test(name)));

	await allSettled(room2, [a], "the tab to load the new text");
	assert.equal(textOf(a.host), other);
	assert.match(a.tells.find((told) => told.kind === "loaded").why, /changed by another program/);
	a.run("Three", [rename("c4", "three")]);
	await allSettled(room2, [a]);
	assert.equal(textOf(a.host), textOf(room2.host));
	a.leave();
});

test("an open project that nobody changes costs nothing, and closes when the last one leaves", TIME, async (t) => {
	const root = await tempRoot(t);
	await newProject(root, "p", makeProject(3));
	const disk = faultyDisk(realDisk);
	const rooms = makeRooms(root, { disk, saveAfter: 4, closeAfter: 15 });
	t.after(() => rooms.close());
	const room = await rooms.open("p");
	const a = makeSeat(rooms, "p", "tab-1");
	await joinAll([a]);
	a.run("One", [rename("c0", "one")]);
	await allSettled(room, [a]);
	await until(() => room.saves === 1 && !room.waiting.length, "the save");

	const calls = disk.state.calls;
	await sleep(80);
	assert.deepEqual(room.waiting, [], "no timer is set");
	assert.equal(disk.state.calls, calls, "no file was looked at");
	assert.equal(rooms.size, 1);

	a.leave();
	await until(() => rooms.size === 0, "the project to close");
	assert.ok(room.host.broken, "its module is let go");
	assert.equal(disk.state.calls, calls + 1, "closing a stored project writes nothing but that its lock is free");
	assert.deepEqual((await readdir(`${root}/p`)).filter((name) => name.startsWith("lock")), ["lock-1.free"]);

	// A caller without a seat (one request, no listening) opens it again, and it closes again.
	const tool = makeHost();
	tool.open(await fileText(root, "p"), { as: "writer", writer: "tool" });
	const answer = await (await rooms.open("p")).propose(tool.run("Two", [rename("c1", "two")], "strict").send[0]);
	assert.equal(answer.answer, "accepted");
	await until(() => rooms.size === 0, "the project to close again");
	assert.match(await fileText(root, "p"), /"two"/);
});

const locksOf = async (root, id) => (await readdir(`${root}/${id}`)).filter((name) => name.startsWith("lock")).sort();

test("a second server on the same folder is refused with the reason, and takes the project over when the first is gone", TIME, async (t) => {
	const root = await tempRoot(t);
	const text = makeProject(3);
	await newProject(root, "p", text);
	const disk = faultyDisk(realDisk);
	const first = makeRooms(root, { disk });
	const second = makeRooms(root);
	t.after(() => second.close());
	let now = first;
	const room = await first.open("p");
	const a = makeSeat(first, "p", "tab-1", { link: directLink(() => now, "p") });
	await joinAll([a]);
	a.run("One", [rename("c0", "one")]);
	await allSettled(room, [a]);

	// The second server may not have the project, and says who has it.
	await assert.rejects(
		second.open("p"),
		(error) =>
			error.kind === "elsewhere" &&
			/^Another server has this project open \(process \d+ on this computer, since [\d-]+ [\d:]+\)\. Only one at a time writes a project\. If that server is gone, delete the file lock-1 in the project's folder\.$/.test(
				error.message,
			),
	);
	assert.equal(second.size, 0);
	assert.deepEqual(await locksOf(root, "p"), ["lock-1"]);

	// A tab that asks the second server is told, and asks again by itself.
	const b = makeSeat(second, "p", "tab-2");
	const joined = b.join();
	await until(() => b.tells.some((told) => told.kind === "offline"), "the second tab to be told");
	assert.match(b.tells.find((told) => told.kind === "offline").why, /^Another server has this project open/);
	a.run("Two", [rename("c1", "two")]);
	await allSettled(room, [a]);
	assert.equal(room.delivered, 2, "the first server works on");
	assert.equal(b.online, false);

	// The first server is killed: it writes nothing more, not even that its lock is free.
	disk.state.dead = true;
	a.run("Three", [rename("c2", "three")]);
	now = second;
	await first.close();
	await soon(joined, "the second tab to get in");
	const room2 = await second.open("p");
	await allSettled(room2, [a, b], "both tabs at the second server");
	assert.equal(room2.delivered, 3, "the step the first server could not write came again from its tab");
	assert.equal(room2.line, room.line);
	const want = textOf(room2.host);
	assert.equal(textOf(a.host), want);
	assert.equal(textOf(b.host), want);
	assert.match(want, /"three"/);
	assert.deepEqual(await locksOf(root, "p"), ["lock-2"]);
	leaveAll([a, b]);
});

test("servers that open one project at the same moment: one of them gets it", TIME, async (t) => {
	const root = await tempRoot(t);
	await newProject(root, "p", makeProject(3));
	const rounds = 25;
	for (let round = 0; round < rounds; round += 1) {
		const servers = [makeRooms(root), makeRooms(root), makeRooms(root)];
		const got = await Promise.allSettled(servers.map((one) => one.open("p")));
		const won = got.filter((one) => one.status === "fulfilled");
		for (const one of got) if (one.status === "rejected") assert.equal(one.reason.kind, "elsewhere", one.reason.message);
		assert.equal(won.length, 1, `round ${round}: one server has the project`);
		await Promise.all(servers.map((one) => one.close()));
	}
	assert.deepEqual(await locksOf(root, "p"), [`lock-${rounds}.free`]);
});

test("a lock file that is not whole, or of a server that is gone, does not keep the project shut", TIME, async (t) => {
	const root = await tempRoot(t);
	await newProject(root, "p", makeProject(3));
	await writeFile(`${root}/p/lock-7`, '{"v":1,"pid":');
	const rooms = makeRooms(root);
	t.after(() => rooms.close());
	const room = await rooms.open("p");
	assert.deepEqual(await locksOf(root, "p"), ["lock-8"]);
	// A lock of another computer can't be asked about: it stays until a person removes it.
	await rooms.close();
	await writeFile(`${root}/p/lock-12`, JSON.stringify({ v: 1, pid: 1, host: "another", since: "2026-01-02T03:04:05.000Z", token: "t" }));
	await assert.rejects(rooms.open("p"), (error) => error.kind === "elsewhere" && /\(process 1 on the computer "another", since 2026-01-02 03:04\)/.test(error.message));
	assert.ok(room.host.broken);
});

test("a file that is put right when it opens stays as it is until the first step, and is stored before that", { ...TIME, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	// Two clips with one id: the log gives the second one an id of its own.
	const twins = makeProject(3).replace('"id":"c1"', '"id":"c0"');
	await newProject(root, "p", twins);
	const disk = faultyDisk(realDisk);
	const first = makeRooms(root, { disk });
	const second = makeRooms(root);
	t.after(() => second.close());
	let now = first;
	const room = await first.open("p");
	const right = textOf(room.host);
	assert.match(right, /"id":"c0-2"/);
	const files = async () => (await readdir(`${root}/p`)).filter((name) => !name.startsWith("lock")).sort();
	const before = await files();
	const looks = makeSeat(first, "p", "looks", { link: directLink(() => now, "p") });
	await joinAll([looks]);
	leaveAll([looks]);
	assert.deepEqual(await room.flush(), { ok: true, last: 0 });
	assert.deepEqual([room.repaired, room.saves, room.unsaved], [true, 0, false]);
	// Closed without a step, and opened again: still the file as it was.
	await room.close();
	assert.equal(await fileText(root, "p"), twins);
	assert.deepEqual(await files(), before);
	const again = await first.open("p");
	assert.equal(textOf(again.host), right);

	// The first step can't be written: neither is the text, and the step waits with its writer.
	const a = makeSeat(first, "p", "tab", { link: directLink(() => now, "p") });
	await joinAll([a]);
	disk.state.full = true;
	a.run("Name", [rename("c0-2", "second")]);
	await until(() => again.trouble, "the trouble");
	assert.equal(await fileText(root, "p"), twins);
	// The disk works again: the text that was put right is stored, and the step after it. The server stops there.
	disk.state.full = false;
	await allSettled(again, [a]);
	const stored = await fileText(root, "p");
	assert.equal(stored, right);
	assert.deepEqual([again.repaired, again.saves], [false, 1]);
	disk.state.dead = true;
	now = second;
	await first.close();

	// The next server plays the step on the stored text as it is: nothing is put right again.
	const room2 = await second.open("p");
	assert.equal(room2.repaired, false);
	assert.equal(room2.delivered, 1);
	assert.match(textOf(room2.host), /"second"/);
	await allSettled(room2, [a], "the tab at the second server");
	assert.equal(textOf(a.host), textOf(room2.host));

	// A file that needs nothing is not stored when it opens.
	await newProject(root, "q", makeProject(3));
	const plain = await second.open("q");
	assert.equal(plain.saves, 0);
	leaveAll([a]);
});

test("the steps of the log before this one, from the last on that went out as it was proposed", async () => {
	const root = await tempRoot();
	const encoder = new TextEncoder();
	const stepOf = (writer, seq, base) => ({ k: "step", body: encoder.encode(JSON.stringify({ writer, seq, base, edits: [] })) });
	const after = async (name, records, last) => {
		await storeProject(`${root}/${name}`, encoder.encode("{}"));
		const store = new Store(`${root}/${name}`);
		await store.open();
		await store.append(records);
		await store.save(encoder.encode('{"a":1}'), { last, answered: [] });
		const earlier = (await store.earlier()).map(({ number }) => number);
		await store.close();
		return earlier;
	};
	assert.deepEqual(await after("alone", [stepOf("a", 1, 0), stepOf("a", 2, 0), stepOf("b", 1, 2)], 3), [1, 2, 3]);
	// Nobody had told "a" of the step of "b" when it made its second.
	assert.deepEqual(await after("blind", [stepOf("a", 1, 0), stepOf("b", 1, 1), stepOf("a", 2, 1), stepOf("a", 3, 3), stepOf("b", 2, 4)], 5), [4, 5]);
	assert.deepEqual(await after("refused", [stepOf("a", 1, 0), stepOf("b", 1, 0)], 1), []);
});
