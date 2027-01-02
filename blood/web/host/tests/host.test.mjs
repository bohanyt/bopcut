// node --test blood/web/host/tests/        (CORE_WASM=path/to/core-check.wasm for the real module)
import assert from "node:assert/strict";
import { test } from "node:test";
import { whoOf, whoSent } from "../host.js";
import { toBloodTest } from "../crash.js";
import { keep, newestOf, putBack, take, withoutThose } from "../keep.js";
import { decode, encodeCall, toBytes, toText } from "../message.js";
import { Module } from "../module.js";
import { makeProject, random, rename } from "./made-up.mjs";
import { audit, BYTES, loadAgain, makeHost, makeRoom, passOn, REAL, send, startModule, textOf, trapNext } from "./setup.mjs";

const name = (text, id) =>
	JSON.parse(text).scenes[0].tracks.main.elements.find((c) => c.id === id).name;

test("a project opens, changes, undoes and saves alone", () => {
	const host = makeHost();
	const text = makeProject(3);
	const opened = host.open(text, { as: "alone" });
	assert.equal(opened.ok, true);
	assert.equal(textOf(host), text, "nothing changed: the same bytes");
	const did = host.run("Rename", [rename("c1", "B")]);
	assert.equal(did.ok, true);
	assert.equal(did.seq, 1);
	assert.equal(did.undo, "Rename");
	assert.equal(name(textOf(host), "c1"), "B");
	const no = host.run("Rename", [rename("nobody", "B")]);
	assert.equal(no.ok, false);
	assert.equal(no.kind, "refused");
	assert.match(no.why, /nobody/);
	assert.equal(host.undo().ok, true);
	assert.equal(textOf(host), text);
	assert.equal(host.redo().redo, undefined);
	assert.equal(name(textOf(host), "c1"), "B");
	assert.equal(host.close().ok, true);
	assert.equal(host.run("Rename", [rename("c1", "C")]).kind, "closed");
});

test("a damaged or too new file gives its reason, not a trap", () => {
	const host = makeHost();
	const good = makeProject(2);
	const cases = [
		["{", /./],
		["", /./],
		[good.slice(0, good.length - 9), /./],
		[good.replace('"version":31', '"version":99'), /newer version of the editor \(format 99/],
		[good.replace('"version":31', '"version":7'), /older version/],
		[new Uint8Array([123, 255, 254, 125]), /./],
		["[1,2,3]", /./],
	];
	for (const [text, why] of cases) {
		const opened = host.open(text, { as: "alone" });
		assert.equal(opened.ok, false);
		assert.equal(opened.kind, "damage");
		assert.match(opened.why, why);
	}
	assert.equal(host.traps, 0);
	assert.equal(host.open(good, { as: "alone" }).ok, true, "and a good file still opens");
});

test("a file that does not open leaves the open project, its history and its unsent steps as they were", async () => {
	const room = makeRoom(makeProject(4), ["tab"]);
	const [tab] = room.writers;
	send(room, tab, tab.run("Sent", [rename("c0", "sent")], "forced"));
	assert.equal(tab.run("Waits", [rename("c1", "waits")], "forced").send.length, 1);
	const before = textOf(tab);
	const calls = tab.journal.calls.length;
	const good = makeProject(2);
	// A damaged file, one of a newer editor, and a call that is wrong: each says why, and the project stays.
	for (const [text, options, kind] of [
		["{", { as: "writer", writer: "tab" }, "damage"],
		[good.replace('"version":31', '"version":99'), { as: "alone" }, "damage"],
		[good, { as: "writer" }, "call"],
	]) {
		const not = tab.open(text, options);
		assert.equal(not.ok, false);
		assert.equal(not.kind, kind);
		assert.equal(not.stays, true);
		assert.equal(tab.role, "writer");
		assert.equal(textOf(tab), before, "the project is the one that was open");
		assert.equal(tab.pending.size, 1, "the step that was not sent still waits");
		assert.equal(tab.journal.calls.length, calls);
		assert.equal(tab.state().undo, "Waits");
	}
	// A file the module stops on: the journal is played into a new module.
	trapNext(tab, 0);
	const trapped = tab.open(good, { as: "writer", writer: "tab" });
	assert.equal(trapped.kind, "trap");
	assert.equal(trapped.stays, true);
	assert.equal(tab.broken, null);
	assert.equal(textOf(tab), before);
	assert.equal(tab.pending.size, 1);
	// It goes on: the step is sent, undo takes back what was done before, and the log agrees.
	for (const step of tab.pending.values()) passOn(room, tab, step);
	assert.equal(tab.undo("forced").ok, true);
	send(room, tab, { send: [...tab.pending.values()] });
	assert.equal(name(audit(room), "c1"), "clip 1");
	// Where a module starts later, the answer has the promise of the project being back.
	const late = makeHost({ start: async () => startModule() });
	await late.ready;
	assert.equal(late.open(makeProject(3), { as: "alone" }).ok, true);
	late.run("One", [rename("c0", "one")]);
	trapNext(late, 0);
	const later = late.open(good, { as: "alone" });
	assert.equal(later.stays, true);
	assert.equal(await later.ready, null, "the journal played");
	assert.equal(name(textOf(late), "c0"), "one");
	// With nothing open before, nothing stays.
	const empty = makeHost();
	const none = empty.open("{", { as: "alone" });
	assert.equal(none.kind, "damage");
	assert.equal(none.stays, undefined);
	assert.equal(empty.role, null);
	// And a file that opens takes the place of the one before, with a journal of its own.
	assert.equal(tab.open(good, { as: "alone" }).ok, true);
	assert.equal(tab.pending.size, 0);
	assert.equal(tab.journal.calls.length, 0);
	assert.equal(textOf(tab), good);
});

test("two hosts and a log exchange steps and end with the same text", () => {
	const room = makeRoom(makeProject(8), ["tab", "agent"]);
	const [tab, agent] = room.writers;
	const pick = random(7);
	let refused = 0;
	agent.onTell = () => {};
	for (let i = 0; i < 300; i++) {
		// Both make a step before either hears of the other's: the tab forced, the agent strict.
		const a = tab.run(`tab ${i}`, [rename(`c${pick.below(8)}`, `tab ${i}`)], "forced");
		const b = agent.run(`agent ${i}`, [rename(`c${pick.below(8)}`, `agent ${i}`)], "strict");
		assert.equal(a.ok && b.ok, true);
		const first = pick.below(2) ? [tab, a, agent, b] : [agent, b, tab, a];
		send(room, first[0], first[1]);
		for (const step of first[3].send)
			if (passOn(room, first[2], step).answer === "refused") refused += 1;
		if (i % 50 === 49) assert.equal(send(room, tab, tab.undo("forced")).ok, true);
	}
	assert.ok(refused > 0, "the agent's strict step met the tab's change at least once");
	assert.ok(room.taken.length > 300);
	const end = audit(room);
	assert.equal(end, textOf(tab));
	assert.equal(tab.pending.size + agent.pending.size, 0);
});

test("a call that traps while it is applied is left out, and only that one", () => {
	const lines = [];
	const crashes = [];
	const host = makeHost({ onTell: (line) => lines.push(line), onCrash: (crash) => crashes.push(crash) });
	const text = makeProject(4);
	host.open(text, { as: "alone" });
	host.run("One", [rename("c0", "one")]);
	host.run("Two", [rename("c1", "two")]);
	for (const when of [0, 1]) {
		trapNext(host, when);
		const trapped = host.run("Three", [rename("c2", "three")]);
		assert.equal(trapped.ok, false);
		assert.equal(trapped.kind, "trap");
		assert.equal(trapped.leftOut, true);
		assert.equal(trapped.tell, '"Three" was left out: the editor failed on it. Nothing else is lost.');
		const now = textOf(host);
		assert.equal(name(now, "c0"), "one");
		assert.equal(name(now, "c1"), "two");
		assert.equal(name(now, "c2"), "clip 2", "the step that trapped is not there");
	}
	assert.equal(host.traps, 2);
	assert.equal(lines.length, 2);
	// The history came back with the project: both steps can be undone, in their order.
	assert.equal(host.state().undo, "Two");
	host.undo();
	host.undo();
	assert.equal(textOf(host), text);
	// And the editor goes on.
	assert.equal(host.run("Four", [rename("c3", "four")]).ok, true);
	const crash = crashes[1];
	assert.equal(crash.crash, 1);
	assert.equal(crash.build, host.build);
	assert.equal(crash.calls.length, 3, "the opening call and the two steps before the trap");
	assert.match(crash.during, /"label":"Three"/);
	assert.ok(crash.trap === null || crash.trap.kind > 0);
});

test("a trap in a step of the log: the writer loads the log's text, and its own steps wait again", () => {
	const room = makeRoom(makeProject(4), ["tab", "agent"]);
	const [tab, agent] = room.writers;
	send(room, tab, tab.run("Before", [rename("c0", "before")], "forced"));
	// The tab has two steps on their way when the agent's step reaches it and traps there.
	const one = tab.run("One", [rename("c1", "one")], "forced");
	const two = tab.run("Two", [rename("c2", "two")], "forced");
	const theirs = agent.run("Theirs", [rename("c3", "theirs")], "strict");
	const taken = room.log.propose(theirs.send[0]);
	room.taken.push(taken.step);
	agent.receive(taken.number, taken.step);
	trapNext(tab, 1);
	const got = tab.receive(taken.number, taken.step);
	assert.equal(got.kind, "lost");
	assert.equal(got.tell, "The editor loads the project again.");
	// Its own text is still whole, without the step of the log.
	assert.equal(name(textOf(tab), "c2"), "two");
	assert.equal(name(textOf(tab), "c3"), "clip 3");
	loadAgain(room, tab);
	assert.equal(one.send.length + two.send.length, 2);
	const end = audit(room);
	assert.equal(name(end, "c1"), "one");
	assert.equal(name(end, "c2"), "two");
	assert.equal(name(end, "c3"), "theirs");
	// The history went along: the last own step can be undone.
	assert.equal(tab.state().undo, "Two");
	send(room, tab, tab.undo("strict"));
	assert.equal(name(audit(room), "c2"), "clip 2");
});

test("a step that traps in the log is answered bad, and its writer goes on", () => {
	const room = makeRoom(makeProject(3), ["tab", "agent"]);
	const [tab, agent] = room.writers;
	send(room, agent, agent.run("Kept", [rename("c0", "kept")]));
	const bad = tab.run("Bad", [rename("c1", "bad")], "forced");
	trapNext(room.log, 1);
	const answer = passOn(room, tab, bad.send[0]);
	assert.equal(answer.answer, "bad");
	assert.equal(answer.why, "this step made the editor fail and was left out");
	assert.equal(room.log.traps, 1);
	// The log lost nothing it took before, the writer took its step back, and its next one is taken.
	assert.equal(name(textOf(room.log), "c0"), "kept");
	assert.equal(name(textOf(tab), "c1"), "clip 1");
	assert.equal(send(room, tab, tab.run("Next", [rename("c2", "next")], "forced")).ok, true);
	assert.equal(name(audit(room), "c2"), "next");
	assert.equal(room.log.propose(bad.send[0]).answer, "known");
});

test("a trap in a read, or outside the calls, leaves out nothing", () => {
	const lines = [];
	const host = makeHost({ onTell: (line) => lines.push(line) });
	host.open(makeProject(3), { as: "alone" });
	host.run("One", [rename("c0", "one")]);
	const before = textOf(host);
	trapNext(host, 0);
	const read = host.save();
	assert.equal(read.kind, "trap");
	assert.equal(read.leftOut, false);
	assert.equal(textOf(host), before);
	// As when the drawing of an interface module trapped: the module is dead, nothing was being applied.
	host.module.dead = true;
	const again = host.recover(Error("unreachable"));
	assert.equal(again.leftOut, false);
	assert.equal(textOf(host), before);
	assert.deepEqual(lines, ["The editor started again. Nothing is lost.", "The editor started again. Nothing is lost."]);
	assert.equal(host.lastCrash.during, null);
});

test("where a module can't start at once, the host is busy until it is there, also after a trap", async () => {
	// A page's main thread may refuse to start a large module at once.
	const host = makeHost({ start: async () => startModule() });
	const text = makeProject(3);
	assert.equal(host.open(text, { as: "alone" }).kind, "busy");
	await host.ready;
	assert.equal(host.open(text, { as: "alone" }).ok, true);
	host.run("One", [rename("c0", "one")]);
	trapNext(host, 1);
	const trapped = host.run("Trapped", [rename("c1", "trapped")]);
	assert.equal(trapped.leftOut, true);
	assert.equal(host.run("Meanwhile", [rename("c2", "meanwhile")]).kind, "busy");
	assert.equal(await trapped.ready, null, "the journal played");
	const now = textOf(host);
	assert.equal(name(now, "c0"), "one");
	assert.equal(name(now, "c1"), "clip 1");
	assert.equal(host.run("After", [rename("c2", "after")]).ok, true);
});

test("closing while the module starts again after a trap answers busy and keeps the unsent steps", async () => {
	const host = makeHost({ start: async () => startModule() });
	const text = makeProject(3);
	await host.ready;
	assert.equal(host.open(text, { as: "writer", writer: "tab" }).ok, true);
	assert.equal(host.run("One", [rename("c0", "one")], "forced").send.length, 1);
	trapNext(host, 1);
	const trapped = host.run("Trapped", [rename("c1", "trapped")], "forced");
	assert.equal(trapped.leftOut, true);
	const calls = host.journal.calls.length;
	const closed = host.close();
	assert.equal(closed.kind, "busy");
	assert.equal(host.pending.size, 1, "the step that was not sent is still there");
	assert.equal(host.journal.calls.length, calls, "and so is the journal that is being played");
	assert.equal(host.role, "writer");
	assert.equal(await trapped.ready, null, "the journal played");
	assert.equal(name(textOf(host), "c0"), "one");
	assert.equal(host.pending.size, 1);
	assert.equal(host.close().ok, true, "when the module is there, the project closes");
	assert.equal(host.pending.size, 0);
});

test("calls the module made itself are kept as the host's own: in the journal, and their steps are sent", () => {
	const room = makeRoom(makeProject(3), ["tab"]);
	const [tab] = room.writers;
	// An interface module changes the project from the inside: these calls never pass the host.
	const inside = (name, fields, body) => {
		const call = encodeCall(name, fields, body);
		return [call, tab.module.call(call)];
	};
	const run = (label, edit) => inside("run", { label, mode: "forced" }, JSON.stringify([edit]));
	const one = tab.made(...run("From inside", rename("c0", "inside")));
	assert.equal(one.ok, true);
	assert.equal(one.send.length, 1);
	assert.equal(tab.pending.size, 1);
	assert.equal(tab.next, 2, "the host counts on with the module");
	assert.equal(tab.quiet, false);
	// Several at once, as a module lists them: lengths, a line break, the bytes.
	const pairs = [run("Two", rename("c1", "two")), inside("state"), run("Nobody", rename("nobody", "x"))];
	const lengths = new TextEncoder().encode(`${JSON.stringify(pairs.map(([call, answer]) => [call.length, answer.length]))}\n`);
	const list = new Uint8Array(lengths.length + pairs.flat().reduce((sum, part) => sum + part.length, 0));
	list.set(lengths);
	let at = lengths.length;
	for (const part of pairs.flat()) {
		list.set(part, at);
		at += part.length;
	}
	const calls = tab.journal.calls.length;
	const answers = tab.madeList(list);
	assert.equal(answers.length, 3);
	assert.equal(answers[0].send.length, 1);
	assert.equal(answers[1].ok, true);
	assert.equal(answers[1].send, undefined, "a read is not kept");
	assert.equal(answers[2].kind, "refused");
	assert.equal(tab.journal.calls.length, calls + 2, "a refused call is kept as the host keeps its own, a read is not");
	assert.equal(tab.madeList("no list")[0].kind, "call");
	assert.equal(tab.madeList("[[5,5]]\nabc")[0].kind, "call", "a list that ends early");
	// The module stops: the journal gives the project back with what was made inside.
	trapNext(tab, 0);
	assert.equal(tab.state().leftOut, false);
	assert.equal(name(textOf(tab), "c0"), "inside");
	assert.equal(name(textOf(tab), "c1"), "two");
	assert.equal(tab.state().undo, "Two");
	send(room, tab, { send: [...tab.pending.values()] });
	const end = audit(room);
	assert.equal(name(end, "c0"), "inside");
	assert.equal(name(end, "c1"), "two");
});

test("a drag is one `again` in the journal, and a trap in the drag keeps the drag", () => {
	const room = makeRoom(makeProject(3), ["tab"]);
	const [tab] = room.writers;
	tab.begin("Drag", "forced");
	const before = tab.journal.calls.length;
	for (let i = 0; i < 50; i++) assert.equal(tab.again([rename("c0", `at ${i}`)]).ok, true);
	assert.equal(tab.journal.calls.length, before + 1);
	trapNext(tab, 1);
	const trapped = tab.again([rename("c0", "trapped")]);
	assert.equal(trapped.leftOut, true);
	assert.equal(trapped.tell, '"Drag" was left out: the editor failed on it. Nothing else is lost.');
	assert.equal(name(textOf(tab), "c0"), "at 49", "the drag is where it was before the move that trapped");
	assert.equal(tab.state().open, true);
	tab.again([rename("c0", "dropped here")]);
	const ended = send(room, tab, tab.end());
	assert.equal(ended.send.length, 1, "the drag is sent as one step");
	assert.equal(name(audit(room), "c0"), "dropped here");
});

test("a checkpoint cuts the journal, and the history survives a trap after it", () => {
	const room = makeRoom(makeProject(3), ["tab"], { checkpointAfter: 0 });
	const [tab] = room.writers;
	for (let i = 0; i < 20; i++) send(room, tab, tab.run(`Step ${i}`, [rename("c0", `name ${i}`)], "forced"));
	const waiting = tab.run("Waits", [rename("c1", "waits")], "forced");
	assert.equal(tab.checkpoint(), false, "not while a step waits for the log");
	send(room, tab, waiting);
	const long = tab.journal.bytes;
	assert.equal(tab.checkpoint(), true);
	assert.equal(tab.journal.calls.length, 0);
	assert.ok(tab.journal.bytes < long);
	trapNext(tab, 0);
	assert.equal(tab.run("Trapped", [rename("c2", "trapped")], "forced").leftOut, true);
	assert.equal(tab.state().undo, "Waits");
	send(room, tab, tab.undo("strict"));
	send(room, tab, tab.undo("strict"));
	const end = audit(room);
	assert.equal(name(end, "c1"), "clip 1");
	assert.equal(name(end, "c0"), "name 18");
});

test("the journal cuts itself when nothing waits for the log", () => {
	const room = makeRoom(makeProject(3), ["tab"], { checkpointAfter: 10 });
	const [tab] = room.writers;
	for (let i = 0; i < 100; i++) send(room, tab, tab.run(`Step ${i}`, [rename("c0", `name ${i}`)], "forced"));
	assert.ok(tab.journal.calls.length < 12, `${tab.journal.calls.length} calls kept`);
	trapNext(tab, 1);
	tab.run("Trapped", [rename("c2", "trapped")], "forced");
	assert.equal(name(audit(room), "c0"), "name 99");
});

test("the log's journal shrinks with every stored save, by number", () => {
	const room = makeRoom(makeProject(3), ["tab", "agent"]);
	const [tab, agent] = room.writers;
	for (let i = 0; i < 10; i++) send(room, tab, tab.run(`Step ${i}`, [rename("c0", `name ${i}`)], "forced"));
	const save = room.log.save();
	assert.equal(save.last, 10);
	// Two more steps come in while the text is being stored.
	send(room, agent, agent.run("Late", [rename("c1", "late")]));
	send(room, tab, tab.run("Later", [rename("c2", "later")], "forced"));
	assert.equal(room.log.journal.calls.length, 12);
	assert.equal(room.log.saved(save).ok, true);
	assert.equal(room.log.journal.calls.length, 2, "only the steps the stored text doesn't hold");
	const since = room.log.since(10);
	assert.equal(since.first, 10);
	assert.deepEqual(since.steps.map((s) => s.number), [11, 12]);
	trapNext(room.log, 0);
	room.log.save();
	assert.equal(room.log.traps, 1);
	audit(room);
	// A step that was answered before the save is still known after the trap.
	assert.equal(room.log.propose(room.taken[3]).answer, "known");
	assert.equal(room.log.propose(room.taken[11]).number, 12);
});

test("unanswered steps are kept while the page loads again, and sent again", () => {
	const room = makeRoom(makeProject(4), ["tab", "agent"]);
	const [tab, agent] = room.writers;
	send(room, tab, tab.run("Sent", [rename("c0", "sent")], "forced"));
	tab.run("One", [rename("c1", "one")], "forced");
	tab.run("Two", [rename("c2", "two")], "forced");
	const stored = new Map();
	const storage = {
		getItem: (key) => stored.get(key) ?? null,
		setItem: (key, value) => void stored.set(key, value),
		removeItem: (key) => void stored.delete(key),
	};
	assert.equal(keep(storage, "p", tab), true);
	tab.dispose();
	assert.equal(tab.run("Gone", [rename("c0", "gone")]).kind, "broken");
	room.writers.shift();
	send(room, agent, agent.run("Meanwhile", [rename("c3", "meanwhile")]));
	// The new page: another host, the log's text, and what was kept.
	const page = makeHost();
	room.writers.unshift(page);
	const kept = take(storage, "p");
	assert.equal(take(storage, "p"), null, "it is taken once");
	const save = room.log.save();
	const opened = page.open(save.text, { as: "writer", writer: kept.writer, seen: save.last, next: kept.next, history: kept.history });
	assert.equal(opened.ok, true);
	const again = page.takeUp(kept.steps, save.answered.find(([who]) => who === "tab")[1]);
	assert.equal(again.send.length, 2);
	assert.equal(again.waiting, 2);
	assert.equal(name(textOf(page), "c2"), "two");
	for (const step of again.send) passOn(room, page, step);
	// Sending one twice does no harm.
	assert.equal(room.log.propose(again.send[0]).answer, "known");
	const end = audit(room);
	assert.equal(name(end, "c1"), "one");
	assert.equal(name(end, "c3"), "meanwhile");
	assert.equal(page.state().undo, "Two");
});

test("a module that somebody else started and opened is not started again, and not closed", () => {
	const counts = { started: 0, opened: 0, closed: 0 };
	const exports = {
		memory: { buffer: new ArrayBuffer(65536) },
		__wasm_call_ctors: () => void (counts.started += 1),
		core_open: () => {
			counts.opened += 1;
			return 5;
		},
		core_close: () => void (counts.closed += 1),
	};
	// An interface module holds the session in its window: the page started it and hands on the handle.
	const lent = new Module({ exports }, { handle: 7 });
	assert.deepEqual(counts, { started: 0, opened: 0, closed: 0 });
	assert.equal(lent.handle, 7);
	lent.close();
	assert.equal(counts.closed, 0, "who opened the session closes it");
	const own = new Module({ exports });
	assert.deepEqual(counts, { started: 1, opened: 1, closed: 0 });
	assert.equal(own.handle, 5);
	own.close();
	assert.equal(counts.closed, 1);
});

test("bytes pass as they are", () => {
	const host = makeHost();
	const bytes = Uint8Array.from({ length: 300 }, (_, i) => i % 256);
	const { head, body } = decode(host.module.call(bytes, BYTES));
	assert.equal(head.ok, true);
	assert.equal(head.bytes, 300);
	assert.deepEqual(body, bytes);
});

test("a call of a newer format, or one nobody knows, gets its reason", () => {
	const host = makeHost();
	const ask = (line) => decode(host.module.call(new TextEncoder().encode(line))).head;
	assert.match(ask('{"v":2,"do":"save"}').why, /newer version of the editor \(format 2, up to 1/);
	assert.equal(ask('{"v":1,"do":"fly"}').kind, "call");
	assert.equal(ask("not json").kind, "call");
	assert.equal(ask('{"v":1,"do":"save"}').kind, "closed");
	assert.equal(decode(encodeCall("save")).head.do, "save");
	assert.equal(decode(new TextEncoder().encode('{"v":9,"ok":true}\n')).head.kind, "call");
});

test("a crash file becomes a test for the VM", () => {
	const host = makeHost();
	host.open(makeProject(2), { as: "alone" });
	host.run('A "#quote', [rename("c0", 'with "# and "## inside')]);
	trapNext(host, 1);
	host.run("Trapped", [rename("c1", "x")]);
	const source = toBloodTest(JSON.parse(JSON.stringify(host.lastCrash)));
	assert.match(source, /^namespace core$/m);
	assert.match(source, /let said = s\.ask\(r#+"\{"v":1,"do":"run","label":"Trapped"/);
	assert.match(source, /r###"\{"v":1,"do":"run","label":"A \\"#quote/);
	assert.equal(source.split("\n").filter((line) => line.startsWith("        r#")).length, 2);
});

test("closing and opening 40 times leaks nothing", () => {
	const host = makeHost();
	const text = makeProject(REAL ? 2000 : 50);
	const sizes = [];
	for (let round = 0; round < 40; round++) {
		assert.equal(host.open(text, { as: "writer", writer: "tab" }).ok, true);
		for (let i = 0; i < 30; i++) host.run(`Step ${i}`, [rename(`c${i}`, `round ${round}`)], "forced");
		for (let i = 0; i < 30; i++) host.undo("forced");
		assert.equal(textOf(host), text);
		host.close();
		assert.equal(host.journal.all().length, 0);
		assert.equal(host.pending.size, 0);
		sizes.push(host.module.memoryBytes);
	}
	assert.equal(host.traps, 0);
	console.log(`memory after rounds 1, 2, 3, 10 and 40: ${[0, 1, 2, 9, 39].map((i) => (sizes[i] / 1048576).toFixed(1)).join(", ")} MB`);
	assert.equal(sizes[39], sizes[9], `memory after each round: ${sizes.map((s) => (s / 1048576).toFixed(1)).join(" ")}`);
});

test(
	"a message of a feature package: a read is not kept, a change is a step that comes back after a trap",
	{ skip: !REAL && "needs the real module: set CORE_WASM" },
	() => {
		const host = makeHost();
		const text = makeProject(3);
		assert.equal(host.open(text, { as: "writer", writer: "tab" }).ok, true);
		const kept = host.journal.calls.length;
		const read = host.message("example.where", { clip: "c1" });
		assert.equal(read.ok, true);
		assert.equal(read.same, true);
		assert.equal(read.got.clip, "c1");
		assert.equal(host.journal.calls.length, kept, "a read is not in the journal");
		const no = host.message("example.nudge", { clip: "nobody", by: 4000 });
		assert.equal(no.kind, "refused");
		assert.match(no.why, /Send one of: c0, c1, c2/);
		assert.equal(host.journal.calls.length, kept, "a refusal of the package is not in the journal");
		const did = host.message("example.nudge", { clip: "c1", by: 4000 });
		assert.equal(did.ok, true);
		assert.equal(did.seq, 1);
		assert.equal(did.send.length, 1);
		assert.equal(host.journal.calls.length, kept + 1);
		const moved = textOf(host);
		assert.notEqual(moved, text);
		// A trap in a read: the module starts again from the journal, with the step in it.
		trapNext(host, 0);
		assert.equal(host.state().kind, "trap");
		assert.equal(textOf(host), moved);
		assert.equal(host.message("example.where", { clip: "c1" }).got.start, did.got.start);
		assert.equal(host.undo().ok, true);
		assert.equal(textOf(host), text);
		assert.equal(host.message("fly").kind, "call");
		assert.equal(host.message("example.nudge", { clip: "c1", do: "x" }).kind, "call");
	},
);

test("what is kept of a history has a limit, and makes room for itself where nothing is lost", () => {
	const one = (n) => ({ id: `a#${n}`, label: "x", at: n, edits: [{ do: "setName", name: "y".repeat(100) }], back: [] });
	const many = (from, to) => Array.from({ length: to - from }, (_, i) => one(from + i));
	const history = JSON.stringify({ v: 1, done: many(0, 200), undone: many(200, 300) });
	assert.equal(newestOf(history), history);
	const cut = newestOf(history, 10000);
	assert.ok(cut.length < 10200, `${cut.length} letters`);
	const { done, undone } = JSON.parse(cut);
	assert.ok(done.length > undone.length && undone.length > 5);
	assert.deepEqual([done.at(-1).id, undone.at(-1).id], ["a#199", "a#299"]);
	// Steps that others may stand before in the log go, and those they did again.
	const step = (seq, more) => JSON.stringify({ v: 1, writer: "a", seq, ...more, edits: [], back: [] });
	const left = JSON.parse(withoutThose(history, [step(7), step(8, { redo: "a#3" }), step(9, { undo: "a#4" }), step(50)], 9));
	assert.deepEqual([3, 4, 7, 8, 9, 50].filter((n) => !left.done.some(({ id }) => id === `a#${n}`)), [3, 7]);

	// A browser with little room: the project of another time goes, one with steps to send stays.
	const stored = new Map();
	const storage = {
		get length() {
			return stored.size;
		},
		key: (i) => [...stored.keys()][i] ?? null,
		getItem: (key) => stored.get(key) ?? null,
		removeItem: (key) => void stored.delete(key),
		setItem(key, value) {
			const others = [...stored].reduce((sum, [name, text]) => sum + (name === key ? 0 : text.length), 0);
			if (others + value.length > 400) throw Error("full");
			stored.set(key, value);
		},
	};
	const of = (steps) => ({ v: 1, writer: "a", steps, history: "h".repeat(100) });
	storage.setItem("editor.place.x", "here");
	assert.equal(putBack(storage, "old", of([])), true);
	assert.equal(putBack(storage, "owes", of(["step"])), true);
	assert.equal(putBack(storage, "now", of([])), true);
	assert.deepEqual([...stored.keys()], ["editor.place.x", "editor.unanswered.owes", "editor.unanswered.now"]);
	// The lists of what an agent changed go too before a history does, those of other projects first.
	for (const name of ["editor.unanswered.owes", "editor.unanswered.now"]) storage.removeItem(name);
	storage.setItem("editor.ai-changes.other", "a list".repeat(20));
	storage.setItem("editor.ai-changes.now", "a list".repeat(12));
	assert.equal(putBack(storage, "now", { ...of([]), history: "h".repeat(200) }), true);
	assert.deepEqual([...stored.keys()], ["editor.place.x", "editor.ai-changes.now", "editor.unanswered.now"]);
	storage.removeItem("editor.unanswered.now");
	assert.equal(putBack(storage, "now", { ...of([]), history: "h".repeat(320) }), true);
	assert.deepEqual([...stored.keys()], ["editor.place.x", "editor.unanswered.now"]);
	// Where a browser lets a page keep nothing there is no storage at all.
	assert.equal(putBack(null, "now", of([])), false);
	assert.equal(take(null, "now"), null);
});

test("whose step it is, is read from its first words, as from all of it", () => {
	const { log, writers } = makeRoom(makeProject(3), ["tab \"1\" \\ ü"]);
	const [step] = writers[0].run("Rename", [rename("c1", "B".repeat(2000))]).send;
	const { step: taken } = log.propose(step);
	for (const one of [step, taken]) {
		assert.deepEqual(whoSent(one), { writer: 'tab "1" \\ ü', seq: 1 });
		assert.deepEqual(whoSent(one), whoOf(one));
		// Nothing after its beginning is needed.
		assert.deepEqual(whoSent(toText(one).slice(0, 200)), whoOf(one));
	}
	// One that is written another way is read as a whole, and what is no step has nobody.
	assert.deepEqual(whoSent(toBytes('{ "seq": 4, "writer": "b" }')), { writer: "b", seq: 4 });
	assert.equal(whoSent(toBytes('{"v":1,"writer":"b"')), null);
});
