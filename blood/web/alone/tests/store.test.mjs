// The projects of a browser, on a folder of the disk that stands for its own files:
//   node --test blood/web/alone/tests/store.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SPARE, Store, troubleOf } from "../store.js";
import { Disk, Locks } from "./disk.mjs";

const bytes = (text) => new TextEncoder().encode(text);
const project = (name, more = "") => bytes(JSON.stringify({ metadata: { id: "new", name, duration: 240_000 }, settings: { canvasSize: { width: 1080, height: 1920 } }, more }));
/** An error as the page hears of it. */
const kind = (wanted) => (error) => troubleOf(error).kind === wanted;
const read = ({ text }) => JSON.parse(new TextDecoder().decode(text));

/** A place on the disk, and `page()` for one more page that uses it: with a disk of its own, which can be told to fail. */
function place(t) {
	const path = mkdtempSync(join(tmpdir(), "alone-"));
	t.after(() => rmSync(path, { recursive: true, force: true }));
	const locks = new Locks();
	let day = 0;
	return {
		path,
		page(room = null) {
			const disk = new Disk(path);
			const store = new Store({ root: async () => disk.root, locks, room: async () => room, now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, day++)).toISOString() });
			return { disk, store };
		},
		/** A page that is new after the computer came back: nobody holds anything. */
		later() {
			const disk = new Disk(path);
			return { disk, store: new Store({ root: async () => disk.root, locks: new Locks() }) };
		},
		in: (...parts) => join(path, "projects", ...parts),
	};
}

test("a project and its files are there again, and only the last two saves stay", async (t) => {
	const at = place(t);
	const { store } = at.page();
	assert.equal(await store.take("a"), true);
	const film = new Blob([new Uint8Array(9_000_001).fill(7)], { type: "video/mp4" });
	const told = [];
	await store.putFile("a", "film", film, { tell: (many) => told.push(many) });
	assert.deepEqual(told, [4 << 20, 8 << 20, 9_000_001]);
	const files = [{ id: "film", name: "take 1.mp4", what: "video", seconds: 3, bytes: film.size, type: film.type }];
	for (let i = 1; i <= 5; i++) assert.equal(await store.save("a", { text: project("Trip", String(i)), files }), i);
	assert.deepEqual(readdirSync(at.in("a")).sort(), ["files", "save-4", "save-5"]);

	const { store: next } = at.later();
	assert.deepEqual(
		(await next.list()).map(({ bytes: _, ...one }) => one),
		[{ id: "a", name: "Trip", changed: "2026-01-01T00:00:04.000Z", seconds: 2, width: 1080, height: 1920, isOpen: false, picture: null }],
	);
	await next.take("a");
	const opened = await next.open("a");
	assert.equal(read(opened).more, "5");
	assert.equal(opened.cut, false);
	const [{ blob, ...facts }] = opened.files;
	assert.deepEqual(facts, files[0]);
	assert.deepEqual([blob.size, blob.type], [film.size, "video/mp4"]);
	// The next save counts on.
	assert.equal(await next.save("a", { text: project("Trip"), files }), 6);
});

test("one project is one page's at a time", async (t) => {
	const at = place(t);
	const [one, two] = [at.page().store, at.page().store];
	assert.equal(await one.take("a"), true);
	assert.equal(await one.take("a"), true, "the page that has it");
	assert.equal(await two.take("a"), false);
	await assert.rejects(two.save("a", { text: project("Mine"), files: [] }), kind("gone"));
	await one.save("a", { text: project("Trip"), files: [] });
	await one.letGo("a");
	assert.equal(await two.take("a"), true);
	assert.equal(read(await two.open("a")).metadata.name, "Trip");
	// Taken again before it was let go: it stays.
	const going = two.letGo("a");
	assert.equal(await two.take("a"), true);
	await going;
	assert.equal(await one.take("a"), false);
});

test("wherever the computer stops, a whole project is there afterwards, and never an older one than the last that was answered", async (t) => {
	const film = new Blob([new Uint8Array((4 << 20) + 5).fill(1)]);
	const files = [{ id: "film", bytes: film.size }];
	/** What a page does, and how far it got. */
	const work = async (store, done) => {
		await store.take("a");
		done.saved = await store.save("a", { text: project("Trip", "1"), files });
		await store.putFile("a", "film", film);
		done.film = true;
		for (let i = 2; i <= 4; i++) done.saved = await store.save("a", { text: project("Trip", String(i)), files });
	};
	const whole = place(t).page();
	await work(whole.store, {});
	const { changes } = whole.disk;
	assert.ok(changes > 12, `${changes} changes`);
	for (let stop = 0; stop < changes; stop++) {
		const at = place(t);
		const { store, disk } = at.page();
		disk.left = stop;
		const done = { saved: 0, film: false };
		// When only an old save could not go, the page hears nothing of it.
		await work(store, done).catch(() => {});
		assert.ok(disk.isDead);
		const { store: next } = at.later();
		const list = await next.list();
		if (!done.saved) {
			assert.ok(list.length <= 1);
			continue;
		}
		assert.equal(list.length, 1, `stopped at change ${stop}`);
		await next.take("a");
		const opened = await next.open("a");
		const got = Number(read(opened).more);
		assert.ok(got === done.saved || got === done.saved + 1, `stopped at change ${stop}: save ${got}, and ${done.saved} was answered`);
		if (done.film) assert.equal(opened.files[0].blob.size, film.size);
		else assert.ok(!opened.files[0].blob || opened.files[0].blob.size === film.size, "a half file is no file");
		// And it goes on from there.
		await next.save("a", { text: project("Trip", "on"), files });
		assert.equal(read(await next.open("a")).more, "on");
	}
});

test("a save that is damaged gives way to the one before it, and that is told", async (t) => {
	for (const damage of [
		(path) => truncateSync(path, 100),
		(path) => truncateSync(path, 0),
		(path) => truncateSync(path, readFileSync(path).length - 1),
		(path) => writeFileSync(path, readFileSync(path, "latin1").replace('"more":"2"', '"more":"3"'), "latin1"),
	]) {
		const at = place(t);
		const { store } = at.page();
		await store.take("a");
		for (const more of ["1", "2"]) await store.save("a", { text: project("Trip", more), files: [] });
		damage(at.in("a", "save-2"));
		const { store: next } = at.later();
		await next.take("a");
		const opened = await next.open("a");
		assert.deepEqual([read(opened).more, opened.cut], ["1", true]);
		assert.equal(await next.save("a", { text: project("Trip", "3"), files: [] }), 3);
		assert.deepEqual(readdirSync(at.in("a")).sort(), ["save-1", "save-3"]);
	}
	const at = place(t);
	const { store } = at.page();
	await store.take("a");
	await store.save("a", { text: project("Trip"), files: [] });
	writeFileSync(at.in("a", "save-1"), readFileSync(at.in("a", "save-1"), "latin1").replace("Trip", "Trap"), "latin1");
	const { store: next } = at.later();
	await next.take("a");
	await assert.rejects(next.open("a"), kind("trouble"));
});

test("what a page put aside in its last moment is saved, unless something newer was", async (t) => {
	const at = place(t);
	const { store } = at.page();
	const late = (n, more) => ({ n, text: project("Trip", more), files: [{ id: "film", bytes: 4 }] });
	await store.take("a");
	await store.putFile("a", "film", new Blob(["film"]));
	const other = at.page().store;
	await assert.rejects(other.rescue("a", late(0, "aside"), 20), kind("elsewhere"), "the page that has it is still there");
	const waits = other.rescue("a", late(0, "early"), 5000);
	await store.letGo("a");
	assert.equal(await waits, true, "it lets go a moment later");
	await store.take("a");
	assert.equal(await store.rescue("a", late(1, "mine")), true);
	assert.equal(await other.take("a"), false, "who has it keeps it");
	await store.end("a");
	await store.take("a");
	await store.putFile("a", "film", new Blob(["film"]));
	await store.letGo("a");
	// It was never saved before.
	assert.equal(await other.rescue("a", late(0, "aside")), true);
	await store.take("a");
	let opened = await store.open("a");
	assert.deepEqual([read(opened).more, opened.files[0].blob.size, opened.n], ["aside", 4, 1]);
	await store.save("a", late(1, "newer"));
	await store.letGo("a");
	assert.equal(await other.rescue("a", late(1, "old")), false);
	await assert.rejects(other.rescue("a", { n: 9, text: new Uint8Array(0), files: [] }), kind("trouble"), "nothing at all never takes the place of a project");
	assert.equal(await other.rescue("a", late(2, "last")), true);
	await store.take("a");
	opened = await store.open("a");
	assert.deepEqual([read(opened).more, opened.n], ["last", 3]);
});

test("a full disk is told, keeps what was there and takes the half file away", async (t) => {
	const at = place(t);
	const { store, disk } = at.page();
	await store.take("a");
	await store.save("a", { text: project("Trip", "1"), files: [] });
	disk.room = 5 << 20;
	await assert.rejects(store.putFile("a", "film", new Blob([new Uint8Array(9 << 20)])), kind("full"));
	assert.deepEqual(readdirSync(at.in("a", "files")), []);
	disk.room = 10;
	await assert.rejects(store.save("a", { text: project("Trip", "2"), files: [] }), kind("full"));
	assert.equal(read(await store.open("a")).more, "1");
	disk.room = 1 << 20;
	await store.save("a", { text: project("Trip", "3"), files: [] });
	assert.equal(read(await store.open("a")).more, "3");
	// What the browser says it has left is looked at first, and nothing is written for a file that is too large.
	const small = at.page(SPARE + 10);
	await small.store.take("b");
	await assert.rejects(small.store.putFile("b", "film", new Blob([new Uint8Array(11)])), kind("full"));
	assert.equal(small.disk.changes, 0);
	await small.store.putFile("b", "film", new Blob([new Uint8Array(10)]));
});

test("what no project uses goes: files of no save, and folders without one that nobody works in", async (t) => {
	const at = place(t);
	const { store } = at.page();
	await store.take("a");
	for (const name of ["film", "loose"]) await store.putFile("a", name, new Blob([name]));
	await store.save("a", { text: project("Trip"), files: [{ id: "film", bytes: 4 }] });
	await store.take("begun");
	await store.putFile("begun", "film", new Blob(["film"]));
	const other = at.page().store;
	assert.deepEqual((await other.list()).map(({ id }) => id), ["a"]);
	assert.deepEqual(readdirSync(at.in()).sort(), ["a", "begun"], "a page is at work there");
	await store.letGo("begun");
	await other.list();
	assert.deepEqual(readdirSync(at.in()), ["a"]);
	await store.open("a");
	assert.deepEqual(readdirSync(at.in("a", "files")), ["film"]);
});

test("a copy goes on after the project was left, and only then another page gets it", async (t) => {
	const at = place(t);
	const [one, two] = [at.page().store, at.page().store];
	await one.take("a");
	await one.save("a", { text: project("Trip"), files: [{ id: "film", bytes: 12 << 20 }] });
	let taken;
	const copying = one.putFile("a", "film", new Blob([new Uint8Array(12 << 20)]), { tell: () => (taken ??= two.take("a")) });
	await one.letGo("a");
	await copying;
	assert.equal(await taken, false);
	assert.equal(await two.take("a"), true);
	assert.equal((await two.open("a")).files[0].blob.size, 12 << 20);
});

test("a project is read while another page has it, and deleted only when none has", async (t) => {
	const at = place(t);
	const [one, two] = [at.page().store, at.page().store];
	await one.take("a");
	await one.putFile("a", "film", new Blob(["film"]));
	await one.putFile("a", "words take-1.json", new Blob(["[]"]), { among: "beside" });
	for (const more of ["1", "2"]) await one.save("a", { text: project("Trip", more), files: [{ id: "film", bytes: 4 }] });
	const got = await two.read("a");
	assert.deepEqual([read(got).more, got.files[0].blob.size, got.beside[0].path, await got.beside[0].blob.text()], ["2", 4, "project/words/take-1.json", "[]"]);
	assert.equal(await two.remove("a"), false);
	await one.letGo("a");
	assert.equal(await two.remove("a"), true);
	// It lies aside with all it has, and no page opens it until it is put back.
	assert.deepEqual([(await two.list()).length, (await two.removed()).map(({ id, name }) => [id, name])], [0, [["a", "Trip"]]]);
	await one.take("a");
	assert.equal(await one.open("a"), null);
	assert.equal(await two.end("a"), false);
	assert.equal(await one.back("a"), true);
	assert.deepEqual([(await two.list()).length, (await two.removed()).length], [1, 0]);
	assert.equal((await one.take("a")) && read(await one.open("a")).more, "2");
	await one.letGo("a");
	assert.ok((await two.end("a")) > 4);
	assert.deepEqual(readdirSync(at.in()), []);
	assert.equal(await one.take("a"), true, "nobody holds it any more");
	await assert.rejects(one.read("b"), kind("gone"));
});

test("a delete that is cut off never brings an older save back", async (t) => {
	for (let stop = 0; stop < 3; stop++) {
		const at = place(t);
		const { store, disk } = at.page();
		await store.take("a");
		for (const more of ["1", "2"]) await store.save("a", { text: project("Trip", more), files: [] });
		disk.left = stop;
		await assert.rejects(store.end("a"));
		const { store: next } = at.later();
		if ((await next.list()).length) assert.equal(read(await next.read("a")).more, "2");
	}
});

test("a project that was thrown away goes for good after 30 days, and a full disk lets it be thrown away", async (t) => {
	const at = place(t);
	const { store, disk } = at.page();
	await store.take("a");
	await store.save("a", { text: project("Trip"), files: [] });
	disk.room = 0;
	assert.equal(await store.remove("a"), true);
	disk.room = Infinity;
	assert.equal((await store.removed()).length, 1);
	// For the next page a year went by.
	const { store: next } = at.later();
	assert.deepEqual([await next.list(), await next.removed(), readdirSync(at.in())], [[], [], []]);
});

test("without a place to keep things it says so", async () => {
	const refused = new Store({ root: async () => Promise.reject(new DOMException("", "SecurityError")), locks: new Locks() });
	await refused.take("a");
	await assert.rejects(refused.save("a", { text: project("Trip"), files: [] }), kind("refused"));
	const lockless = new Store({ root: async () => {}, locks: undefined });
	await assert.rejects(lockless.take("a"), kind("refused"));
});

test("a project has the picture of one save, and the list has it", async (t) => {
	const at = place(t);
	const { store } = at.page();
	await store.take("a");
	const n = await store.save("a", { text: project("Trip"), files: [] });
	assert.equal(await store.pictureOf("a"), null);
	assert.equal((await store.list())[0].picture, null);
	await store.putPicture("a", n, new Blob(["one"]));
	await store.putPicture("a", await store.save("a", { text: project("Trip"), files: [] }), new Blob(["two"]));
	assert.equal(await store.pictureOf("a"), n + 1);
	assert.equal(await (await store.list())[0].picture.text(), "two");
	assert.deepEqual(readdirSync(at.in("a")).filter((name) => name.startsWith("picture")), [`picture-${n + 1}`]);
	assert.equal((await store.open("a")).n, n + 1);
});

test("a project that only the first page has seen has files and no text", async (t) => {
	const { store } = place(t).page();
	await store.take("a");
	await store.putFile("a", "film", new Blob(["film"]));
	await store.save("a", { text: new Uint8Array(0), files: [{ id: "film", name: "film.mp4", bytes: 4 }] });
	assert.equal((await store.list())[0].name, "");
	const { text, files } = await store.open("a");
	assert.equal(text.length, 0);
	assert.equal(await files[0].blob.text(), "film");
});
