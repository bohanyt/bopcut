// The editor as a person starts it (app/app.js), without a browser and without an icon:
//   CORE_WASM=path/to/core-check.wasm SHIP_WASM=path/to/core.wasm node --test blood/server/tests/app.test.mjs
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import { hostname } from "node:os";
import { delimiter, join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { standIn } from "../../check/encode/card.mjs";
import { start } from "../../app/app.js";
import { dataFolder, PORTS } from "../../app/place.js";
import { fetchFile, Tools, usePaths } from "../../app/tools.js";
import { REAL, soon, tempRoot } from "./setup.mjs";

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
	const manifest = await ask(`${at}/app.webmanifest`);
	assert.match(manifest.headers["content-type"], /^application\/manifest\+json/);
	for (const { src } of JSON.parse(manifest.text).icons) assert.equal((await ask(`${at}${src}`)).status, 200, src);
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

test("its own pages alone reach the encoder of a graphics card, and its end ends what encodes", { ...TIME, skip: TIME.skip || (process.platform === "win32" && "the stand-in is a script of a shell") }, async (t) => {
	const root = await tempRoot(t);
	const before = process.env.BLOOD_FFMPEG;
	process.env.BLOOD_FFMPEG = standIn(root);
	t.after(() => (before === undefined ? delete process.env.BLOOD_FFMPEG : (process.env.BLOOD_FFMPEG = before)));
	const editor = await start({ data: `${root}/data`, program, modules });
	t.after(() => editor.stop().catch(() => {}));
	const at = `${editor.at.replace("http", "ws")}/encode?width=322&height=184&fps=30&bitrate=1000000`;
	const opened = (headers) => {
		const socket = new WebSocket(at, { headers });
		const closed = new Promise((done) => (socket.onclose = () => done("closed")));
		return { socket, closed, said: new Promise((done) => ((socket.onmessage = ({ data }) => done(JSON.parse(data))), (socket.onerror = () => done("refused")))) };
	};
	assert.equal(await opened({ origin: "https://elsewhere.example" }).said, "refused");
	const own = opened({ origin: editor.at });
	assert.deepEqual(await own.said, { by: "h264_nvenc" });
	const runs = () => execFileSync("ps", ["-eo", "args"], { encoding: "utf8" }).includes("-video_size 322x184");
	assert.equal(runs(), true);
	await editor.stop();
	assert.equal(await soon(own.closed, "the end of the connection"), "closed");
	for (let i = 0; i < 40 && runs(); i++) await new Promise((done) => setTimeout(done, 50));
	assert.equal(runs(), false);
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

/** Tools that fetch nothing: each "comes" as a file in the folder of the tools, once `gate` opens. */
async function madeUpTools(t) {
	const data = await tempRoot(t);
	const fetched = [];
	const names = { ffmpeg: ["ffmpeg", "ffprobe"], "yt-dlp": ["yt-dlp"] };
	const env = Object.fromEntries(Object.values(names).flat().map((name) => [`BLOOD_${name.replace("-", "").toUpperCase()}`, `${data}/tools/${name}`]));
	const made = { data, env, fetched, gate: Promise.resolve(), fails: "" };
	const get = (id) => async (folder, far) => {
		fetched.push(id);
		far(0.5);
		await made.gate;
		if (made.fails) throw Error(made.fails);
		for (const name of names[id]) await writeFile(`${folder}/${name}`, "");
	};
	made.tools = new Tools({ data, env, get: { ffmpeg: get("ffmpeg"), "yt-dlp": get("yt-dlp") }, say() {} });
	made.said = async () => JSON.parse(await readFile(`${data}/tools-wanted.json`, "utf8"));
	return made;
}

test("no tool is fetched without a yes, and the file that says so may come from elsewhere", async (t) => {
	const made = await madeUpTools(t);
	const { tools, data, fetched } = made;
	const states = async () => (await tools.list()).map(({ id, here, asked }) => `${id} ${here} ${asked}`);
	await tools.start();
	assert.deepEqual(await states(), ["ffmpeg false undefined", "yt-dlp false undefined"]);
	// What can't be read says nothing.
	for (const text of ["", "[true]", '{"ffmpeg":"yes"}', '{"ffmpeg":false}']) {
		await writeFile(`${data}/tools-wanted.json`, text);
		await tools.start();
	}
	assert.deepEqual(fetched, []);
	assert.deepEqual(await states(), ["ffmpeg false false", "yt-dlp false undefined"]);
	await writeFile(`${data}/tools-wanted.json`, '{"ffmpeg":true,"yt-dlp":false}');
	await tools.start();
	assert.deepEqual(fetched, ["ffmpeg"]);
	assert.deepEqual(await states(), ["ffmpeg true true", "yt-dlp false false"]);
	// One that is there is not fetched again.
	await tools.start();
	await tools.answer({ ffmpeg: true, other: true });
	assert.deepEqual(fetched, ["ffmpeg"]);
	assert.deepEqual(await made.said(), { ffmpeg: true, "yt-dlp": false });
});

test("after a yes it says how far it is, why it did not come, and is tried again", async (t) => {
	const made = await madeUpTools(t);
	const { tools, fetched } = made;
	const one = async () => (await tools.list()).find(({ id }) => id === "yt-dlp");
	let open;
	made.gate = new Promise((done) => (open = done));
	made.fails = "the site is away";
	await tools.answer({ "yt-dlp": true });
	const coming = tools.fetch("yt-dlp");
	for (const until = Date.now() + 5000; (await one()).part !== 0.5 && Date.now() < until; ) await new Promise((done) => setTimeout(done, 10));
	assert.equal((await one()).part, 0.5);
	assert.match(await tools.explain("yt-dlp is not installed."), /being fetched, 50% is here/);
	open();
	assert.equal(await coming, false);
	assert.deepEqual(fetched, ["yt-dlp"], "fetched once at a time");
	assert.deepEqual([(await one()).why, (await one()).part], ["the site is away", undefined]);
	made.fails = "";
	await tools.answer({ "yt-dlp": true });
	assert.equal(await tools.fetch("yt-dlp"), true);
	assert.deepEqual([(await one()).why, (await one()).here], [undefined, true]);
});

test("only the person agrees to a tool, in the page; an agent hears that", TIME, async (t) => {
	const made = await madeUpTools(t);
	const { data, tools, fetched } = made;
	const before = { ...process.env };
	Object.assign(process.env, made.env);
	t.after(() => {
		for (const name of Object.keys(made.env)) if (before[name] === undefined) delete process.env[name];
	});
	const editor = await start({ data, tools, port: 0, program, modules });
	t.after(() => editor.stop());
	const { at } = editor;
	const post = (body, headers) => fetch(`${at}/tools`, { method: "POST", headers, body });
	const yes = '{"yt-dlp":true}';
	assert.equal((await post(yes, {})).status, 403, "without a page");
	assert.equal((await post(yes, { origin: "http://elsewhere.test" })).status, 403, "another page");
	assert.equal((await post('{"else":true}', { origin: at })).status, 400);
	assert.equal((await post("no", { origin: at })).status, 400);
	assert.equal((await fetch(`${at}/tools`, { method: "PUT" })).status, 405);
	assert.equal(existsSync(`${data}/tools-wanted.json`), false);
	const agent = async (ops) => {
		const answer = await fetch(`${at}/agent/mcp`, {
			method: "POST",
			headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "do", arguments: { ops } } }),
		});
		return (await answer.json()).result.content[0].text;
	};
	const told = await agent([{ do: "new", name: "One" }, { do: "media.search", query: "rain" }]);
	assert.match(told, /yt-dlp is not installed/);
	assert.ok(told.includes(`The person has to agree to yt-dlp first: ask them to open ${at}/ in the browser`), told);
	assert.deepEqual(fetched, []);
	assert.equal((await (await fetch(`${at}/tools`)).json()).tools[1].needed, true);
	const said = await post('{"yt-dlp":false}', { origin: at });
	assert.deepEqual([said.status, (await said.json()).tools[1].asked], [200, false]);
	assert.deepEqual(await made.said(), { "yt-dlp": false });
	assert.deepEqual(fetched, []);
	assert.equal((await post(yes, { origin: at })).status, 200);
	for (const until = Date.now() + 5000; !tools.isHere("yt-dlp") && Date.now() < until; ) await new Promise((done) => setTimeout(done, 10));
	assert.equal(tools.isHere("yt-dlp"), true);
	assert.deepEqual(fetched, ["yt-dlp"]);
});

test("the extension for a chat program finds the editor, says when it is closed, and finds it again", TIME, async (t) => {
	const root = await tempRoot(t);
	const data = `${root}/data`;
	const first = await start({ data, program, modules });
	t.after(() => first.stop().catch(() => {}));
	const file = await fetch(`${first.at}/bopcut.mcpb`);
	assert.match(file.headers.get("content-disposition"), /filename="bopcut.mcpb"/);
	await writeFile(`${root}/bopcut.mcpb`, Buffer.from(await file.arrayBuffer()));
	const folder = `${root}/extension`;
	await mkdir(folder);
	// Another program than ours has to be able to open it. Windows' own: a tar of another make opens no zip.
	if (process.platform === "win32") execFileSync(`${process.env.SystemRoot}\\System32\\tar.exe`, ["-xf", `${root}/bopcut.mcpb`, "-C", folder]);
	else execFileSync("unzip", ["-q", `${root}/bopcut.mcpb`, "-d", folder]);
	const { server } = JSON.parse(await readFile(`${folder}/manifest.json`, "utf8"));
	assert.ok(existsSync(`${folder}/${server.entry_point}`));
	assert.equal(server.mcp_config.command, "node");
	const chat = spawn(process.execPath, server.mcp_config.args.map((one) => one.replace("${__dirname}", folder)), { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
	t.after(() => chat.kill());
	const answers = createInterface(chat.stdout)[Symbol.asyncIterator]();
	let id = 0;
	const call = async (method, params) => {
		chat.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params })}\n`);
		return JSON.parse((await answers.next()).value).result;
	};
	const tool = async (name, args) => (await call("tools/call", { name, arguments: args })).content[0].text;
	assert.equal((await call("initialize", {})).serverInfo.name, "bopcut");
	assert.equal((await call("tools/list")).tools.length, 4);
	assert.match(await tool("do", { ops: [{ do: "new", name: "From a chat" }] }), /^1 new: ok/);
	const port = Number(new URL(first.at).port);
	await first.stop();
	assert.match(await tool("read", {}), /does not answer .*Ask the person to start it/);
	// Its port went to somebody else meanwhile.
	const other = http.createServer((request, response) => response.end("{}")).listen(port, "127.0.0.1");
	await new Promise((done) => other.once("listening", done));
	t.after(() => other.close());
	const again = await start({ data, program, modules });
	t.after(() => again.stop().catch(() => {}));
	assert.notEqual(again.at, first.at);
	assert.match(await tool("read", {}), /project from-a-chat/);
});
