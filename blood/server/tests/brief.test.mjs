// The brief of a project: its rules, over HTTP, and by an agent.
import assert from "node:assert/strict";
import { test } from "node:test";
import { briefHandler } from "../brief-http.js";
import { addedBy, cleaned, MOST_SOURCES, savedBy } from "../brief.js";
import { Agents, Outside, serve } from "../server.js";
import { makeRooms, tempRoot } from "./setup.mjs";

const link = (id, more = {}) => ({ id, kind: "link", value: `https://example.com/${id}`, ...more });

test("a page keeps the person's list, and what an agent added after it looked stays", () => {
	const first = savedBy(cleaned(null), { goal: "Part 3", sources: [link("a"), link("b")], base: 0, began: "" }).brief;
	assert.deepEqual(first.sources.map(({ id, by }) => [id, by]), [["a", "person"], ["b", "person"]]);
	const { brief: more, added } = addedBy(first, [{ kind: "note", value: " Why now? " }, { kind: "picture", value: "x" }]);
	assert.equal(added, 1);
	// The page has not seen the note: it takes "a" out and keeps the rest.
	const after = savedBy(more, { goal: "Part 3", sources: [link("b")], base: first.updated, began: "Part 3" }).brief;
	assert.deepEqual(after.sources.map(({ value, by }) => [value, by]), [["https://example.com/b", "person"], ["Why now?", "agent"]]);
	// It has seen it now, so it can take it out, and nobody becomes another's by being sent back.
	const agents = after.sources[1];
	assert.equal(savedBy(after, { goal: "", sources: [{ ...agents, by: "person" }], base: after.updated, began: "Part 3" }).brief.sources[0].by, "agent");
	assert.equal(savedBy(after, { goal: "", sources: [], base: after.updated, began: "Part 3" }).brief.sources.length, 0);
});

test("a goal that was changed elsewhere stays, and the person is told when theirs differs", () => {
	const stored = cleaned({ goal: "Theirs", sources: [], updated: 5 });
	const save = (goal, began) => {
		const { brief, other } = savedBy(stored, { goal, sources: [], base: 1, began });
		return [brief.goal, other];
	};
	assert.deepEqual(save("Mine", "Before"), ["Theirs", true]);
	assert.deepEqual(save("Before", "Before"), ["Theirs", false]);
	assert.deepEqual(save("Mine", "Theirs"), ["Mine", false]);
	assert.deepEqual(save("Theirs", "Before"), ["Theirs", false]);
});

test("somebody else's goal is theirs until the person writes another", () => {
	const stored = cleaned({ goal: "Theirs", sources: [link("a")], updated: 5, sent: true });
	const save = (goal, more = []) => savedBy(stored, { goal, sources: [...stored.sources, ...more], base: 5, began: "Theirs" }).brief.sent;
	assert.equal(save("Theirs", [link("b")]), true);
	assert.equal(addedBy(stored, [link("b")]).brief.sent, true);
	assert.equal(save("Mine"), undefined);
});

test("a full brief takes nothing more from an agent, and lets the person write and take out", () => {
	const all = Array.from({ length: MOST_SOURCES }, (_, i) => link(`s${i}`));
	const full = savedBy(cleaned(null), { goal: "", sources: all, base: 0, began: "" }).brief;
	assert.throws(() => addedBy(full, [{ kind: "note", value: "x" }]), /room for 200/);
	assert.throws(() => addedBy(cleaned(null), [{ kind: "note", value: "  " }]), /brief\.add/);
	assert.equal(savedBy(full, { goal: "x", sources: full.sources.slice(1), base: full.updated, began: "" }).brief.sources.length, MOST_SOURCES - 1);
	assert.throws(() => savedBy(full, { goal: "", sources: Array.from({ length: 500 }, (_, i) => link(`n${i}`)), base: 0, began: "" }), /full/);
});

test("a page and an agent write to one brief", { skip: process.env.CORE_WASM ? false : "reads the project with the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const rooms = makeRooms(root);
	const agents = new Agents({ rooms, outside: new Outside({ root }) });
	const web = await serve(rooms, { port: 0, also: [briefHandler(agents)] });
	t.after(async () => {
		await web.close();
		await agents.close();
		await rooms.close();
	});
	const { project } = await agents.tool("do", { ops: [{ do: "new", name: "talk" }] });
	const send = async (op) => agents.tool("do", { project, ops: [op] });
	const at = `${web.at}/brief/${project}`;
	assert.deepEqual(await (await fetch(at)).json(), { ok: true, goal: "", sources: [], updated: 0 });
	assert.match((await send({ do: "brief.read" })).text, /has not written/);
	assert.equal((await fetch(at, { method: "PUT", body: '{"goal":"An agent\'s wish"}' })).status, 403);
	assert.doesNotMatch((await agents.tool("read", { project })).text, /Their whole brief/);
	const put = (body, headers = {}) => fetch(at, { method: "PUT", headers: { "content-type": "application/json", origin: web.at, ...headers }, body: JSON.stringify(body) });
	const kept = await (await put({ goal: "Part 3,\nabout a minute", sources: [link("a", { note: "only the end" })], base: 0, began: "" })).json();
	assert.equal(kept.other, undefined);
	assert.equal(kept.sources.length, 1);
	assert.match((await agents.tool("read", { project })).text, /The person wants to make: Part 3, about a minute\nTheir whole brief, with sources: \{"do":"brief\.read"\}\n/);
	const added = await send({ do: "brief.add", sources: [{ kind: "note", value: "Which price?" }] });
	assert.equal(added.ok, true, added.text);
	const { text } = await send({ do: "brief.read" });
	assert.match(text, /about a minute\nSources:\n- link: https:\/\/example\.com\/a \[only the end\]\n- note \(from an agent\): Which price\?/);
	assert.equal((await send({ do: "brief.add", sources: [] })).ok, false);
	assert.equal((await fetch(`${web.at}/brief/nothing`)).status, 404);
	assert.equal((await put({}, { origin: "http://elsewhere.example" })).status, 403);
});
