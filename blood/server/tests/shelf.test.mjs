// The folder of the versions, what is deleted there and what never is (app/shelf.js), and the starter (app/starter.js).
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { isList, isPath, NODE, Shelf } from "../../app/shelf.js";
import { sleep, tempRoot, until } from "./setup.mjs";

const app = fileURLToPath(new URL("../../app/", import.meta.url));
const windows = process.platform === "win32";
const id = (number) => `${number}-abcdef012345`;
const [A, B, C] = [7, 8, 9].map(id);

const put = (path, text = "dear") => {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, text);
};
/** A link to a folder, as anybody may make it. */
const linkFolder = (to, path) => symlinkSync(to, path, windows ? "junction" : "dir");
const everything = (folder) => readdirSync(folder, { recursive: true }).map((path) => path.replaceAll("\\", "/")).sort();

/** An editor that has nothing but what the starter goes by: it answers, or does what `BEHAVE` of its version says. */
const EDITOR = `
import http from "node:http";
import { mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
const data = process.env.BOPCUT_NEXT_DATA;
const id = import.meta.url.split("/versions/")[1].split("/")[0];
const how = readFileSync(new URL("./how.txt", import.meta.url), "utf8");
mkdirSync(data, { recursive: true });
appendFileSync(data + "/log.txt", id + " " + process.argv.slice(2).join(" ") + "\\n");
if (how === "falls") process.exit(1);
if (how === "silent") setInterval(() => {}, 1000);
else {
	const server = http.createServer((request, response) => {
		if (request.url === "/again") process.exit(75);
		if (request.url === "/end") process.exit(0);
		if (request.url === "/" && how === "empty") response.writeHead(503);
		response.end(JSON.stringify({ editor: "bopcut-next", process: process.pid, id }));
	});
	server.listen(0, "127.0.0.1", () => writeFileSync(data + "/port", String(server.address().port)));
}
`;
const STOP = `
import { readFileSync } from "node:fs";
const at = "http://127.0.0.1:" + readFileSync(process.env.BOPCUT_NEXT_DATA + "/port", "utf8");
const { process: one } = await (await fetch(at + "/alive")).json();
process.kill(one, "SIGKILL");
`;

/** A version of the made-up editor, with its list. */
function makeVersion(home, name, { how = "answers", more = {} } = {}) {
	const files = { "blood/app/app.js": EDITOR, "blood/app/start.js": STOP, "blood/app/how.txt": how, "blood/package.json": '{"type":"module"}', "blood/core.wasm": name, ...more };
	const folder = join(home, "versions", name);
	for (const [path, text] of Object.entries(files)) put(join(folder, path), text);
	const list = Object.fromEntries(Object.entries(files).map(([path, text]) => [path, [Buffer.byteLength(text), createHash("sha256").update(text).digest("hex")]]));
	writeFileSync(join(folder, "made.json"), JSON.stringify({ v: 1, id: name, files: list }));
	return folder;
}

/** A program folder with the real starter in it. */
async function makeHome() {
	const home = join(await tempRoot(), "a pläce", "bopcut-next");
	for (const [from, to] of [["starter.js", "start.js"], ["choose.js"], ["shelf.js"], ["place.js"]]) {
		mkdirSync(join(home, "app"), { recursive: true });
		copyFileSync(join(app, from), join(home, "app", to ?? from));
	}
	writeFileSync(join(home, "app", "package.json"), '{"type":"module"}');
	return home;
}

test("a list of files names plain files of its own folder and nothing else", () => {
	for (const path of ["node.exe", "blood/web/ui/a.b-c_d.js", "blood/node_modules/@a/b/c.js", "LICENSE"]) assert.ok(isPath(path), path);
	for (const path of ["", ".", "..", "../a", "a/../b", "/a", "a//b", "a/", "C:/a", "c:a", "a\\b", "..\\a", "a/.hidden", "a.", "a/b./c", "a b", "con", "a/NUL.txt", "com1", "a\0", "a\n", "made.json", "x".repeat(201), "a:b", "é", null, 4]) assert.equal(isPath(path), false, String(path));
	const one = [1, "0".repeat(64)];
	assert.ok(isList({ "a/b": one, "a/c": one }));
	for (const files of [null, [], {}, { a: 1 }, { a: [1, "x"] }, { a: [-1, one[1]] }, { a: [1.5, one[1]] }, { a: one, A: one }, { a: one, "a/b": one }, { A: one, "a/b": one }, { "../a": one }]) assert.equal(isList(files), false, JSON.stringify(files));
});

test("a version goes by its list, and stays whole when anything else is in it", async () => {
	const home = await makeHome();
	const shelf = new Shelf(home);
	const far = join(home, "..", "far");
	put(join(far, "deep", "dear.txt"));

	makeVersion(home, A);
	assert.equal(shelf.remove(A), null);
	assert.deepEqual(readdirSync(shelf.folder), []);
	assert.equal(shelf.remove(A), null, "nothing there is no trouble");

	const cases = {
		"a file": (folder) => put(join(folder, "blood", "mine.txt")),
		"an empty folder": (folder) => mkdirSync(join(folder, "blood", "mine")),
		"a link to a folder": (folder) => linkFolder(far, join(folder, "blood", "linked")),
		"a link in the place of a folder of ours": (folder) => {
			renameSync(join(folder, "blood", "app"), join(far, "app"));
			linkFolder(join(far, "app"), join(folder, "blood", "app"));
		},
		"the data of the editor": (folder) => put(join(folder, "data", "projects", "holiday", "project.json")),
		"projects right in it": (folder) => put(join(folder, "projects", "holiday", "project.json")),
	};
	let number = 20;
	for (const [what, change] of Object.entries(cases)) {
		const name = id((number += 1));
		const folder = makeVersion(home, name);
		change(folder);
		const before = everything(folder);
		assert.match(shelf.remove(name), /something else/, what);
		assert.deepEqual(everything(folder), before, what);
	}
	assert.ok(existsSync(join(far, "deep", "dear.txt")) && existsSync(join(far, "app", "app.js")));
});

test("only our own folders right in `versions` are ever deleted", async () => {
	const home = await makeHome();
	const shelf = new Shelf(home);
	const far = makeVersion(join(home, "..", "elsewhere"), B);
	mkdirSync(shelf.folder, { recursive: true });
	// A link with a name of ours, to a folder that looks just like one of ours.
	linkFolder(far, shelf.at(B));
	put(shelf.at("mine", "made.json"), readFileSync(join(far, "made.json")));
	put(shelf.at("projects", "holiday", "project.json"));
	put(shelf.at(A, "blood", "app", "app.js"));
	put(shelf.at(C, "made.json"), readFileSync(join(far, "made.json")));
	put(shelf.at(".new-something", "a.txt"));
	put(shelf.at(`.new-${A}`, "made.json"), "{");
	put(shelf.at(`.new-${A}`, "a.txt"));
	const before = everything(home);
	const beyond = everything(far);
	for (const name of [B, "mine", "projects", A, C, ".new-something", `.new-${A}`, "", ".", "..", "../app", `../versions/${B}`]) assert.equal(typeof shelf.remove(name), "string", name);
	assert.deepEqual(shelf.whole(), []);
	shelf.removeAll(() => {});
	assert.deepEqual(everything(home), before);
	assert.deepEqual(everything(far), beyond);
});

test("a deletion that was cut off goes on at the next one", async () => {
	for (const place of ["gone-named", "gone-half"]) {
		const home = await makeHome();
		const shelf = new Shelf(home);
		makeVersion(home, A);
		makeVersion(home, B);
		const code = `import { Shelf } from ${JSON.stringify(new URL("../../app/shelf.js", import.meta.url).href)}; new Shelf(${JSON.stringify(home)}).remove("${A}");`;
		const { status } = spawnSync(process.execPath, ["--input-type=module", "-e", code], { env: { ...process.env, BOPCUT_NEXT_FAULT: place } });
		assert.notEqual(status, 0, place);
		assert.deepEqual(shelf.leftovers(), [`.gone-${A}`]);
		assert.deepEqual(shelf.whole(), [B]);
		shelf.clear(shelf.leftovers(), assert.fail);
		assert.deepEqual(readdirSync(shelf.folder), [B]);
	}
});

test("what current.json says is the old or the new, whenever the power fails", async () => {
	const home = await makeHome();
	const shelf = new Shelf(home);
	makeVersion(home, A);
	const old = { now: A, before: null, good: true };
	for (const [place, now] of [["current-half", A], ["current-written", A], ["current-there", B]]) {
		shelf.say(old);
		const code = `import { Shelf } from ${JSON.stringify(new URL("../../app/shelf.js", import.meta.url).href)}; new Shelf(${JSON.stringify(home)}).say({ now: "${B}", before: "${A}", good: false });`;
		assert.notEqual(spawnSync(process.execPath, ["--input-type=module", "-e", code], { env: { ...process.env, BOPCUT_NEXT_FAULT: place } }).status, 0);
		assert.equal(shelf.current().now, now, place);
	}
});

const TIME = { timeout: 60000 };

/** Runs the starter. */
async function runner(t) {
	const home = await makeHome();
	const data = join(home, "..", "data");
	const shelf = new Shelf(home);
	const env = { ...process.env, BOPCUT_NEXT_DATA: data, BOPCUT_NEXT_PATIENCE: "4000" };
	const node = join(home, "app", NODE);
	try {
		linkSync(process.execPath, node);
	} catch {
		copyFileSync(process.execPath, node);
	}
	const port = () => (existsSync(join(data, "port")) ? readFileSync(join(data, "port"), "utf8") : 0);
	const ask = async (path) => {
		try {
			return await (await fetch(`http://127.0.0.1:${port()}${path}`, { signal: AbortSignal.timeout(1000) })).json();
		} catch {
			return null;
		}
	};
	const start = (...args) => {
		const child = spawn(node, [join(home, "app", "start.js"), ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
		let said = "";
		for (const one of [child.stdout, child.stderr]) one.setEncoding("utf8").on("data", (part) => (said += part));
		return { child, ended: new Promise((done) => child.on("close", (code) => done({ code, said }))) };
	};
	t.after(async () => {
		const one = await ask("/alive");
		if (one) process.kill(one.process, "SIGKILL");
	});
	const log = () => (existsSync(join(data, "log.txt")) ? readFileSync(join(data, "log.txt"), "utf8").trim().split("\n") : []);
	return { home, data, shelf, start, ask, log, answers: (name) => until(async () => (await ask("/alive"))?.id === name, `version ${name}`, 20000) };
}

test("the starter starts the version that is named, writes nothing, ends, and stops it", TIME, async (t) => {
	const { home, data, shelf, start, log, answers, ask } = await runner(t);
	makeVersion(home, A);
	makeVersion(home, B);
	shelf.say({ now: A, before: null, good: true });
	const before = everything(home);
	assert.deepEqual(await start().ended, { code: 0, said: "" });
	await answers(A);
	assert.deepEqual(log(), [`${A} --icon`]);
	assert.equal((await start("--stop").ended).code, 0);
	assert.equal(await ask("/alive"), null);
	assert.deepEqual(everything(home), before);
	// Here, with what follows for the editor.
	const run = start("--here", "--port", "0");
	await answers(A);
	assert.equal(log().at(-1), `${A} --port 0`);
	await ask("/end");
	assert.equal((await run.ended).code, 0);
	assert.ok(existsSync(data));
});

test("a new version that comes up is good, here and by itself, and the editor can ask to be started again", TIME, async (t) => {
	const { home, shelf, start, answers, ask } = await runner(t);
	makeVersion(home, A);
	makeVersion(home, B);
	shelf.say({ now: B, before: A, good: false });
	assert.equal((await start().ended).code, 0);
	await answers(B);
	assert.deepEqual(shelf.current(), { now: B, before: A, good: true });
	assert.equal((await start("--stop").ended).code, 0);
	const run = start("--here");
	await answers(B);
	shelf.say({ now: A, before: B, good: false });
	await ask("/again");
	await answers(A);
	await until(() => shelf.current().good, "it to be good");
	await ask("/end");
	assert.equal((await run.ended).code, 0);
});

test("a new version that falls, says nothing or has no first page: the one before is back by itself", TIME, async (t) => {
	for (const how of ["falls", "silent", "empty"]) {
		for (const args of [[], ["--here"]]) {
			const { home, shelf, start, answers, ask, log } = await runner(t);
			makeVersion(home, A);
			makeVersion(home, B, { how });
			shelf.say({ now: B, before: A, good: false });
			const run = start(...args);
			await answers(A);
			assert.deepEqual(shelf.current(), { now: A, before: null, good: true, failed: { [B]: 1 } }, how);
			assert.deepEqual(log().map((line) => line.split(" ")[0]), [B, A]);
			await ask("/end");
			assert.equal((await run.ended).code, 0);
		}
	}
});

test("one that is told to stop while it is watched did not fall", TIME, async (t) => {
	const { home, shelf, start, log } = await runner(t);
	makeVersion(home, A);
	makeVersion(home, B, { how: "empty" });
	shelf.say({ now: B, before: A, good: false });
	const run = start();
	await until(() => log().length === 1 && existsSync(join(home, "..", "data", "port")), "it to start");
	await start("--stop").ended;
	assert.equal((await run.ended).code, 0);
	await sleep(500);
	assert.deepEqual(log(), [`${B} --icon`]);
	assert.equal(shelf.current().now, B);
});

test("without its file, or with a broken version, it still starts, and it says so when there is none", TIME, async (t) => {
	const { home, shelf, start, answers, ask } = await runner(t);
	const nothing = await start().ended;
	assert.equal(nothing.code, 1);
	assert.match(nothing.said, /no version/);
	makeVersion(home, A);
	const b = makeVersion(home, B);
	put(shelf.at("current.json"), "{");
	await start().ended;
	await answers(B);
	assert.deepEqual(shelf.current(), { now: B, before: null, good: true });
	await ask("/end");
	shelf.say({ now: B, before: A, good: true });
	writeFileSync(join(b, "made.json"), "");
	await start().ended;
	await answers(A);
	assert.equal(shelf.current().now, A);
});

test("removing takes all versions, also one that runs, and leaves what is not ours", TIME, async (t) => {
	const { home, shelf, start, answers, ask } = await runner(t);
	for (const name of [A, B, C]) makeVersion(home, name);
	shelf.say({ now: B, before: A, good: true });
	put(shelf.at("mine.txt"));
	await start().ended;
	await answers(B);
	assert.equal((await start("--remove").ended).code, 0);
	assert.equal(await ask("/alive"), null);
	assert.deepEqual(everything(shelf.folder), ["mine.txt"]);
});
