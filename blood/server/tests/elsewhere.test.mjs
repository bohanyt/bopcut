// Files that a project plays from another disk, and bringing them into it while everybody works on (elsewhere.js):
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/elsewhere.test.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { appendFile, cp, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname } from "node:path";
import { test } from "node:test";
import { carry } from "../carry.js";
import { Elsewhere } from "../elsewhere.js";
import { elsewhereHandler } from "../elsewhere-http.js";
import { serve } from "../http.js";
import { editor } from "./older-editor.mjs";
import { everything, presentIn } from "./older-kit.mjs";
import { REAL, tempRoot } from "./setup.mjs";

const TIME = { timeout: 120000, skip: REAL ? false : "needs the real module: set CORE_WASM" };
const MB = 1048576;
const bytesOf = (size, seed) => Buffer.alloc(size, `${seed} is a film. `);

/**
 * A project that came from the editor before this one on another disk, whose files are played where they are. `sizes` has
 * the bytes of its files by their names there.
 */
async function apart(t, sizes) {
	const data = await tempRoot();
	const { id, file } = await presentIn(data);
	const media = `${data}/projects/${id}/media`;
	await rm(`${media}/${file}.mp4`);
	for (const [name, size] of Object.entries(sizes)) await writeFile(`${media}/${name === "first" ? file : name}.mp4`, bytesOf(size, name));
	const one = await editor(t, { env: { BOPENCUT_DATA: data } });
	await one.older.take(id);
	// One disk is enough here: what the editor makes on two is put in the place of the second names.
	const { files } = one.agents.outside.kept(id, "media");
	one.agents.outside.setKept(id, "media", { files: files.map(({ copied: _, ...each }) => ({ ...each, path: `${media}/${each.id}.mp4` })) });
	await rm(`${one.root}/${id}/media`, { recursive: true });
	one.agents.files.use(media);
	const owner = `${one.root}/${id}/owner.json`;
	const said = JSON.parse(await readFile(owner, "utf8"));
	delete said.from.kept;
	await writeFile(owner, JSON.stringify(said));
	const bin = () => one.agents.outside.kept(id, "media").files;
	return { ...one, data, id, file, media, bin, elsewhere: one.agents.elsewhere, own: `${one.root}/${id}/media` };
}
/** Looks again and again, until something is so. */
async function until(is, what) {
	const end = Date.now() + 30000;
	while (!(await is())) {
		assert.ok(Date.now() < end, what);
		await new Promise((next) => setImmediate(next));
	}
}
const over = (elsewhere, id) => elsewhere.follow(id, () => {});

test("the files of a project come into it with one press, and the other editor's folder is only read", TIME, async (t) => {
	const { elsewhere, agents, older, root, data, id, bin, media, own } = await apart(t, { first: 9 * MB, second: 1000 });
	const before = await everything(data, true);
	assert.deepEqual(await elsewhere.all(), { [id]: { files: 2, bytes: 9 * MB + 1000, came: true } });
	const told = [];
	agents.rooms.tell = (project, head) => told.push([project, head.e]);
	// Two presses at once are one.
	const [one, two] = await Promise.all([elsewhere.start(id), elsewhere.start(id)]);
	assert.ok(one.copying || two.copying);
	const heard = [];
	assert.deepEqual(await elsewhere.follow(id, (far) => heard.push(far)), { files: 0, bytes: 0 });
	assert.ok(heard.every((far) => far.files === 2 && far.bytes === 9 * MB + 1000), JSON.stringify(heard));
	assert.deepEqual(told, [[id, "files"], [id, "files"]]);
	assert.deepEqual((await readdir(own)).length, 2);
	for (const { path, copied, name } of bin()) {
		assert.ok(path.startsWith(`${own}/`) && copied, name);
		assert.deepEqual(await readFile(path), await readFile(path.replace(own, media)));
	}
	assert.deepEqual(await everything(data, true), before, "their folder is as it was, its times too");
	assert.deepEqual([await elsewhere.all(), await elsewhere.start(id)], [{}, { files: 0, bytes: 0 }]);

	// It counts as edited by nobody, and the newer one plays what is here already.
	const text = `${data}/projects/${id}/project.json`;
	const change = async (name) => {
		await writeFile(`${text}.tmp`, (await readFile(text, "utf8")).replace(/"name":"(A day|Day)[^}]*?",/, `"name":"${name}",`));
		await rename(`${text}.tmp`, text);
	};
	await change("Day two");
	assert.equal((await older.look()).newer[id].edited, false);
	assert.equal(JSON.parse(await readFile(`${root}/${id}/owner.json`, "utf8")).from.kept.slice(0, 2), "2:");
	// What the person does with the files after that is an edit still.
	const files = bin();
	agents.outside.setKept(id, "media", { files: files.map((file) => ({ ...file, name: `mine ${file.name}` })) });
	assert.equal((await older.look()).newer[id].edited, true);
});

test("an AI asks for it with the same call that brings the project, and hears how far it is", TIME, async (t) => {
	const { agents, elsewhere, id, bin } = await apart(t, { first: 3 * MB });
	const call = async (more) => (await agents.tool("do", { ops: [{ do: "takeover", id, ...more }] })).text;
	assert.match(await call({}), /4 MB in 1 file are played from another disk.*"copy":true copies them here/);
	assert.match(await call({ copy: true }), /are copied here now.*\d+% of 4 MB in 1 file\. The same call says how far|All its files are here/);
	await over(elsewhere, id);
	assert.match(await call({ copy: true }), /All its files are here\./);
	assert.ok(bin()[0].copied);
	assert.match(await call({ copy: "yes" }), /"copy":true to copy/);
});

test("it can be stopped: what is here stays, half a file goes, and another press goes on", TIME, async (t) => {
	const { elsewhere, agents, id, bin, own, media } = await apart(t, { first: 1000, second: 96 * MB });
	await elsewhere.start(id);
	await until(async () => ((await elsewhere.of(id)).copying?.copied ?? 0) > 2 * MB, "it is being copied");
	await elsewhere.stop(id);
	const now = await elsewhere.of(id);
	assert.deepEqual([now.copying, now.files, now.why], [undefined, 1, undefined]);
	assert.deepEqual((await readdir(own)).length, 1);
	const left = bin().find(({ copied }) => !copied);
	assert.equal(left.path, `${media}/second.mp4`);
	assert.equal(await agents.files.find(id, left.path), left.path, "it is played where it is");
	await elsewhere.start(id);
	assert.deepEqual(await over(elsewhere, id), { files: 0, bytes: 0 });
	assert.ok(bin().every(({ copied }) => copied));

	// A project that is deleted stops it too.
	const second = await apart(t, { first: 96 * MB });
	await second.elsewhere.start(second.id);
	await until(async () => ((await second.elsewhere.of(second.id)).copying?.copied ?? 0) > 0, "it is being copied");
	await second.agents.remove(second.id);
	assert.equal(existsSync(`${second.root}/${second.id}`), false);
	assert.equal(existsSync(`${second.media}/${second.file}.mp4`), true);
});

test("when the disk is pulled in the middle nothing breaks, and a press goes on once it is there again", TIME, async (t) => {
	const { elsewhere, agents, data, id, bin } = await apart(t, { first: 1000, second: 64 * MB, third: 1000 });
	await elsewhere.start(id);
	await until(async () => ((await elsewhere.of(id)).copying?.copied ?? 0) > 2 * MB, "it is being copied");
	await rename(`${data}/projects`, `${data}/away`);
	const last = await over(elsewhere, id);
	assert.match(last.why, /^"second.mp4" can't be read now\. Is its disk connected\?$/);
	const copied = bin().filter((file) => file.copied);
	assert.ok(copied.length >= 1 && copied.length < 3, JSON.stringify(bin()));
	for (const { path } of copied) assert.ok((await stat(path)).size > 0);
	assert.match((await agents.tool("do", { project: id, ops: [{ do: "media.list" }] })).text, /MISSING/);
	await rename(`${data}/away`, `${data}/projects`);
	assert.ok((await elsewhere.start(id)).copying);
	assert.deepEqual(await over(elsewhere, id), { files: 0, bytes: 0 });
	assert.ok(bin().every((file) => file.copied));
});

test("a file that is written meanwhile is copied again", TIME, async (t) => {
	const { elsewhere, id, bin, media } = await apart(t, { first: 1000, second: 64 * MB });
	await elsewhere.start(id);
	await until(async () => ((await elsewhere.of(id)).copying?.copied ?? 0) > 2 * MB, "it is being copied");
	await appendFile(`${media}/second.mp4`, "and its end");
	assert.deepEqual(await over(elsewhere, id), { files: 0, bytes: 0 });
	const one = bin().find(({ id }) => id === "second");
	assert.equal(one.bytes, 64 * MB + 11);
	assert.ok((await readFile(one.path)).subarray(-11).equals(Buffer.from("and its end")));
});

test("while files are copied the end of the editor is told of it, one project waits for the other, and a small copy goes along", TIME, async (t) => {
	const { elsewhere, agents, root, id, bin, media } = await apart(t, { first: 96 * MB });
	const { small, outside } = agents;
	small.set({ on: true });
	small.pause(600);
	t.after(() => small.close());
	const [{ path: was }] = bin();
	// As one that was made of the film there is called.
	const { size, mtimeNs } = await stat(was, { bigint: true });
	await writeFile(`${small.folder}/${createHash("sha256").update(`${was}\n${size}\n${mtimeNs}`).digest("hex").slice(0, 32)}.mp4`, "small");
	assert.ok(await small.ready(was));
	// A second project that plays another file there.
	const other = `${id.slice(0, 20)}-two`;
	await cp(`${root}/${id}`, `${root}/${other}`, { recursive: true });
	await writeFile(`${media}/other.mp4`, bytesOf(1000, "other"));
	outside.setKept(other, "media", { files: bin().map((file) => ({ ...file, id: "other", path: `${media}/other.mp4` })) });
	assert.deepEqual(agents.under, []);
	await elsewhere.start(id);
	await until(async () => ((await elsewhere.of(id)).copying?.copied ?? 0) > 0, "it is being copied");
	assert.equal((await elsewhere.start(other)).copying.waits, true, "one that waits says so");
	assert.equal((await elsewhere.of(id)).copying.waits, undefined, "and one that is being copied does not");
	assert.deepEqual(agents.under, ["file"]);
	await Promise.all([over(elsewhere, id), over(elsewhere, other)]);
	assert.deepEqual(agents.under, []);
	const [{ path, copied }] = bin();
	assert.ok(copied && path !== was);
	assert.equal(await readFile(await small.ready(path), "utf8"), "small", "nobody makes the small copy again");
});

test("files that do not fit are not begun, and one the project lets go of meanwhile is not put into it", TIME, async (t) => {
	const { elsewhere, agents, id, bin, own, media } = await apart(t, { first: 3 * MB, second: 64 * MB });
	const full = new Elsewhere(agents, { room: async () => 220 * MB });
	await assert.rejects(full.start(id), { name: "Refusal", kind: "full", message: "There is not enough room on the disk. These files take 71 MB, and 21 MB is free." });
	assert.deepEqual([(await full.of(id)).copying, existsSync(own)], [undefined, false]);
	await elsewhere.start(id);
	await until(async () => ((await elsewhere.of(id)).copying?.copied ?? 0) > 4 * MB, "the second is being copied");
	agents.outside.setKept(id, "media", { files: bin().filter((file) => file.id !== "second") });
	await over(elsewhere, id);
	assert.deepEqual([bin().length, (await readdir(own)).length, existsSync(`${media}/second.mp4`)], [1, 1, true]);
});

test("a file is found as fast when hundreds of projects play theirs from another disk", TIME, async (t) => {
	const { agents, id, bin, data } = await apart(t, { first: 1000 });
	const { files } = agents;
	for (let n = 0; n < 300; n += 1) files.use(`${data}/projects/other-${n}/media`);
	// The one that came last.
	const path = `${data}/projects/last/media/film.mp4`;
	await mkdir(dirname(path), { recursive: true });
	await writeFile(path, "film");
	files.use(dirname(path));
	agents.outside.setKept(id, "media", { files: [...bin(), { id: "last", name: "film.mp4", kind: "video", path }] });
	const { realpath } = fs;
	let asked = 0;
	fs.realpath = (...how) => ((asked += 1), realpath(...how));
	syncBuiltinESMExports();
	t.after(() => {
		fs.realpath = realpath;
		syncBuiltinESMExports();
	});
	assert.equal(await files.find(id, path), path);
	assert.ok(asked < 10, `${asked} folders were looked up on the disk for one file`);
	// One project gets no file of another, however it is asked for.
	await assert.rejects(files.find("another", path), /outside the folders/);
	// Somebody put a link in the place of a file, which leads into the folder of another project.
	const linked = `${data}/projects/linked/media/film.mp4`;
	await mkdir(dirname(linked), { recursive: true });
	if (!(await symlink(path, linked).then(() => true, () => false))) return;
	files.use(dirname(linked));
	agents.outside.setKept(id, "media", { files: [{ id: "linked", name: "film.mp4", kind: "video", path: linked }] });
	assert.equal(await files.find(id, linked), path);
});

test("clips that play such a file are pasted in another project, which plays it there too", TIME, async (t) => {
	const { agents, rooms, id, bin } = await apart(t, { first: 1000 });
	assert.ok((await agents.tool("do", { ops: [{ do: "new", name: "Other" }] })).ok);
	const other = (await rooms.list()).find((one) => one !== id);
	const [{ id: media, path }] = bin();
	const text = JSON.stringify([{ mediaId: media }]);
	// An AI that only knows where it lies does not get it.
	assert.match((await agents.tool("do", { project: other, ops: [{ do: "media.add", path }] })).text, /outside the folders/);
	const { text: pasted, brought } = await carry(agents, other, { from: id, text });
	assert.equal(brought, 1);
	const [file] = agents.outside.kept(other, "media").files;
	assert.deepEqual([JSON.parse(pasted)[0].mediaId, file.path, file.copied], [file.id, path, undefined]);
	assert.equal(await agents.files.find(other, path), path);
	assert.equal((await agents.elsewhere.of(other)).files, 1, "it can be copied here as well");
	// And no longer once the project let go of it.
	agents.outside.setKept(other, "media", { files: [] });
	await assert.rejects(agents.files.find(other, path), /outside the folders/);
});

test("a page follows it over HTTP, and nobody else's page begins it", TIME, async (t) => {
	const { agents, rooms, id } = await apart(t, { first: 9 * MB });
	const web = await serve(rooms, { port: 0, also: [elsewhereHandler(agents)] });
	t.after(() => web.close());
	const home = `http://127.0.0.1:${web.port}`;
	const ask = (query, body, headers = { origin: home }) => fetch(`${home}/elsewhere${query}`, body && { method: "POST", headers, body: JSON.stringify(body) });
	assert.deepEqual(await (await ask("")).json(), { ok: true, projects: { [id]: { files: 1, bytes: 9 * MB, came: true } } });
	assert.deepEqual([(await ask("", { copy: id }, {})).status, (await ask("", { copy: id }, { origin: "http://elsewhere.example" })).status, (await ask("", { copy: "../other" })).status, (await ask("", {})).status], [403, 403, 404, 400]);
	assert.equal((await (await ask("", { copy: id })).json()).ok, true);
	const lines = (await (await ask(`?follow=${id}`)).text()).trim().split("\n").map((line) => JSON.parse(line));
	assert.deepEqual(lines.at(-1), { ok: true, files: 0, bytes: 0 });
	assert.deepEqual(await (await ask(`?project=${id}`)).json(), { ok: true, files: 0, bytes: 0 });
	assert.equal((await (await ask("", { stop: id })).json()).ok, true);
});

/** A folder on another disk than the checks' own, which Linux has in its memory. */
const OTHER = "/dev/shm";
const isOther = existsSync(OTHER) && statSync(OTHER).dev !== statSync(tmpdir()).dev;
test("from a real second disk: what was copied is played on after the newer one came", { ...TIME, skip: TIME.skip || (isOther ? false : "needs a second disk") }, async (t) => {
	const data = await mkdtemp(`${OTHER}/elsewhere-`);
	t.after(() => rm(data, { recursive: true, force: true }));
	const { id, file } = await presentIn(data);
	const { older, agents, root } = await editor(t, { env: { BOPENCUT_DATA: data } });
	const bin = () => agents.outside.kept(id, "media").files;
	const text = `${data}/projects/${id}/project.json`;
	const change = async (name) => {
		await writeFile(`${text}.tmp`, (await readFile(text, "utf8")).replace(/A day: \\"one\\"|Day \w+/, name));
		await rename(`${text}.tmp`, text);
	};
	await older.take(id);
	assert.equal(bin()[0].copied, undefined);
	await agents.elsewhere.start(id);
	await over(agents.elsewhere, id);
	const copy = `${root}/${id}/media/${file}.mp4`;
	assert.deepEqual(bin().map(({ path, copied }) => [path, copied]), [[copy, true]]);
	await change("Day two");
	assert.equal((await older.take(id, { newer: true })).made, "over");
	assert.deepEqual(bin().map(({ path, copied }) => [path, copied]), [[copy, true]]);
	assert.deepEqual(await agents.elsewhere.all(), {});
	// Another film came into its place there: that one is played from there, until it is copied too.
	await writeFile(`${data}/projects/${id}/media/${file}.mp4`, "other");
	await change("Day three");
	assert.equal((await older.take(id, { newer: true })).made, "over");
	assert.deepEqual(Object.keys(await agents.elsewhere.all()), [id]);
	await agents.elsewhere.start(id);
	await over(agents.elsewhere, id);
	assert.equal(await readFile(bin()[0].path, "utf8"), "other");
	await change("Day four");
	assert.equal((await older.look()).newer[id].edited, false, "another name of the file is no edit");
});
