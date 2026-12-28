// The editor as a person starts it (app/app.js), without a browser and without an icon:
//   CORE_WASM=path/to/core-check.wasm SHIP_WASM=path/to/core.wasm node --test blood/server/tests/app.test.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import http from "node:http";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { dataFolder, PORTS, start } from "../../app/app.js";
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

test("the pages: the list, a new project, the files of the page and nothing else", TIME, async (t) => {
	const root = await tempRoot(t);
	const editor = await start({ data: root, port: 0, program, modules });
	t.after(() => editor.stop());
	const { at } = editor;
	assert.match((await ask(`${at}/`)).text, /<title>Projects/);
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

test("its data and its tools have folders of their own", async (t) => {
	const root = await tempRoot(t);
	assert.equal(dataFolder("", { BOPCUT_NEXT_DATA: root }), join(root));
	assert.match(dataFolder("", { LOCALAPPDATA: "C:\\Users\\x\\AppData\\Local", XDG_DATA_HOME: "/x" }), /bopcut-next$/);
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
