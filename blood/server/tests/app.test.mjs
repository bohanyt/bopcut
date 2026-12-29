// The editor as a person starts it (app/app.js), without a browser and without an icon:
//   CORE_WASM=path/to/core-check.wasm SHIP_WASM=path/to/core.wasm node --test blood/server/tests/app.test.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import { hostname } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PORTS, start } from "../../app/app.js";
import { dataFolder } from "../../app/place.js";
import { fetchFile, usePaths } from "../../app/tools.js";
import { REAL, tempRoot } from "./setup.mjs";

const TIME = { timeout: 60000, skip: REAL ? false : "needs the real module: set CORE_WASM" };
const program = fileURLToPath(new URL("../../", import.meta.url));
// The one that ships: a server starts with that, not with the one of the checks.
const core = process.env.SHIP_WASM ?? process.env.CORE_WASM?.replace("core-check", "core");
const modules = { core, editor: core };

/** Asks without following where it leads, with headers `fetch` would not send. */
const ask = (url, { headers = {}, method = "GET" } = {}) =>
	new Promise((done, fail) => {
		http.request(url, { headers, method }, (answer) => {
			let text = "";
			answer.setEncoding("utf8").on("data", (part) => (text += part)).on("end", () => done({ status: answer.statusCode, headers: answer.headers, text }));
		}).on("error", fail).end();
	});

test("the editor starts once for its data, at an address that stays", TIME, async (t) => {
	const root = await tempRoot(t);
	const data = `${root}/data`;
	const first = await start({ data, program, modules });
	t.after(() => first.stop().catch(() => {}));
	const port = Number(new URL(first.at).port);
	assert.ok(PORTS.includes(port) && !PORTS.some((one) => (one >= 3000 && one <= 3190) || one === 3773));
	assert.deepEqual(await start({ data, program, modules }), { at: first.at, there: true });
	// Another person's data has another editor.
	const other = await start({ data: `${root}/other`, program, modules });
	assert.notEqual(other.at, first.at);
	const at = other.at;
	await other.stop();
	const again = await start({ data: `${root}/other`, program, modules });
	assert.equal(again.at, at);
	await again.stop();
	await assert.rejects(start({ data: `${root}/third`, port, program, modules }), /taken by another program/);
});

test("one editor for its data: with other ports, in the same moment, and after one that was ended without a word", TIME, async (t) => {
	const root = await tempRoot(t);
	const data = `${root}/data`;
	const started = await Promise.all([0, 0, undefined].map((port) => start({ data, port, program, modules })));
	const [first, ...others] = started.filter((one) => !one.there);
	t.after(() => first.stop().catch(() => {}));
	assert.equal(others.length, 0);
	assert.ok(started.every((one) => one.at === first.at));
	assert.deepEqual(await start({ data: `${root}/data/../data/`, port: 0, program, modules }), { at: first.at, there: true });
	await ask(`${first.at}/web/`);
	// The address is lost: nobody else opens the projects all the same.
	const port = await readFile(`${data}/port`, "utf8");
	await writeFile(`${data}/port`, "");
	await assert.rejects(start({ data, port: 0, program, modules, patience: 500 }), /runs already and does not answer/);
	await writeFile(`${data}/port`, port);
	// One that ends is waited for.
	const [, next] = await Promise.all([first.stop(), start({ data, port: 0, program, modules })]);
	t.after(() => next.stop?.().catch(() => {}));
	const now = next.there ? await start({ data, port: 0, program, modules }) : next;
	t.after(() => now.stop?.().catch(() => {}));
	assert.equal(now.there, undefined);
	await now.stop();
	// What stayed behind names a process that is somebody else's now.
	await writeFile(`${data}/projects/untitled/lock-99`, `${JSON.stringify({ v: 1, pid: process.ppid, host: hostname(), since: "2026-01-01T00:00:00.000Z", token: "old" })}\n`);
	const again = await start({ data, port: 0, program, modules });
	t.after(() => again.stop().catch(() => {}));
	const said = await fetch(`${again.at}/agent/mcp`, {
		method: "POST",
		headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read", arguments: { project: "untitled" } } }),
	}).then((answer) => answer.json());
	assert.ok(said.result && !said.result.isError, JSON.stringify(said));
});

test("the pages: the list, a new project, the files of the page and nothing else", TIME, async (t) => {
	const root = await tempRoot(t);
	const editor = await start({ data: root, port: 0, program, modules });
	t.after(() => editor.stop());
	const { at } = editor;
	const list = await ask(`${at}/`);
	assert.match(list.text, /<title>Projects/);
	for (const [, path] of list.text.matchAll(/from "\.(\/web\/[^"]+)"/g)) assert.equal((await ask(`${at}${path}`)).status, 200, path);
	assert.deepEqual(JSON.parse((await ask(`${at}/projects?names=1`)).text).projects, []);
	const made = await ask(`${at}/web/`);
	assert.deepEqual([made.status, made.headers.location], [303, "/web/?shared=untitled"]);
	assert.equal((await ask(`${at}/web/`)).headers.location, "/web/?shared=untitled", "an untouched one is taken again");
	const [one, ...more] = JSON.parse((await ask(`${at}/projects?names=1`)).text).projects;
	assert.deepEqual([one.id, one.name, one.seconds, one.width, one.height, more.length], ["untitled", "Untitled", 0, 1920, 1080, 0]);
	const page = await ask(`${at}/web/?shared=untitled`);
	assert.equal(page.status, 200);
	assert.match(page.text, /main\.js/);
	assert.deepEqual([page.headers["cross-origin-opener-policy"], page.headers["cross-origin-embedder-policy"], page.headers["x-frame-options"]], ["same-origin", "require-corp", "DENY"]);
	const script = await ask(`${at}/web/main.js`);
	assert.match(script.headers["content-type"], /^text\/javascript/);
	assert.equal((await ask(`${at}/web/main.js`, { headers: { "if-none-match": script.headers.etag } })).status, 304);
	assert.equal((await ask(`${at}/server/seat.js`)).status, 200);
	for (const path of ["/server/run.js", "/server/store.js", "/web/%2e%2e/server/run.js", "/web/..%5cserver%5crun.js", "/web/none.js", "/web/.gitignore", "/node_modules/../app/app.js", "/web/%00.js"]) assert.equal((await ask(`${at}${path}`)).status, 404, path);
	assert.equal((await ask(`${at}/web/`, { headers: { "sec-fetch-site": "cross-site" } })).status, 403);
	assert.equal((await ask(`${at}/`, { headers: { host: "elsewhere.test" } })).status, 403);
	assert.equal((await ask(`${at}/web/main.js`, { method: "POST" })).status, 405);
});

test("a new project has its name in the language of the page, or else of the browser", TIME, async (t) => {
	const root = await tempRoot(t);
	for (const [data, path, headers] of [["asked", "?lang=id", { "accept-language": "en-US,en" }], ["browser", "", { "accept-language": "id-ID,id;q=0.9,en;q=0.8" }]]) {
		const editor = await start({ data: `${root}/${data}`, port: 0, program, modules });
		t.after(() => editor.stop());
		assert.equal((await ask(`${editor.at}/web/${path}`, { headers })).headers.location, "/web/?shared=tanpa-judul", data);
		assert.equal(JSON.parse((await ask(`${editor.at}/projects?names=1`)).text).projects[0].name, "Tanpa judul");
	}
});

test("its data and its tools have folders of their own", async (t) => {
	const root = await tempRoot(t);
	assert.equal(dataFolder("", { BOPCUT_NEXT_DATA: root }), join(root));
	assert.match(dataFolder("", { LOCALAPPDATA: "D:\\own\\Local", XDG_DATA_HOME: "/x" }), /bopcut-next$/);
	const env = { PATH: ["/usr/bin"].join(delimiter) };
	usePaths(root, env);
	assert.deepEqual(env.PATH.split(delimiter).slice(0, 2), [join(root, "tools"), "/usr/bin"]);

	const bytes = Buffer.from("a tool");
	const site = http.createServer((request, response) => (request.url === "/tool" ? response.end(bytes) : response.writeHead(404).end()));
	await new Promise((done) => site.listen(0, "127.0.0.1", done));
	t.after(() => site.close());
	const at = `http://127.0.0.1:${site.address().port}`;
	const sum = createHash("sha256").update(bytes).digest("hex");
	await fetchFile(`${at}/tool`, `${root}/tool`, sum);
	assert.deepEqual(await readFile(`${root}/tool`), bytes);
	await assert.rejects(fetchFile(`${at}/tool`, `${root}/wrong`, "0".repeat(64)), /not the file it should be/);
	assert.equal(existsSync(`${root}/wrong`), false);
	await assert.rejects(fetchFile(`${at}/none`, `${root}/none`, sum), /answered 404/);
});
