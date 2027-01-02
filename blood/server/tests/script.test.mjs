// The script of a project over HTTP, and by an agent.
import assert from "node:assert/strict";
import { test } from "node:test";
import { repeatedCodes, scriptLines } from "../../web/script-lines.js";
import { scriptHandler } from "../script-http.js";
import { Agents, Outside, serve } from "../server.js";
import { makeRooms, tempRoot } from "./setup.mjs";

test("the lines of a script: with codes only those, else each that is not empty", () => {
	assert.deepEqual(scriptLines("# Start\nA01. Hello there\n\na02) And again \nno line"), [{ code: "A01", text: "Hello there" }, { code: "A02", text: "And again" }]);
	assert.deepEqual(scriptLines("One\n\n two "), [{ code: null, text: "One" }, { code: null, text: "two" }]);
	assert.deepEqual(repeatedCodes(scriptLines("A01. a\nA02. b\nA01. c")), ["A01"]);
});

test("a page reads and keeps the script, and never over one it has not seen", async (t) => {
	const root = await tempRoot(t);
	const rooms = makeRooms(root);
	const agents = new Agents({ rooms, outside: new Outside({ root }) });
	const web = await serve(rooms, { port: 0, also: [scriptHandler(agents)] });
	t.after(async () => {
		await web.close();
		await agents.close();
		await rooms.close();
	});
	const made = await agents.tool("do", { ops: [{ do: "new", name: "talk" }] });
	const at = `${web.at}/script/${made.project}`;
	const first = await fetch(at);
	assert.deepEqual(await first.json(), { ok: true, text: null, before: false });
	const put = (text, headers = {}) => fetch(at, { method: "PUT", headers: { "content-type": "application/json", origin: web.at, ...headers }, body: JSON.stringify({ text }) });
	const kept = await put("A01. Hello", { "if-match": first.headers.get("etag") });
	assert.equal(kept.status, 200);
	const etag = kept.headers.get("etag");
	assert.equal((await fetch(at, { headers: { "if-none-match": etag } })).status, 304);
	// An agent writes another one meanwhile.
	const said = await agents.tool("do", { project: made.project, ops: [{ do: "script.set", text: "A01. Hello\nA02. Bye" }] });
	assert.equal(said.ok, true, said.text);
	const late = await put("A01. Hi", { "if-match": etag });
	assert.equal(late.status, 412);
	assert.equal((await late.json()).text, "A01. Hello\nA02. Bye");
	assert.match((await agents.tool("do", { project: made.project, ops: [{ do: "script.read" }] })).text, /A02\. Bye/);
	assert.equal((await agents.tool("do", { project: made.project, ops: [{ do: "script.set", text: "A01. a\nA01. b" }] })).ok, false);
	// What the person wrote is a press away, also after the agent wrote twice.
	const send = async (body) => (await fetch(at, { method: "PUT", headers: { "content-type": "application/json", origin: web.at }, body: JSON.stringify(body) })).json();
	assert.equal((await agents.tool("do", { project: made.project, ops: [{ do: "script.set", text: "A01. Third" }] })).ok, true);
	assert.deepEqual(await send({ back: true }), { ok: true, text: "A01. Hello", before: true });
	assert.equal((await agents.tool("do", { project: made.project, ops: [{ do: "script.set", text: "A01. Fourth" }] })).ok, true);
	assert.deepEqual(await send({ back: true }), { ok: true, text: "A01. Hello", before: true });
	assert.deepEqual(await send({ back: true }), { ok: true, text: "A01. Fourth", before: true });
	// A word changed in what the agent wrote loses the other one no more than that.
	assert.deepEqual(await send({ text: "A01. Fourth!" }), { ok: true, text: "A01. Fourth!", before: true });
	assert.deepEqual(await send({ back: true }), { ok: true, text: "A01. Hello", before: true });
	assert.deepEqual(await send({ back: true }), { ok: true, text: "A01. Fourth!", before: true });
	assert.equal((await agents.tool("do", { project: made.project, ops: [{ do: "script.set", text: "A01. Fifth" }] })).ok, true);
	assert.deepEqual(await send({ back: true }), { ok: true, text: "A01. Fourth!", before: true });
	// A page that gives codes to the lines of an agent wrote nothing of its own: the one of the person stays.
	assert.equal((await agents.tool("do", { project: made.project, ops: [{ do: "script.set", text: "One\nTwo" }] })).ok, true);
	assert.deepEqual(await send({ text: "A01. One\nA02. Two", codes: true }), { ok: true, text: "A01. One\nA02. Two", before: true });
	assert.equal((await agents.tool("do", { project: made.project, ops: [{ do: "script.set", text: "A01. Sixth" }] })).ok, true);
	assert.deepEqual(await send({ back: true }), { ok: true, text: "A01. Fourth!", before: true });
	// No list takes it back, so it stands in none that is done as one.
	assert.match((await agents.tool("do", { project: made.project, one: true, ops: [{ do: "script.set", text: "A01. x" }] })).text, /Send it alone/);
	assert.equal((await fetch(`${web.at}/script/nothing`)).status, 404);
	assert.equal((await fetch(at, { method: "PUT", body: '{"text":"A01. No page sends this"}' })).status, 403);
	assert.equal((await fetch(at, { method: "PUT", headers: { origin: "http://elsewhere.example", "content-type": "application/json" }, body: "{}" })).status, 403);
});
