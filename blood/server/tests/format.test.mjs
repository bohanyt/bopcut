// The format of projects has one number for all that is written into a project's folder (server/format.js).
// And what two versions of the editor with different numbers do with one project.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { mkdir, rename as renameFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { makeProject, rename } from "../../web/host/tests/made-up.mjs";
import { fromBefore, named } from "../bundle.js";
import { FORMAT } from "../format.js";
import { isNewer } from "../store.js";
import { Versions } from "../versions.js";
import { allSettled, fileText, makeHost, makeRooms, makeSeat, newProject, soon, tempRoot, textOf } from "./setup.mjs";

/** What each number stands for. A new line belongs here whenever one of these numbers changes, and FORMAT goes up. */
const STANDS_FOR = { 1: { "project/project.blood MULTICAM_VERSION": 32, "project/project.blood VERSION": 31, "project/wire.blood STEP_FORMAT": 1, "project/keep.blood HISTORY_FORMAT": 1, "server/store.js LOG_FORMAT": 1 } };

test("the number of the format goes up with each of its parts", () => {
	const said = STANDS_FOR[FORMAT];
	assert.ok(said, `there is no line here for format ${FORMAT}`);
	for (const [where, value] of Object.entries(said)) {
		const [file, name] = where.split(" ");
		const text = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
		const found = new RegExp(`\\b${name}(?:: \\w+)? = (\\d+)`).exec(text);
		assert.equal(Number(found?.[1]), value, `${where} is another now: FORMAT goes up by one, and gets a line here`);
	}
});

const TIME = { timeout: 60000 };
const [OLD, NEW] = [FORMAT, FORMAT + 1];
/** Every file under a folder with its sum. A lock is written by who opens a project, and only then. */
const sums = (folder, { locks = true } = {}) =>
	Object.fromEntries(
		readdirSync(folder, { recursive: true, withFileTypes: true })
			.filter((one) => one.isFile() && (locks || !one.name.startsWith("lock-")))
			.map((one) => join(one.parentPath, one.name))
			.map((path) => [path.slice(folder.length).replaceAll("\\", "/"), createHash("sha256").update(readFileSync(path)).digest("hex")]),
	);
async function edited(rooms, id, name) {
	const seat = makeSeat(rooms, id, `tab-${name}`);
	await soon(seat.join(), "the tab to join");
	seat.run("Name", [rename("c1", name)]);
	await allSettled(await rooms.open(id), [seat]);
	seat.leave();
}

test("a newer version keeps what the older one wrote before its first step, and the older one leaves the project alone after it", TIME, async (t) => {
	const root = await tempRoot(t);
	await newProject(root, "p", makeProject(4));
	const older = makeRooms(root, { format: OLD });
	await edited(older, "p", "first");
	await older.close();
	const text = await fileText(root, "p");
	assert.match(text, /"first"/);
	const before = sums(`${root}/p`, { locks: false });

	// Looking at it changes nothing.
	const newer = makeRooms(root, { format: NEW });
	t.after(() => newer.close());
	await (await newer.open("p")).close();
	assert.deepEqual(sums(`${root}/p`, { locks: false }), before);
	assert.equal(await isNewer(`${root}/p`, OLD), false);

	const told = [];
	const looks = makeSeat(newer, "p", "looks", { onTell: ({ kind }) => told.push(kind) });
	await soon(looks.join(), "the one who looks to join");
	await edited(newer, "p", "second");
	await edited(newer, "p", "third");
	assert.deepEqual(told, ["versions"]);
	looks.leave();
	const versions = new Versions({ root });
	assert.deepEqual(versions.list("p").map(({ id, kind, format }) => ({ id, kind, format })), [{ id: "v1", kind: "update", format: OLD }]);
	assert.equal(versions.text("p", "v1").toString("utf8"), text);
	await newer.close();
	assert.equal(await isNewer(`${root}/p`, OLD), true);
	assert.equal(await isNewer(`${root}/p`, NEW), false);

	// Back in the older one: not a byte is another, and it says why.
	const after = sums(`${root}/p`);
	const again = makeRooms(root, { format: OLD });
	t.after(() => again.close());
	await assert.rejects(again.open("p"), /newer version of the editor/);
	assert.equal(await again.isNewer("p"), true);
	const [one] = await named(root, ["p"], OLD);
	assert.deepEqual([one.newer, one.before], [true, true]);
	const made = await fromBefore(root, "p", { name: "Film (before the update)", makeHost, format: OLD });
	assert.deepEqual(made, { id: "p-before", made: true });
	assert.deepEqual(await fromBefore(root, "p", { makeHost, format: OLD }), { id: "p-before", made: false }, "once");
	assert.deepEqual(sums(`${root}/p`), after);
	const beside = await again.open("p-before");
	assert.match(textOf(beside.host), /"first"/);
	assert.doesNotMatch(textOf(beside.host), /"second"/);
	const list = await named(root, await again.list(), OLD);
	assert.deepEqual(list.map(({ id, newer: is = false }) => [id, is]).sort(), [["p", true], ["p-before", false]]);
	assert.equal(list.find(({ id }) => id === "p-before").name, "Film (before the update)");
	await edited(again, "p-before", "fourth");
	assert.deepEqual(sums(`${root}/p`), after);

	// And the newer one goes on with its own.
	const last = makeRooms(root, { format: NEW });
	t.after(() => last.close());
	assert.match(textOf((await last.open("p")).host), /"third"/);
	await edited(last, "p", "fifth");
	assert.equal(new Versions({ root }).list("p").length, 1);
});

test("a project that a newer version made is left alone too, also half way through a save", TIME, async (t) => {
	const root = await tempRoot(t);
	const newer = makeRooms(root, { format: NEW });
	await newer.create("made", makeProject(3));
	await newer.create("half", makeProject(3));
	await edited(newer, "half", "first");
	await newer.close();
	// The power went between the two names of a save: the new log is still beside the one from before.
	await renameFile(`${root}/half/steps.log`, `${root}/half/steps.log.new`);
	await writeFile(`${root}/half/steps.log`, `{"k":"start","v":1,"line":"a","last":0,"answered":[],"text":"other"}\n`);
	const before = sums(root);
	const older = makeRooms(root, { format: OLD });
	t.after(() => older.close());
	for (const id of ["made", "half"]) {
		await assert.rejects(older.open(id), /newer version of the editor/);
		assert.equal(await older.isNewer(id), true, id);
		await assert.rejects(fromBefore(root, id, { makeHost, format: OLD }), /no earlier text/);
	}
	assert.deepEqual(sums(root), before);
	const again = makeRooms(root, { format: NEW });
	t.after(() => again.close());
	assert.match(textOf((await again.open("half")).host), /"first"/);
});

test("the files of a project come along with its text from before, and the ones it has stay", TIME, async (t) => {
	const root = await tempRoot(t);
	const older = makeRooms(root, { format: OLD });
	await older.create("p", makeProject(2));
	await older.close();
	for (const folder of ["media", "kept", "words"]) await mkdir(`${root}/p/${folder}`);
	await writeFile(`${root}/p/media/take.mp4`, "a take");
	await writeFile(`${root}/p/words/take.json`, "[]");
	await writeFile(`${root}/p/kept/media.json`, JSON.stringify({ files: [{ id: "take", path: `${root}/p/media/take.mp4`, copied: true }, { id: "far", path: "/films/far.mp4" }] }));
	const newer = makeRooms(root, { format: NEW });
	await edited(newer, "p", "first");
	await newer.close();
	const before = sums(`${root}/p`);
	const { id } = await fromBefore(root, "p", { makeHost, format: OLD });
	assert.equal(readFileSync(`${root}/${id}/media/take.mp4`, "utf8"), "a take");
	assert.equal(readFileSync(`${root}/${id}/words/take.json`, "utf8"), "[]");
	assert.deepEqual(JSON.parse(readFileSync(`${root}/${id}/kept/media.json`, "utf8")).files.map(({ path }) => path), [`${root}/${id}/media/take.mp4`, "/films/far.mp4"]);
	assert.deepEqual(sums(`${root}/p`), before);
});
