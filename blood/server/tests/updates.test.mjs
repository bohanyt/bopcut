// Newer versions of the editor: what is fetched, what is refused, and what is left when the power fails or the disk is
// full (app/updates.js). The key is made here and thrown away.
//   SMALL_DISK=FOLDER    an empty disk of 32 to 64 MB, for the check of a full one
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { brotliCompressSync, constants } from "node:zlib";
import { choose } from "../../app/choose.js";
import { putWindow } from "../../app/own-window.js";
import { NODE, Shelf } from "../../app/shelf.js";
import { saidOf, SYSTEM, Updates } from "../../app/updates.js";
import { indonesianOf } from "../../web/refusals.js";
import { tempRoot } from "./setup.mjs";
import { A, B, C, EDITOR, everything, id, linkFolder, makeHome, makeVersion, put, runner, STOP } from "./shelf-kit.mjs";

const TIME = { timeout: 120000 };
const pair = () => {
	const { publicKey, privateKey } = generateKeyPairSync("ed25519");
	return { key: publicKey.export({ format: "der", type: "spki" }).toString("base64"), privateKey };
};
const ours = pair();
const hashOf = (bytes) => createHash("sha256").update(bytes).digest("hex");
const NODE_FILE = "this is node";

/** What a version brings, as `[path, bytes]` for each archive. */
const partsOf = (name, more = []) => [
	[[NODE, Buffer.from(NODE_FILE)]],
	[["notices/LICENSE", Buffer.from("free")], ["blood/node_modules/a/b.js", Buffer.from("export {};")], ["blood/node_modules/a/empty.js", Buffer.alloc(0)]],
	[["blood/app/app.js", Buffer.from(EDITOR)], ["blood/app/start.js", Buffer.from(STOP)], ["blood/app/how.txt", Buffer.from("answers")], ["blood/package.json", Buffer.from('{"type":"module"}')], ["blood/empty.txt", Buffer.alloc(0)], ["blood/core.wasm", Buffer.concat([Buffer.from(name), randomBytes(200000)])], ...more],
];

/** The files of a release by their addresses. `change` gets the list before it is signed, `bodies` the unpacked archives. */
function release(name, { change = (list) => list, bodies = (body) => body, parts = partsOf(name), signer = ours } = {}) {
	const files = new Map();
	const archives = parts.map((some, i) => {
		const packed = brotliCompressSync(bodies(Buffer.concat(some.map(([, bytes]) => bytes)), i), { params: { [constants.BROTLI_PARAM_QUALITY]: 1 } });
		files.set(`/${hashOf(packed)}.br`, packed);
		return { bytes: packed.length, sha256: hashOf(packed), files: some.map(([path, bytes]) => [path, bytes.length, hashOf(bytes)]) };
	});
	const list = Buffer.from(JSON.stringify(change({ v: 1, id: name, system: SYSTEM, starter: 1, format: 1, news: { en: ["Better"], id: ["Lebih baik"] }, archives })));
	files.set("/newest.json", list);
	files.set("/newest.json.sig", Buffer.from(sign(null, list, signer.privateKey).toString("base64")));
	return files;
}

/** A place on this computer that releases lie at. `site.files` is what is there now, `site.asked` what was asked for. */
async function makeSite(t) {
	const site = { files: new Map(), asked: [], headers: [] };
	const server = http.createServer((request, response) => {
		site.asked.push(request.url);
		site.headers.push(request.headers);
		const bytes = site.files.get(request.url);
		if (site.answer?.(request, response, bytes)) return undefined;
		if (!bytes) return response.writeHead(404).end();
		// In two parts, so that there is a middle.
		response.write(bytes.subarray(0, bytes.length >> 1));
		setTimeout(() => response.end(bytes.subarray(bytes.length >> 1)), 20);
	});
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	t.after(() => (server.closeAllConnections(), server.close()));
	site.source = { url: `http://127.0.0.1:${server.address().port}/newest.json`, key: ours.key };
	return site;
}

/** A program with version A of the made-up editor, which looks at `site`. */
async function makeProgram(t, site, { home, spare = 0, quiet } = {}) {
	const own = home ?? (await makeHome());
	const shelf = new Shelf(own);
	makeVersion(own, A, { more: { "notices/LICENSE": "free", "blood/node_modules/a/b.js": "export {};", "blood/node_modules/a/empty.js": "" } });
	shelf.say({ now: A, before: null, good: true });
	const data = await tempRoot();
	const log = [];
	const updates = new Updates({ shelf, id: A, source: site?.source, data, spare, quiet, say: (line) => log.push(line) });
	t.after(() => updates.close());
	return { home: own, shelf, updates, log, data, node: join(own, "app", NODE) };
}

test("a newer version is fetched, and only what is another; it waits for the person", TIME, async (t) => {
	const site = await makeSite(t);
	const { updates, shelf, log, node, home } = await makeProgram(t, site);
	writeFileSync(node, NODE_FILE);
	const before = everything(shelf.at(A));
	site.files = release(B);
	await updates.look();
	assert.deepEqual(log, [`Fetching version ${B}, 0.2 MB.`, `Version ${B} is here.`]);
	assert.equal(site.asked.length, 3, "the signature, the list, and the program");
	assert.deepEqual(readdirSync(shelf.folder).sort(), [A, B, "current.json"]);
	assert.equal(updates.waits(), B);
	assert.equal(shelf.stranger(B), null);
	assert.equal(shelf.current().now, A, "nothing is changed by it");
	assert.deepEqual(everything(shelf.at(A)), before);
	assert.equal(readFileSync(shelf.at(B, NODE), "utf8"), NODE_FILE);
	assert.equal(statSync(shelf.at(B, NODE)).ino, statSync(node).ino, "a second name");
	assert.equal(shelf.nodeOf(B), shelf.at(B, NODE));
	assert.deepEqual(JSON.parse(readFileSync(shelf.at(B, "made.json"), "utf8")).news, { en: ["Better"], id: ["Lebih baik"] });
	// The same again: one small file is asked for.
	await updates.look();
	assert.equal(site.asked.length, 4);
	assert.equal(site.asked.at(-1), "/newest.json.sig");
	// Its folder is gone, taken away by a hand or a scanner: it is brought again.
	rmSync(shelf.at(B), { recursive: true });
	await updates.look();
	assert.equal(updates.waits(), B);
	assert.equal(shelf.stranger(B), null);
	// Nothing of the person or the computer goes out.
	for (const headers of site.headers) assert.deepEqual(Object.keys(headers).filter((name) => !["host", "connection", "accept", "accept-language", "accept-encoding", "sec-fetch-mode", "user-agent", "cache-control", "pragma"].includes(name)), []);
	assert.ok(site.headers.every((headers) => headers["user-agent"] === "node" && headers["accept-language"] === "*"));
	// A still newer one takes its place.
	site.files = release(C);
	await updates.look();
	assert.equal(updates.waits(), C);
	await updates.tidy();
	assert.deepEqual(shelf.whole().sort(), [A, C]);
	assert.ok(existsSync(join(home, "app", "start.js")));
});

test("the window of the version that runs takes the place of another one, forwards and back", TIME, async (t) => {
	const { home, shelf, updates, log } = await makeProgram(t, null);
	const windowOf = (name) => ({ "window/bopcut.exe": `exe of ${name}`, "window/Some.Part.dll": "the same dll", "window/bopcut.exe.config": `config of ${name}`, "window/else.js": "not a part of it" });
	const now = () => Object.fromEntries(readdirSync(home).filter((name) => name !== "app" && name !== "versions").filter((name) => !name.includes(".old")).sort().map((name) => [name, readFileSync(join(home, name), "utf8")]));
	const has = (name) => ({ "Some.Part.dll": "the same dll", "bopcut.exe": `exe of ${name}`, "bopcut.exe.config": `config of ${name}` });
	// A version without one changes nothing.
	writeFileSync(join(home, "bopcut.exe"), "exe of A");
	await updates.tidy();
	assert.deepEqual([now(), log], [{ "bopcut.exe": "exe of A" }, []]);
	makeVersion(home, B, { more: windowOf("B") });
	makeVersion(home, C, { more: windowOf("C") });
	assert.equal(putWindow(shelf, B), true);
	assert.deepEqual(now(), has("B"));
	assert.equal(readFileSync(join(home, "bopcut.exe.old"), "utf8"), "exe of A", "the one before stays until the next start");
	assert.equal(putWindow(shelf, B), false, "it is there already");
	assert.ok(!existsSync(join(home, "bopcut.exe.old")));
	assert.equal(putWindow(shelf, C), true);
	assert.deepEqual(now(), has("C"));
	assert.equal(putWindow(shelf, B), true);
	// One that is still in use, as a folder here, which can't be deleted as a file: nothing is half done.
	const held = [".old", ".old2", ".old3"].map((end) => join(home, `bopcut.exe${end}`));
	putWindow(shelf, B);
	for (const one of held) mkdirSync(one);
	assert.equal(putWindow(shelf, C), false);
	for (const one of held.slice(1)) rmdirSync(one);
	// With another name free it goes: forwards and back while one window is open.
	assert.equal(putWindow(shelf, C), true);
	assert.equal(putWindow(shelf, B), true);
	rmdirSync(held[0]);
	assert.deepEqual(now(), has("B"));
	// A file of the version is not the one of its list: the window stays as it is.
	writeFileSync(shelf.at(C, "window", "bopcut.exe"), "another");
	assert.throws(() => putWindow(shelf, C), /not the one of the list/);
	assert.deepEqual(now(), has("B"));
	// The editor does it itself, for the version that runs and came up.
	makeVersion(home, A, { more: windowOf("A") });
	shelf.say({ now: A, before: B, good: false });
	await updates.tidy();
	assert.deepEqual(now(), has("B"));
	shelf.say({ now: A, before: B, good: true });
	await updates.tidy();
	assert.deepEqual(now(), has("A"));
	assert.match(log.join("\n"), /opens the next time/);
});

test("switched off it asks nobody, and without an address there is nothing to look at", TIME, async (t) => {
	const site = await makeSite(t);
	const { updates, data } = await makeProgram(t, site);
	site.files = release(B);
	await updates.turn(false);
	assert.deepEqual(readdirSync(data), ["updates.json"]);
	await updates.look();
	assert.deepEqual([site.asked.length, await updates.isOn(), updates.waits()], [0, false, null]);
	await updates.turn(true);
	await updates.look();
	assert.equal(updates.waits(), B);
	const without = await makeProgram(t, null);
	await without.updates.look();
	makeVersion(without.home, B);
	assert.deepEqual([without.log, without.updates.waits()], [[], null]);
	await without.updates.tidy();
	assert.deepEqual(without.shelf.whole(), [A]);
});

/** Changes one byte in the middle. */
const flip = (bytes) => {
	const other = Buffer.from(bytes);
	other[other.length >> 1] ^= 1;
	return other;
};
const program = (list) => list.archives[2];
const REFUSED = {
	"another key": [() => release(B, { signer: pair() }), /signature is not ours/],
	"a changed byte in the list": [() => { const files = release(B); return files.set("/newest.json", flip(files.get("/newest.json"))); }, /signature is not ours/],
	"no signature": [() => { const files = release(B); files.delete("/newest.json.sig"); return files; }, /answered 404/],
	"a signature that is none": [() => release(B).set("/newest.json.sig", Buffer.from("x")), /signature is not ours/],
	"an older version": [() => release(id(3)), /older/],
	"another system": [() => release(B, { change: (list) => ({ ...list, system: "other-x64" }) }), /for other-x64/],
	"a list of another format": [() => release(B, { change: (list) => ({ ...list, v: 2 }) }), /format 2/],
	"a newer starter": [() => release(B, { change: (list) => ({ ...list, starter: 2 }) }), /newer setup/],
	"a name that leads out": [() => release(B, { change: (list) => ({ ...list, id: "../8-abcdef012345" }) }), /no name/],
	"a changed byte in an archive": [() => { const files = release(B); const path = [...files.keys()][2]; return files.set(path, flip(files.get(path))); }, /archive is not the one/],
	"an archive that is cut off": [() => { const files = release(B); const path = [...files.keys()][2]; return files.set(path, files.get(path).subarray(0, 1000)); }, /archive is not the one/],
	"an archive that goes on": [() => { const files = release(B); const path = [...files.keys()][2]; return files.set(path, Buffer.concat([files.get(path), Buffer.alloc(1000)])); }, /larger than the list/],
	"an archive that is not there": [() => { const files = release(B); files.delete([...files.keys()][2]); return files; }, /answered 404/],
	"a changed byte in a file": [() => release(B, { bodies: (body, i) => (i === 2 ? flip(body) : body) }), /not the one of the list/],
	"more than the list says": [() => release(B, { bodies: (body, i) => (i === 2 ? Buffer.concat([body, Buffer.from("more")]) : body) }), /more in an archive/],
	"less than the list says": [() => release(B, { bodies: (body, i) => (i === 2 ? body.subarray(0, -5) : body) }), /less in an archive/],
	"a file less than the list says": [() => release(B, { change: (list) => (program(list).files.push(["blood/late.js", 4, hashOf("late")]), list) }), /less in an archive/],
	"an empty file less, and one that is not empty": [() => release(B, { change: (list) => (program(list).files.splice(4, 1, ["blood/empty.txt", 0, hashOf("x")]), list) }), /not the one of the list/],
	"a file more than the list says": [() => release(B, { change: (list) => (program(list).files.pop(), list) }), /more in an archive/],
	"no program in it": [() => release(B, { parts: partsOf(B).slice(0, 2) }), /no whole version/],
	"one file twice": [() => release(B, { change: (list) => (list.archives[1].files.push(["blood/empty.txt", 0, hashOf("")]), list) }), /one twice/],
};
for (const path of ["../../mine.js", "blood/../../mine.js", "/mine.js", "C:/mine.js", "C:mine.js", "blood\\..\\..\\mine.js", "//server/mine.js", "blood/mine.js:stream", "made.json", "BLOOD/app/app.js", "blood/app/app.js/x", "blood/con.js"])
	REFUSED[`the path ${path}`] = [() => release(B, { parts: partsOf(B, [[path, Buffer.from("mine")]]) }), /no version may have/];

test("whatever is not as the signed list says is refused, with a line in the log, and leaves nothing", TIME, async (t) => {
	const site = await makeSite(t);
	const { updates, shelf, log, home } = await makeProgram(t, site);
	const outside = join(home, "..");
	const before = everything(outside);
	for (const [what, [make, why]] of Object.entries(REFUSED)) {
		site.files = make();
		log.length = 0;
		await updates.look();
		const said = log.filter((line) => !line.startsWith("Fetching"));
		assert.equal(said.length, 1, `${what}: ${log.join(" | ")}`);
		assert.match(said[0], /^No update: /, what);
		assert.match(said[0], why, what);
		assert.deepEqual(everything(outside), before, what);
		assert.deepEqual(shelf.current(), { now: A, before: null, good: true }, what);
	}
	// And the next look takes one that is right.
	site.files = release(B);
	await updates.look();
	assert.equal(updates.waits(), B);
});

test("a person reads what it means for them, in both languages, and never that an older one is the newest", TIME, async (t) => {
	const site = await makeSite(t);
	const { updates, shelf, log, home } = await makeProgram(t, site, { quiet: 400 });
	const reads = async (what, files, line) => {
		site.files = files;
		const why = await updates.look({ asked: true });
		if (line === null) return assert.equal(why, null, what);
		assert.match(why ?? "", line, what);
		assert.match(why, /^[A-Z].*[a-z]/, what);
		assert.ok(indonesianOf(why), `${what}: "${why}" has no Indonesian line`);
		return undefined;
	};
	const AWAY = /does not answer now/;
	const WRONG = /no whole version/;
	await reads("nothing there", new Map(), AWAY);
	await reads("a page to log in to the network", new Map(["/newest.json", "/newest.json.sig"].map((path) => [path, Buffer.from("<p>Log in</p>".repeat(200))])), WRONG);
	for (const what of ["another key", "a changed byte in an archive", "a changed byte in a file", "an archive that is cut off"]) await reads(what, REFUSED[what][0](), WRONG);
	await reads("an older version", release(id(3)), null);
	await reads("a newer starter", REFUSED["a newer starter"][0](), /Get its installer/);
	// It ends in the middle, and it says nothing at all.
	const isArchive = ({ url }) => url.endsWith(".br");
	site.answer = (request, response, bytes) => isArchive(request) && (response.writeHead(200, { "content-length": bytes.length }), response.write(bytes.subarray(0, 100)), setTimeout(() => response.destroy(), 20), true);
	await reads("cut off in the middle", release(B), AWAY);
	for (const silent of [() => true, isArchive, (request, response, bytes) => isArchive(request) && response.write(bytes.subarray(0, 100))]) {
		site.answer = (...all) => (silent(...all), silent === isArchive ? isArchive(all[0]) : silent.length === 3 ? isArchive(all[0]) : true);
		const from = Date.now();
		await reads("silent", release(B), AWAY);
		assert.ok(Date.now() - from < 5000, "it is not waited for for long");
	}
	assert.deepEqual(readdirSync(shelf.folder).sort(), [A, "current.json"]);
	// Slow is not silent.
	const seen = new Set();
	const look = setInterval(() => updates.comes && seen.add(updates.comes.bytes), 20);
	site.answer = (request, response, bytes) => {
		if (!isArchive(request)) return false;
		const step = Math.ceil(bytes.length / 8);
		let at = 0;
		const clock = setInterval(() => (response.write(bytes.subarray(at, (at += step))), at >= bytes.length && (clearInterval(clock), response.end())), 100);
		return true;
	};
	await reads("slow", release(B), null);
	clearInterval(look);
	assert.equal(updates.waits(), B);
	assert.ok(seen.size > 3, "how far it is can be seen");
	assert.equal(updates.comes, null);
	site.answer = null;
	// It was left, or it did not come up.
	shelf.say({ now: A, before: B, good: true, left: 8 });
	for (const _ of [1, 2]) await reads("the one that was left", release(B), /went back from/);
	shelf.say({ now: A, before: null, good: true, failed: { [B]: 2 } });
	for (const _ of [1, 2]) await reads("the one that did not start", release(B), /did not start/);
	shelf.say({ now: A, before: null, good: true });
	// Nobody may write there. Whoever checks may be somebody who may: a folder stands in the way.
	const nobody = release(C);
	for (const path of nobody.keys()) if (path.endsWith(".br")) mkdirSync(shelf.at(`.get-${path.slice(1, -3)}`));
	await reads("something in the way", nobody, /^This did not work: EEXIST$/);
	for (const path of nobody.keys()) if (path.endsWith(".br")) rmdirSync(shelf.at(`.get-${path.slice(1, -3)}`));
	for (const code of ["ENOSPC", "EACCES"]) assert.ok(indonesianOf(saidOf({ code })), code);
	const small = new Updates({ shelf, id: A, source: site.source, data: home, spare: 1e15, say: (line) => log.push(line) });
	assert.match(indonesianOf(await small.look({ asked: true })), /butuh ruang kosong \d+ MB/);
});

test("an editor that is open for weeks gathers no versions, and keeps the one that was pressed for", TIME, async (t) => {
	const site = await makeSite(t);
	const { updates, shelf } = await makeProgram(t, site);
	await updates.tidy();
	for (let number = 8; number < 14; number += 1) {
		site.files = release(id(number));
		await updates.look();
		assert.deepEqual(shelf.whole().sort(), [A, id(number)].sort());
	}
	updates.taking = id(13);
	site.files = release(id(14));
	await updates.look();
	assert.deepEqual(shelf.whole().sort(), [A, id(13), id(14)].sort());
});

test("a version that came is there also when something still reads in what was fetched", TIME, async (t) => {
	const site = await makeSite(t);
	const { updates, shelf, log } = await makeProgram(t, site);
	// Only Windows refuses to delete a file that is read: here one that can't be deleted stands for it.
	shelf.fetched = () => [`.get-${"0".repeat(64)}`];
	let isTold = false;
	updates.here = () => (isTold = true);
	site.files = release(B);
	assert.equal(await updates.look({ asked: true }), null, log.join(" | "));
	assert.deepEqual([updates.waits(), isTold], [B, true]);
	await updates.tidy();
	assert.match(log.at(-1), /stays for now: ENOENT/);
});

test("a link that somebody puts in the way is not written through", TIME, async (t) => {
	const site = await makeSite(t);
	const { updates, shelf, home } = await makeProgram(t, site);

	const far = join(home, "..", "far");
	put(join(far, "dear.txt"));
	linkFolder(far, shelf.at(`.new-${B}`));
	site.files = release(B);
	await updates.look();
	assert.deepEqual(everything(far), ["dear.txt"]);
	assert.equal(updates.waits(), null);
});

test("the power fails at every place where something is written: the next start works, and the next look brings it", TIME, async (t) => {
	const site = await makeSite(t);
	const places = ["fetch-half", "fetched", "unpack-half", "unpacked", "checked", "named"];
	for (const place of places) {
		const one = await runner(t);
		makeVersion(one.home, A);
		one.shelf.say({ now: A, before: null, good: true });
		// Its Node.js is a real one here: the version is started by it.
		const node = readFileSync(one.shelf.nodeOf(A));
		const parts = partsOf(B);
		parts[0] = [[NODE, node]];
		site.files = release(B, { parts });
		const code = `
			import { Shelf } from ${JSON.stringify(new URL("../../app/shelf.js", import.meta.url).href)};
			import { Updates } from ${JSON.stringify(new URL("../../app/updates.js", import.meta.url).href)};
			const updates = new Updates({ shelf: new Shelf(${JSON.stringify(one.home)}), id: "${A}", source: ${JSON.stringify(site.source)}, data: ${JSON.stringify(one.home)}, spare: 0 });
			await updates.look();`;
		const { signal, status } = await run(code, { BOPCUT_NEXT_FAULT: place });
		assert.ok(signal || status, `${place}: it was killed`);
		assert.deepEqual(one.shelf.whole().sort(), place === "named" ? [A, B] : [A], place);
		assert.equal(choose(one.shelf.current(), one.shelf.whole()).id, A);
		await one.start().ended;
		await one.answers(A);
		await one.ask("/end");
		const log = [];
		const updates = new Updates({ shelf: one.shelf, id: A, source: site.source, data: one.home, spare: 0, say: (line) => log.push(line) });
		await updates.tidy();
		assert.deepEqual(readdirSync(one.shelf.folder).sort(), place === "named" ? [A, B, "current.json"] : [A, "current.json"], place);
		await updates.look();
		assert.equal(updates.waits(), B, `${place}: ${log.join(" | ")}`);
		// Taken, and it starts, whole.
		one.shelf.say({ now: B, before: A, good: false });
		await one.start().ended;
		await one.answers(B);
		assert.deepEqual(one.shelf.current(), { now: B, before: A, good: true });
		await one.ask("/end");
	}
});

/** Runs code in a process of its own. */
async function run(code, env) {
	const child = spawn(process.execPath, ["--input-type=module", "-e", code], { env: { ...process.env, ...env }, stdio: "inherit" });
	return new Promise((done) => child.on("close", (status, signal) => done({ status, signal })));
}

test("two editors of one program: one fetches, and a version that runs is not deleted", TIME, async (t) => {
	const site = await makeSite(t);
	const first = await makeProgram(t, site);
	const log = [];
	const second = new Updates({ shelf: first.shelf, id: A, source: site.source, data: await tempRoot(), spare: 0, say: (line) => log.push(line) });
	site.files = release(B);
	await Promise.all([first.updates.look(), second.look()]);
	assert.equal(second.waits(), B);
	assert.equal([...log, ...first.log].filter((line) => /another editor is at it/.test(line)).length, 1);
	// One that tidies up while it fetches does both.
	site.files = release(C);
	first.log.length = 0;
	await Promise.all([first.updates.look(), first.updates.tidy(), first.updates.tidy()]);
	assert.deepEqual([first.updates.waits(), first.log.filter((line) => /another editor/.test(line))], [C, []]);
	first.shelf.clear([C], assert.fail);
	// A runs with other data while this program is at C, with B before it.
	makeVersion(first.home, B);
	makeVersion(first.home, C);
	first.shelf.say({ now: C, before: B, good: true });
	const said = await second.look({ asked: true });
	assert.match(said, /already/, "the one that still runs A does not call that the newest");
	assert.ok(indonesianOf(said));
	const old = new Updates({ shelf: first.shelf, id: A, source: null, data: await tempRoot() });
	old.start();
	await new Promise((done) => setTimeout(done, 200));
	const now = new Updates({ shelf: first.shelf, id: C, source: site.source, data: await tempRoot() });
	await now.tidy();
	assert.deepEqual(first.shelf.whole().sort(), [A, B, C]);
	await old.close();
	await now.tidy();
	assert.deepEqual(first.shelf.whole().sort(), [B, C]);
});

test("without room on the disk nothing is fetched", TIME, async (t) => {
	const site = await makeSite(t);
	const { updates, log, shelf } = await makeProgram(t, site, { spare: 1e15 });
	site.files = release(B);
	await updates.look();
	assert.match(log.join(), /^No update: the disk has too little room: \d+ MB are needed\.$/);
	assert.deepEqual(site.asked, ["/newest.json.sig", "/newest.json"]);
	assert.deepEqual(readdirSync(shelf.folder).sort(), [A, "current.json"]);
});

test("a disk that fills up while it is fetched and while it is unpacked", { ...TIME, skip: process.env.SMALL_DISK ? false : "needs SMALL_DISK" }, async (t) => {
	const site = await makeSite(t);
	const home = await makeHome(process.env.SMALL_DISK);
	const { updates, log, shelf } = await makeProgram(t, site, { home, spare: -1e15 });
	const before = everything(home);
	const LARGE = 80 << 20;
	for (const [what, bytes] of [["fetched", randomBytes(LARGE)], ["unpacked", Buffer.alloc(LARGE)]]) {
		log.length = 0;
		site.files = release(B, { parts: partsOf(B, [["blood/large.bin", bytes]]) });
		await updates.look();
		assert.equal(log.at(-1), "No update: the disk is full.", what);
		assert.deepEqual(everything(home), before, what);
		assert.equal(choose(shelf.current(), shelf.whole()).id, A);
	}
	site.files = release(B);
	await updates.look();
	assert.equal(updates.waits(), B);
});
