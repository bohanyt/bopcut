// What people do is held in memory, and given to the package that learns from how they correct agents (people.js):
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/people.test.mjs
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { Agents } from "../agents.js";
import { Outside } from "../outside.js";
import { isAgent, People } from "../people.js";
import { preferencesIn, takePreferences } from "../takeover.js";
import { loadWants } from "../wants.js";
import { makeHost, makeRooms, makeSeat, newProject, REAL, tempRoot, textOf, until } from "./setup.mjs";

const TIME = { timeout: 60000, skip: REAL ? false : "needs the real module: set CORE_WASM" };
const bytes = (text) => new TextEncoder().encode(text);

test("the latest steps of people are held, up to a number and a size, and forgotten when they are taken", () => {
	const people = new People({ most: 3, bytes: 20 });
	for (const writer of ["agent", "agent-page", "agent-mcp1"]) people.add("film", writer, bytes("{}"));
	assert.deepEqual([people.has("film"), people.take("film"), isAgent("agents"), isAgent("tab-1")], [false, "", false, false]);
	for (const step of ["one", "two", "three", "four"]) people.add("film", "tab-1", bytes(step));
	people.add("other", "tab-1", bytes("x"));
	assert.deepEqual(people.projects, ["film", "other"]);
	assert.equal(people.take("film"), "two\nthree\nfour");
	assert.equal(people.take("film"), "");
	for (const step of ["a".repeat(10), "b".repeat(8), "c".repeat(9)]) people.add("film", "tab-1", bytes(step));
	assert.equal(people.take("film"), `${"b".repeat(8)}\n${"c".repeat(9)}`);
	// One that is too large alone is not held.
	people.add("film", "tab-1", bytes("d".repeat(30)));
	assert.equal(people.take("film"), "");
	assert.equal(people.take("other"), "x");
});

/** A module in which the package is only this: it notes what it gets, and counts the steps in its library. */
function learning(calls, rules = () => "") {
	const host = makeHost();
	const message = host.message.bind(host);
	host.message = (name, fields, body, ...rest) => {
		if (!name.startsWith("habits.")) return message(name, fields, body, ...rest);
		calls.push({ name, fields, body });
		const got = {};
		if (name === "habits.gather") got.library = { steps: (fields.library.steps ?? 0) + body.split("\n").length };
		if (name === "habits.take_over") got.library = { ...fields.library, rules: [...(fields.library.rules ?? []), ...body.split("\n")] };
		return { ok: true, seq: null, got, text: bytes(name === "habits.start" ? rules() : "") };
	};
	return host;
}

test("a package learns from what people did before an agent goes on, before it is asked, and before the project closes", TIME, async (t) => {
	const root = await tempRoot(t);
	const rooms = makeRooms(root, { closeAfter: 20 });
	const wants = loadWants();
	wants.add("habits", "gather, list, start: library\ngather: now");
	const outside = new Outside({ root });
	const calls = [];
	let rules = "";
	const agents = new Agents({ rooms, wants, outside, makeHost: () => learning(calls, () => rules), idleAfter: 0, draftLasts: 0 });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const gathered = () => calls.filter(({ name }) => name === "habits.gather");
	const names = () => calls.splice(0).map(({ name }) => name);
	const ask = async (...ops) => {
		const got = await agents.tool("do", { project: "film", ops });
		return got.text ?? got.why;
	};
	await agents.tool("do", { ops: [{ do: "new", name: "Film" }, { do: "place", media: "recording", duration: 20, length: 3600, id: "take" }] });
	assert.deepEqual(names(), [], "nobody did anything yet");
	const person = async (project, to) => {
		const seat = makeSeat(rooms, project, "tab-1");
		await seat.join();
		seat.run("Rename", [{ do: "setClip", scene: "s", id: "take", set: "name", to }]);
		await seat.settled();
		return seat;
	};
	const tab = await person("film", "Rain");
	await ask({ do: "split", clip: "take", at: 5 });
	const [{ fields, body }] = gathered();
	const step = JSON.parse(body);
	assert.deepEqual([step.writer, step.edits[0].to, step.back[0].set], ["tab-1", "Rain", "name"]);
	assert.deepEqual([fields.library, typeof fields.now], [{}, "string"]);
	assert.deepEqual(outside.library("habits"), { steps: 1 });
	names();
	// Known once, and what agents did is not among it.
	await ask({ do: "undo" });
	assert.deepEqual(names(), []);
	// Asked for what it knows, it knows the latest. Nobody but the server hands it steps.
	tab.run("Rename", [{ do: "setClip", scene: "s", id: "take", set: "name", to: "Harbour" }]);
	await tab.settled();
	const { fields: given } = await agents.givenTo("film", "habits.list", { library: { steps: 99 } });
	assert.deepEqual([names(), given.library], [["habits.gather"], { steps: 2 }]);
	assert.match(await ask({ do: "habits.gather" }), /Only the server does that/);
	assert.match(await ask({ do: "habits.take_over" }), /Only the server does that/);
	names();
	// An agent hears the rules with the first look at a project, and only then.
	assert.match((await agents.tool("read", { project: "film" }, "quiet")).text, /^project film\n(?!\n)/);
	rules = "Keep every joke whole.\n";
	assert.match((await agents.tool("read", { project: "film" }, "first")).text, /^project film\nKeep every joke whole\.\n\n./);
	assert.doesNotMatch((await agents.tool("read", { project: "film" }, "first")).text, /joke/);
	assert.doesNotMatch((await agents.tool("check", { project: "film" }, "second")).text, /joke/);
	assert.deepEqual(names(), ["habits.start", "habits.start"]);
	// Before a project closes, at a seat that is gone after it.
	const other = JSON.parse(textOf(tab.host));
	other.metadata.id = "other";
	await newProject(root, "other", JSON.stringify(other));
	const seats = agents.size;
	const second = await person("other", "Boat");
	second.leave();
	await until(() => gathered().length === 1, "the package to learn before the project closes");
	assert.match(gathered()[0].body, /"Boat"/);
	await until(() => agents.size === seats, "its seat to be gone");
	// And before the server ends.
	tab.run("Rename", [{ do: "setClip", scene: "s", id: "take", set: "name", to: "Night" }]);
	await tab.settled();
	await agents.finish();
	assert.match(gathered()[1].body, /"Night"/);
	assert.deepEqual(outside.library("habits"), { steps: 4 });
	tab.leave();
});

test("what a person wrote for the agents of the editor before this one is taken over once", TIME, async (t) => {
	const data = await tempRoot(t);
	const [more, root] = [await tempRoot(t), await tempRoot(t)];
	assert.deepEqual(await preferencesIn(data, [more]), []);
	await writeFile(`${data}/PREFERENCES.md`, "\uFEFF# Cuts\n- Keep every joke whole.\n");
	await mkdir(`${data}/workspace`);
	await writeFile(`${data}/workspace/PREFERENCES.md`, "# Cuts\n- Keep every joke whole.");
	await writeFile(`${more}/PREFERENCES.md`, "No music under talk.");
	await writeFile(`${more}/large.md`, "x".repeat(300000));
	const texts = await preferencesIn(data, [more, `${more}/PREFERENCES.md`, `${more}/large.md`, `${more}/nothing.md`]);
	assert.deepEqual(texts.map(({ text }) => text), ["# Cuts\n- Keep every joke whole.", "No music under talk."]);
	const calls = [];
	const outside = new Outside({ root });
	const said = await takePreferences(texts, { makeHost: () => learning(calls), outside });
	assert.deepEqual(said.map(({ why }) => why), [undefined, undefined]);
	assert.deepEqual(calls.map(({ name }) => name), ["habits.take_over", "habits.take_over"]);
	assert.deepEqual(outside.library("habits"), { rules: ["# Cuts", "- Keep every joke whole.", "No music under talk."] });
});
