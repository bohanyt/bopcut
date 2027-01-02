// The folder of the versions, what is deleted there and what never is (app/shelf.js), and the starter (app/starter.js).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { isList, isPath, NODE, Shelf } from "../../app/shelf.js";
import { sleep, until } from "./setup.mjs";
import { A, B, C, everything, id, linkFolder, makeHome, makeVersion, put, runner } from "./shelf-kit.mjs";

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

test("a new version that falls, says nothing, has no first page or falls a moment later: the one before is back by itself", TIME, async (t) => {
	for (const how of ["falls", "silent", "empty", "falls later"]) {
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

test("the one before is back also when nothing can be written down, as on a full disk, and the editor goes on", TIME, async (t) => {
	for (const how of ["falls", "answers"]) {
		for (const args of [[], ["--here"]]) {
			const { home, shelf, start, answers, ask } = await runner(t);
			makeVersion(home, A);
			makeVersion(home, B, { how });
			shelf.say({ now: B, before: A, good: false });
			// A folder in the place of the file: whoever writes gets an error.
			mkdirSync(shelf.at("current.json.part"));
			const run = start(...args);
			const comes = how === "falls" ? A : B;
			await answers(comes);
			if (args.length) {
				// It is started again when it asks for that.
				await sleep(500);
				const { process: one } = await ask("/alive");
				await ask("/again");
				await until(async () => ((await ask("/alive"))?.process ?? one) !== one, `${how}: it to start again`);
				await answers(comes);
				await ask("/end");
			}
			assert.equal((await run.ended).code, 0, `${how} ${args}`);
		}
	}
});

test("the one before is back when the program of the new one can't be started", TIME, async (t) => {
	// Windows says so at once, and Linux does when somebody still writes the file. Without the right to start it the word comes later.
	for (const how of ["at once", "later"]) {
		if (how === "later" && process.platform === "win32") continue;
		for (const args of [[], ["--here"]]) {
			const { home, shelf, start, answers, ask } = await runner(t);
			makeVersion(home, A);
			makeVersion(home, B);
			writeFileSync(shelf.at(B, NODE), "no program", { mode: how === "later" ? 0o644 : 0o755 });
			const writes = how === "at once" && process.platform !== "win32" ? openSync(shelf.at(B, NODE), "r+") : null;
			shelf.say({ now: B, before: A, good: false });
			const run = start(...args);
			await answers(A);
			assert.deepEqual(shelf.current(), { now: A, before: null, good: true, failed: { [B]: 1 } }, `${how} ${args}`);
			await ask("/end");
			assert.equal((await run.ended).code, 0, `${how} ${args}`);
			if (writes !== null) closeSync(writes);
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
