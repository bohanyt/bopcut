// The earlier versions of a project: the files (versions.js), when one is kept (agents.js), and how
// a page reaches them (versions-http.js):
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/versions.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { Agents } from "../agents.js";
import { serve } from "../http.js";
import { Versions } from "../versions.js";
import { versionsHandler } from "../versions-http.js";
import { makeHost, makeRooms, makeSeat, REAL, soon, tempRoot, textOf, until } from "./setup.mjs";

const TIME = { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" };
const TAKE = { do: "place", media: "recording", duration: 20, from: 95, length: 3600, id: "take" };

test("the files of the versions: the newest first, and what is let go of leaves nothing behind", async (t) => {
	const versions = new Versions({ root: await tempRoot(t) });
	const folder = `${versions.root}/p/versions`;
	assert.deepEqual(versions.list("p"), []);
	assert.equal(versions.add("p", { at: "2026-01-02T03:04:05.000Z", kind: "draft", clips: 1 }, "one"), "v1");
	assert.equal(versions.add("p", { at: "2026-01-02T03:04:06.000Z", kind: "saved" }, "two"), "v2");
	assert.deepEqual(versions.list("p").map((one) => one.id), ["v2", "v1"]);
	assert.equal(String(versions.text("p", "v1")), "one");
	versions.change("p", "v1", ({ clips }) => ({ clips: clips + 1, id: "other" }));
	assert.deepEqual(versions.list("p")[1], { id: "v1", at: "2026-01-02T03:04:05.000Z", kind: "draft", clips: 2 });
	// A text that no list names is from a server that stopped: its number is not used again.
	await writeFile(`${folder}/v7.json`, "cut short");
	assert.equal(versions.add("p", { at: "2026-01-02T03:04:07.000Z", kind: "saved" }, "three", ["v1"]), "v8");
	assert.deepEqual((await readdir(folder)).sort(), ["list.json", "list.json.copy", "v2.json", "v7.json", "v8.json"]);
	// A list that can't be read, as after a power cut: its copy counts, and without one the texts themselves. None of them goes for it.
	const now = versions.list("p");
	await writeFile(`${folder}/list.json`, Buffer.alloc(40));
	assert.deepEqual(versions.list("p"), now);
	// Gone it counts too.
	await rm(`${folder}/list.json`);
	assert.deepEqual(versions.list("p"), now);
	for (const name of ["list.json", "list.json.copy"]) await writeFile(`${folder}/${name}`, Buffer.alloc(40));
	assert.deepEqual(versions.list("p").map((one) => one.id), ["v8", "v7", "v2"]);
	for (const name of ["list.json", "list.json.copy"]) await rm(`${folder}/${name}`);
	assert.deepEqual(versions.list("p").map((one) => one.id), ["v8", "v7", "v2"]);
	assert.equal(versions.add("p", { at: "2026-01-02T03:04:08.000Z", kind: "saved" }, "four"), "v9");
	assert.deepEqual(versions.list("p").map((one) => one.id), ["v9", "v8", "v7", "v2"]);
	assert.equal(String(versions.text("p", "v2")), "two");
	assert.equal(String(versions.text("p", "v7")), "cut short", "the list was made anew from the texts, so this one can be had too");
	// A copy from before the last version, as an older editor leaves it: the text is there, so it is in the list again.
	const older = await readFile(`${folder}/list.json`);
	assert.equal(versions.add("p", { at: "2026-01-02T03:04:09.000Z", kind: "saved" }, '{"five":5}'), "v10");
	await writeFile(`${folder}/list.json.copy`, older);
	await writeFile(`${folder}/list.json`, Buffer.alloc(40));
	assert.deepEqual(versions.list("p").map((one) => one.id), ["v10", "v9", "v8", "v7", "v2"]);
	assert.equal(JSON.parse(await readFile(`${folder}/list.json`, "utf8")).length, 5);
	// A text of a server that stopped before it wrote the list: the next one that is kept brings it along.
	await writeFile(`${folder}/v11.json`, '{"stopped":11}');
	assert.equal(versions.add("p", { at: "2026-01-02T03:04:09.500Z", kind: "saved" }, '{"twelve":12}'), "v12");
	assert.deepEqual(versions.list("p").map((one) => one.id), ["v12", "v11", "v10", "v9", "v8", "v7", "v2"]);
	// The disk is waited for with the list only: everybody waits along, and a text can be large.
	const waits = t.mock.method(fs, "fsyncSync");
	versions.add("p", { at: "2026-01-02T03:04:10.000Z", kind: "saved" }, '{"six":6}');
	assert.equal(waits.mock.callCount(), 1);
	waits.mock.restore();
	for (const id of ["v1", "list", "../../p/project", "", undefined]) assert.throws(() => versions.text("p", id), /There is no version/);
	assert.throws(() => versions.list("../p"), /is no project/);
});

async function start(t) {
	const root = await tempRoot(t);
	const rooms = makeRooms(root);
	const agents = new Agents({ rooms, makeHost, idleAfter: 0 });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const ask = (args, who) => agents.tool("do", args, who).then((got) => got.text ?? got.why);
	return { root, rooms, agents, ask, kept: () => agents.versions.list("my-film") };
}

test("the project is kept before the first change of an agent's draft, and an earlier one comes back in one step", TIME, async (t) => {
	const { agents, ask, kept } = await start(t);
	await agents.tool("do", { ops: [{ do: "new", name: "My film" }, TAKE] });
	assert.deepEqual(kept().map(({ id, kind, clips, seconds, draft }) => [id, kind, clips, seconds, draft.changes]), [["v1", "draft", 0, 0, 1]]);
	// The same draft goes on. What only reads, and what is refused, counts for nothing.
	await ask({ ops: [{ do: "split", clip: "take", at: 5 }, { do: "review.notes" }, { do: "split", clip: "no-such", at: 1 }] });
	assert.deepEqual(kept().map((one) => [one.id, one.draft.changes]), [["v1", 2]]);
	// A label begins another one, a list with "one" too.
	await ask({ ops: [{ do: "place", text: "HELLO", start: 1, duration: 2, id: "hello" }], one: true, label: "Titles" });
	assert.match((await agents.tool("read")).text, /hello/);
	assert.deepEqual(kept().map((one) => [one.id, one.label, one.clips, one.draft.changes]), [["v2", "Titles", 2, 1], ["v1", undefined, 0, 2]]);
	// Another agent has a draft of its own, and one that changes nothing keeps nothing.
	await ask({ ops: [{ do: "review.versions" }], label: "Looking" }, "other");
	assert.equal(kept().length, 2);
	assert.match(await ask({ ops: [{ do: "review.versions" }] }), /^1 review\.versions: ok versions=2[^\n]*\nv2 \S+ before an agent's edits: "Titles", 20 s, 2 clips\nv1 /);

	// Kept by hand; the same twice is one.
	assert.equal(await ask({ do: "review.version", label: "With a title" }), "1 review.version: ok version=v3");
	assert.equal(await ask({ do: "review.version" }), "1 review.version: ok version=v3 same=true");
	assert.equal(kept()[0].label, "With a title");
	// What is different, against now and between two.
	assert.match(await ask({ do: "review.compare", version: "v2" }), /^1 review\.compare: ok changes=\d+\n(.*\n)*\+ hello/);
	assert.match(await ask({ do: "review.compare", from: "v3", to: "v2" }), /^1 review\.compare: ok changes=\d+\n(.*\n)*- hello/);
	assert.match(await ask({ do: "review.compare" }), /^1 review\.compare: "version" is missing/);
	assert.match(await ask({ do: "review.compare", version: "v9" }), /^1 review\.compare: There is no version "v9"\. review\.versions lists them\.$/);

	// Going back is asked for, stands alone, and keeps what was there.
	assert.match(await ask({ do: "review.restore", version: "v2" }), /"over":true/);
	assert.match(await ask({ ops: [{ do: "review.restore", version: "v2", over: true }, TAKE] }), /only operation of its call/);
	for (const clip of ["take", "a1"]) assert.match(await ask({ do: "delete", clip }), /: ok/);
	const now = (await agents.tool("read")).text;
	const before = kept().length;
	assert.match(await ask({ do: "review.restore", version: "v2", over: true }), /^1 review\.restore: ok .*missing=recording/);
	assert.doesNotMatch((await agents.tool("read")).text, /hello/);
	assert.deepEqual([kept().length, kept()[0].kind], [before + 1, "restore"]);
	assert.equal(await ask({ do: "undo" }), "1 undo: ok\nTook back 6 \"Restore version\": scene \"s\".\nThe next undo takes 5 \"Delete\": a1.");
	assert.equal((await agents.tool("read")).text, now);
});

test("what a person did since the agent's last edits is in a version of its own, and is told to the agent once", TIME, async (t) => {
	const { rooms, agents, ask, kept } = await start(t);
	await agents.tool("do", { ops: [{ do: "new", name: "My film" }, TAKE, { do: "place", text: "HELLO", start: 1, duration: 2, id: "hello" }] });
	const tab = makeSeat(rooms, "my-film", "tab-1", { mode: "forced" });
	await soon(tab.join(), "the page to join");
	t.after(() => tab.leave());
	assert.equal(tab.message("agent.text", { clip: "hello", text: "MINE", person: true }).ok, true);
	await soon(tab.settled(), "the step");
	assert.match(await ask({ do: "split", clip: "take", at: 5 }), /^1 split: ok [^\n]+\nSince your last call the person changed this\. [^\n]+\nhello \(text "MINE"\): content "HELLO" -> "MINE"$/);
	assert.equal(kept().length, 2, "a version with what the person did, though the draft is only a moment old");
	assert.match(String(agents.versions.text("my-film", kept()[0].id)), /MINE/);
	// Told once, and the draft goes on while the person does nothing.
	assert.doesNotMatch((await agents.tool("read")).text, /Since your last call/);
	assert.match(await ask({ do: "split", clip: "take", at: 3 }), /^1 split: ok [^\n]+$/);
	assert.equal(kept().length, 2);
	// After the film, which stands where it always did.
	assert.equal(tab.message("agent.text", { clip: "hello", text: "MINE TOO", person: true }).ok, true);
	await soon(tab.settled(), "the step");
	assert.match((await agents.tool("read")).text, /^project my-film\n[^]*\btake [^]*\nSince your last call the person changed this\. [^\n]+\nhello \(text "MINE TOO"\): content "MINE" -> "MINE TOO"$/);
});

test("a page keeps the project, reads the versions, and brings one back as the person's step", TIME, async (t) => {
	const { rooms, agents, kept } = await start(t);
	await agents.tool("do", { ops: [{ do: "new", name: "My film" }, TAKE] });
	const tab = makeSeat(rooms, "my-film", "tab-1", { mode: "strict" });
	await soon(tab.join(), "the page to join");
	const web = await serve(rooms, { also: [versionsHandler(agents)] });
	t.after(async () => {
		tab.leave();
		await web.close();
	});
	const send = async (more, body, headers) => {
		const got = await fetch(`${web.at}/versions/${more}`, { headers, ...(body && { method: "POST", body: JSON.stringify(body) }) });
		return [got.status, await got.json()];
	};
	assert.deepEqual(await send("my-film", { label: "Mine" }), [200, { ok: true, version: "v2", made: true }]);
	await until(() => tab.tells.some((told) => told.kind === "versions"), "the page to hear of it");
	assert.deepEqual(await send("my-film", { kind: "export" }), [200, { ok: true, version: "v2", made: false }]);
	const [status, list] = await send("my-film");
	assert.deepEqual([status, list.versions.map((one) => [one.id, one.kind, one.label])], [200, [["v2", "saved", "Mine"], ["v1", "draft", undefined]]]);
	assert.deepEqual(list.versions, kept());

	const first = textOf(tab.host);
	const old = await (await fetch(`${web.at}/versions/my-film/v1`)).text();
	assert.equal(tab.message("review.restore", { person: true }, old).ok, true);
	await soon(tab.settled(), "the step");
	assert.notEqual(textOf(tab.host), first);
	assert.equal(tab.undo().ok, true);
	await soon(tab.settled(), "the undo");
	assert.equal(textOf(tab.host), first);

	assert.equal((await send("my-film/v9"))[0], 404);
	assert.equal((await send("my-film/..%2Fproject"))[0], 404);
	assert.equal((await send("no-such"))[0], 404);
	assert.equal((await send("my-film", { kind: "draft" }))[0], 400);
	assert.equal((await send("my-film", undefined, { origin: "https://example.com" }))[0], 403);
});
