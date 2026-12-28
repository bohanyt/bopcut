// Projects of the editor before this one, copied into this one (takeover.js, app/takeover.js), on made-up folders:
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/takeover.test.mjs
import assert from "node:assert/strict";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { differences, examine, projectsIn, said, takeOver } from "../takeover.js";
import { fileText, makeHost, REAL, tempRoot } from "./setup.mjs";

const TIME = { timeout: 120000, skip: REAL ? false : "needs the real module: set CORE_WASM" };
const facts = async (path) => ({ kind: path.endsWith(".wav") ? "audio" : "video", duration: 12, width: 1280, height: 720, bytes: 4 });

test("two texts of a project are compared by what they mean", () => {
	assert.deepEqual(differences({ a: 1, b: [{ c: "x" }] }, { b: [{ c: "x" }], a: 1 }), []);
	assert.deepEqual(differences({ a: 1, b: [{ c: "x" }, 2], d: {} }, { a: "1", b: [{ c: "x" }], e: null }), [
		{ at: "a", was: "1", now: '"1"' },
		{ at: "b[1]", was: "2", now: "nothing" },
		{ at: "d", was: "{}", now: "nothing" },
		{ at: "e", was: "nothing", now: "null" },
	]);
});

/** A project as the other editor keeps it, out of the ones that were recorded in it. */
async function present(t, change = () => {}) {
	const data = (await tempRoot(t)).replaceAll("\\", "/");
	const { first: project, files } = JSON.parse(await readFile(new URL("../../check/against/samples/rules.json", import.meta.url), "utf8"));
	const id = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";
	project.metadata = { duration: 0, createdAt: "2026-01-02T03:04:05.000Z", updatedAt: "2026-01-02T03:04:05.000Z", ...project.metadata, id, name: 'A day: "one"' };
	change(project, files);
	await mkdir(`${data}/projects/${id}/media`, { recursive: true });
	await mkdir(`${data}/projects/not-a-project`);
	await writeFile(`${data}/projects/${id}/project.json`, JSON.stringify(project));
	await mkdir(`${data}/projects/${id}/media/_metadata`);
	for (const file of Object.values(files)) {
		await writeFile(`${data}/projects/${id}/media/${file}.mp4`, "film");
		const about = { id: file, fileName: "film.mp4", diskFile: `${file}.mp4`, name: "My film: part 1.mp4", type: "video", size: 4, width: 1280, height: 720, duration: 12, fps: 30, hasAudio: true, words: [{ text: "Good evening", start: 0.5, end: 0.9, approximate: true }, { text: " ", start: 1, end: 2 }] };
		await writeFile(`${data}/projects/${id}/media/_metadata/${file}.json`, JSON.stringify(about));
	}
	await mkdir(`${data}/projects/${id}/versions`);
	await writeFile(`${data}/projects/${id}/versions/index.json`, '{"versions":[{"id":"1"},{"id":"2"}]}');
	return { data, id, project, file: Object.values(files)[0] };
}

const everything = async (folder) => {
	const out = {};
	for (const one of (await readdir(folder, { recursive: true, withFileTypes: true })).filter((one) => one.isFile())) {
		const path = `${one.parentPath}/${one.name}`.replaceAll("\\", "/");
		out[path] = [await readFile(path, "utf8"), (await stat(path)).mtimeMs];
	}
	return out;
};

test("a project comes over with its files, and the original is as it was", TIME, async (t) => {
	const { data, id, file } = await present(t);
	const root = (await tempRoot(t)).replaceAll("\\", "/");
	const before = await everything(data);
	assert.deepEqual(await projectsIn(data), [id]);
	await assert.rejects(projectsIn(root), /it is not the data folder/);
	const one = await examine({ data, id, root, makeHost });
	assert.deepEqual([one.refused, one.here, one.missing, one.unknown, one.changes], [null, null, [], [], []], said(one).join("\n"));
	assert.deepEqual(one.files.map(({ name, words, fps }) => [name, words, fps]), [["My film_ part 1.mp4", [{ text: "Good evening", start: 0.5, end: 0.9 }], 30]]);
	assert.match(said(one).join("\n"), /1 file\(s\), 0\.0 MB, 1 with their words\n {2}stays there only: 2 earlier versions\n {2}nothing is lost or changed/);
	assert.deepEqual(await readdir(root), [], "a look writes nothing");
	await takeOver(one, { root, facts });
	assert.deepEqual(await readdir(root), [id]);
	const [film] = JSON.parse(await readFile(`${root}/${id}/kept/media.json`, "utf8")).files;
	assert.deepEqual([film.name, film.words], ["My film_ part 1.mp4", 1]);
	assert.deepEqual(JSON.parse(await readFile(`${root}/${id}/words/${file}.json`, "utf8")), [{ text: "Good evening", start: 0.5, end: 0.9 }]);
	assert.deepEqual([film.id, film.copied, film.duration, film.path.startsWith(`${root}/${id}/media/`)], [file, true, 12, true], JSON.stringify(film));
	assert.equal((await stat(film.path)).ino, (await stat(one.files[0].path)).ino, "one file with two names");
	assert.equal(await fileText(root, id), await readFile(`${data}/projects/${id}/project.json`, "utf8"));
	assert.deepEqual(await everything(data), before);
	await assert.rejects(takeOver(one, { root, facts }), /is here already/);
	assert.equal((await examine({ data, id, root, makeHost })).here, "same");
	await writeFile(`${data}/projects/${id}/project.json`, before[`${data}/projects/${id}/project.json`][0].replace("A day", "Another day"));
	assert.equal((await examine({ data, id, root, makeHost })).here, "changed");
});

test("what would be lost is said before: a missing file, an effect nobody draws here, a file that can't be read", TIME, async (t) => {
	const { data, id } = await present(t, (project, files) => {
		project.scenes[0].tracks.main.elements[0].effects = [
			{ id: "e1", type: "wobble", params: {}, enabled: true },
			{ id: "e2", type: "lut", params: { mediaId: "a-table", intensity: 100 }, enabled: true },
		];
		for (const key of Object.keys(files)) delete files[key];
	});
	const root = await tempRoot(t);
	const one = await examine({ data, id, root, makeHost });
	assert.equal(one.missing.length, 2, one.missing.join());
	assert.ok(one.missing.some((name) => name.startsWith("colors of ")));
	assert.deepEqual(one.unknown, ['the effect "wobble"']);
	const lines = said(one).join("\n");
	assert.match(lines, /MISSING there too: "/);
	assert.match(lines, /NOT DRAWN here, but kept in the file: the effect "wobble"/);
	await writeFile(`${data}/projects/${id}/project.json`, "{ half");
	const broken = await examine({ data, id, root, makeHost });
	assert.equal(broken.refused, "its file is damaged");
	await assert.rejects(takeOver(broken, { root, facts }), /can't come over: its file is damaged/);
	assert.deepEqual(await readdir(root), []);
});
