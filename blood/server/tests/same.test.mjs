// The same media takes its room once, and what is stored more than once is merged (same.js):
//   node --test blood/server/tests/same.test.mjs
import assert from "node:assert/strict";
import { mkdir, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { Files } from "../files.js";
import { Outside } from "../outside.js";
import { FROM, repeated } from "../same.js";
import { tempRoot } from "./setup.mjs";

const film = Buffer.alloc(FROM + 5, 7);
const other = Buffer.from(film);
other[film.length - 1] = 8;
const numberOf = async (path) => (await stat(path, { bigint: true })).ino;

async function start(t) {
	const root = (await tempRoot(t)).replaceAll("\\", "/");
	const footage = (await tempRoot(t)).replaceAll("\\", "/");
	return { root, footage, files: new Files({ root, outside: new Outside({ root }) }) };
}

test("a video in two projects is one file with two names, and stays when the first project goes", async (t) => {
	const { root, footage, files } = await start(t);
	await writeFile(`${footage}/film.mp4`, film);
	await writeFile(`${footage}/other.mp4`, other);
	await writeFile(`${footage}/small.mp4`, "small");
	const first = await files.copy("one", `${footage}/film.mp4`, "film.mp4");
	assert.notEqual(await numberOf(first), await numberOf(`${footage}/film.mp4`), "a person's own file is copied, never linked");
	const second = await files.copy("two", `${footage}/film.mp4`, "take.mp4");
	assert.equal(await numberOf(second), await numberOf(first));
	// One that a page sends, and one that only differs in its last byte.
	const part = await files.place("three");
	await writeFile(part, film);
	assert.equal(await numberOf(await files.settle("three", part, "sent.mp4")), await numberOf(first));
	assert.notEqual(await numberOf(await files.copy("two", `${footage}/other.mp4`, "other.mp4")), await numberOf(first));
	assert.notEqual(await numberOf(await files.copy("one", `${footage}/small.mp4`, "small.mp4")), await numberOf(await files.copy("two", `${footage}/small.mp4`, "small.mp4")));
	// Nobody put them into a list here, so each still has its mark (unfinished.js).
	assert.deepEqual((await readdir(`${root}/two/media`)).filter((name) => !name.startsWith(".coming-")).sort(), ["other.mp4", "small.mp4", "take.mp4"]);
	await writeFile(`${footage}/film.mp4`, "written over");
	await rm(`${root}/one`, { recursive: true });
	assert.ok((await readFile(second)).equals(film));
});

test("media stored more than once is counted without writing, and merged but for projects that are open", async (t) => {
	const { root } = await start(t);
	for (const [project, bytes, day] of [["one", film, 3], ["two", film, 1], ["three", film, 2], ["four", other, 1]]) {
		await mkdir(`${root}/${project}/media`, { recursive: true });
		await writeFile(`${root}/${project}/media/a.mp4`, bytes);
		await utimes(`${root}/${project}/media/a.mp4`, new Date(2026, 0, day), new Date(2026, 0, day));
	}
	const numbers = () => Promise.all(["one", "two", "three", "four"].map((project) => numberOf(`${root}/${project}/media/a.mp4`)));
	const before = await numbers();
	assert.deepEqual(await repeated(root), { files: 2, bytes: 2 * film.length, left: 0 });
	assert.deepEqual(await numbers(), before);
	// The file of the open project stays, and the others get it.
	const isOpen = (project) => project === "one";
	assert.deepEqual(await repeated(root, { merge: true, isOpen }), { files: 2, bytes: 2 * film.length, left: 0 });
	const [one, two, three, four] = await numbers();
	assert.deepEqual([one, two, three, four], [before[0], before[0], before[0], before[3]]);
	assert.deepEqual(await repeated(root, { merge: true }), { files: 0, bytes: 0, left: 0 });
	// Two open ones that have a file each keep them.
	await writeFile(`${root}/four/media/b.mp4`, film);
	assert.deepEqual(await repeated(root, { merge: true, isOpen: () => true }), { files: 0, bytes: 0, left: 1 });
	assert.deepEqual((await readdir(`${root}/two/media`)), ["a.mp4"]);
	assert.ok((await readFile(`${root}/two/media/a.mp4`)).equals(film));
	assert.ok((await readFile(`${root}/four/media/a.mp4`)).equals(other));
});
