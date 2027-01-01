// What is kept beside a project (outside.js) when its file is spoilt, and on a disk that takes nothing.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { test } from "node:test";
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
	// What was taken away does not come back, and without a copy there is none.
	outside.setKept("p", "media", bin);
	outside.setKept("p", "media", null);
	assert.deepEqual([outside.kept("p", "media"), readdirSync(`${root}/p/kept`)], [null, []]);
	writeFileSync(`${root}/p/kept/media.json`, "{");
	assert.equal(outside.kept("p", "media"), null);
	assert.equal(readFileSync(`${root}/p/kept/media.json`, "utf8"), "{");
});

test("a file that can't be put in its place leaves the one before and nothing else", async () => {
	const root = await tempRoot();
	// A folder has the name: a rename onto it fails, as on a disk that takes no more.
	mkdirSync(`${root}/there/full`, { recursive: true });
	assert.throws(() => put(`${root}/there`, "new"));
	assert.deepEqual(readdirSync(root), ["there"]);
});
