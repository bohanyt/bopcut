// What is kept beside a project (outside.js) when its file is spoilt, and on a disk that takes nothing.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { clear } from "../bundle.js";
import { Outside, put } from "../outside.js";
import { tempRoot } from "./setup.mjs";

test("a bin that can't be read comes back from its copy, and the spoilt one stays beside it", async () => {
	const root = await tempRoot();
	const outside = new Outside({ root });
	const bin = { files: [{ id: "a", name: "one.mp4" }, { id: "b", name: "two.mp4" }] };
	for (const spoilt of ["", "\0".repeat(50), '{"files":[{"id":"a"']) {
		outside.setKept("p", "media", { files: [] });
		outside.setKept("p", "media", bin);
		writeFileSync(`${root}/p/kept/media.json`, spoilt);
		assert.deepEqual(outside.kept("p", "media"), bin);
		assert.deepEqual(JSON.parse(readFileSync(`${root}/p/kept/media.json`, "utf8")), bin);
		assert.equal(readdirSync(`${root}/p/kept`).filter((name) => name.startsWith("media.json.damaged-")).length, 1);
		rmSync(`${root}/p/kept`, { recursive: true });
	}
	// Gone, as after a power cut in the middle of putting it right: the copy counts, and the next file goes beside the others.
	outside.setKept("p", "media", bin);
	rmSync(`${root}/p/kept/media.json`);
	assert.deepEqual(outside.kept("p", "media"), bin);
	assert.deepEqual(JSON.parse(readFileSync(`${root}/p/kept/media.json`, "utf8")), bin);
	rmSync(`${root}/p/kept`, { recursive: true });
	// What was taken away does not come back, and without a copy there is none.
	outside.setKept("p", "media", bin);
	outside.setKept("p", "media", null);
	assert.deepEqual([outside.kept("p", "media"), readdirSync(`${root}/p/kept`)], [null, []]);
	writeFileSync(`${root}/p/kept/media.json`, "{");
	assert.equal(outside.kept("p", "media"), null);
	assert.equal(readFileSync(`${root}/p/kept/media.json`, "utf8"), "{");
});

test("words, templates and what the editor remembers come back from their copies", async () => {
	const root = await tempRoot();
	const outside = new Outside({ root });
	const words = [["hello", 0, 0.4]];
	outside.setWords("p", "v1", words);
	outside.setTemplate("mine", { about: { name: "Mine" } });
	outside.setLibrary("text", { styles: ["big"] });
	for (const file of ["p/words/v1.json", ".library/templates/mine.json", ".library/text.json"]) writeFileSync(`${root}/${file}`, "\0".repeat(30));
	assert.deepEqual([outside.words("p", "v1"), outside.templates().map(({ name }) => name), outside.library("text")], [words, ["Mine"], { styles: ["big"] }]);
	outside.setWords("p", "v1", null);
	assert.equal(outside.words("p", "v1"), null);
});

test("no file is taken for a loose one while the list of them can't be read", async () => {
	const root = await tempRoot();
	const outside = new Outside({ root });
	mkdirSync(`${root}/p/media`, { recursive: true });
	writeFileSync(`${root}/p/media/one.mp4`, "film");
	const old = new Date(Date.now() - 3600_000);
	utimesSync(`${root}/p/media/one.mp4`, old, old);
	assert.equal(await clear(root, "p", outside), 0);
	assert.deepEqual(readdirSync(`${root}/p/media`), ["one.mp4"]);
	outside.setKept("p", "media", { files: [] });
	assert.equal(await clear(root, "p", outside), 4);
	assert.deepEqual(readdirSync(`${root}/p/media`), []);
});

test("a file that can't be put in its place leaves the one before and nothing else", async () => {
	const root = await tempRoot();
	// A folder has the name: a rename onto it fails, as on a disk that takes no more.
	mkdirSync(`${root}/there/full`, { recursive: true });
	assert.throws(() => put(`${root}/there`, "new"));
	assert.deepEqual(readdirSync(root), ["there"]);
});
