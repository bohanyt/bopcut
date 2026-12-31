// Who works here: what the sign in the header of the page is told.
import assert from "node:assert/strict";
import { test } from "node:test";
import { agentHandler } from "../agent-http.js";
import { Present, whatOf } from "../present.js";
import { Agents, serve } from "../server.js";
import { makeRooms, tempRoot } from "./setup.mjs";

test("a call is told by what it does, and a change among them is a change", () => {
	assert.equal(whatOf("read", {}), "timeline");
	assert.equal(whatOf("guide", {}), "guide");
	assert.equal(whatOf("do", { ops: [{ do: "brief.read" }, { do: "media.look" }] }), "brief");
	assert.equal(whatOf("do", { ops: [{ do: "sound.read" }, { do: "split", clip: "a" }] }), "edits");
	assert.equal(whatOf("do", { do: "script.write" }), "script");
	assert.equal(whatOf("do", { ops: [null] }), "edits");
});

test("only what a page has to know is told, and names are cut and cleaned", () => {
	const told = [];
	const present = new Present((project) => told.push(project ?? "all"));
	assert.deepEqual(present.of("talk"), { ai: null, work: null });
	present.met("mcp1", `Some\napp${"x".repeat(80)}`);
	present.met("mcp1", `Some\napp${"x".repeat(80)}`);
	assert.deepEqual(told, ["all"]);
	assert.match(present.of("talk").ai.name, /^Some appx{32}$/);
	present.begins("mcp1", null, "guide", {});
	assert.deepEqual(told, ["all"]);
	present.begins("mcp1", "talk", "do", { ops: [{ do: "split" }] });
	assert.equal(present.of("talk").work.done, undefined);
	present.did("mcp1", "talk", "do", { ops: [{ do: "split" }] }, false);
	assert.deepEqual([present.of("talk").work.what, present.of("talk").work.done], ["edits", false]);
	assert.equal(present.of("other").work, null);
	assert.deepEqual(told, ["all", "talk", "talk"]);
});

test("a program that says its name is shown with what it did", async (t) => {
	const root = await tempRoot(t);
	const rooms = makeRooms(root);
	const agents = new Agents({ rooms });
	const web = await serve(rooms, { port: 0, also: [agentHandler(agents)] });
	t.after(async () => {
		await web.close();
		await agents.close();
		await rooms.close();
	});
	const at = `${web.at}/agent`;
	let session;
	const say = async (method, params) => {
		const response = await fetch(`${at}/mcp`, { method: "POST", headers: { "content-type": "application/json", ...(session && { "mcp-session-id": session }) }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
		session ??= response.headers.get("mcp-session-id");
		return response.json();
	};
	await say("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "some-app", title: "Some app" } });
	const now = async (project) => (await fetch(`${at}/now?project=${project}`)).json();
	assert.equal((await now("talk")).ai.name, "Some app");
	assert.equal((await now("talk")).work, null);
	await say("tools/call", { name: "do", arguments: { ops: [{ do: "new", name: "talk" }] } });
	const { work } = await now("talk");
	assert.deepEqual([work.name, work.what, work.done], ["Some app", "edits", true]);
	assert.equal((await fetch(`${at}/now`, { headers: { origin: "http://elsewhere.example", "sec-fetch-site": "cross-site" } })).status, 403);
});
