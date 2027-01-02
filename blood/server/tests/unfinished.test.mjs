// A server that is ended hard in the middle of a file: the next one takes away what was half done, and nothing else.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { hostname } from "node:os";
import { existsSync, mkdirSync, renameSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Files } from "../files.js";
import { Outside } from "../outside.js";
import { Store, makeProject } from "../store.js";
import { clearDrafts, hostMark } from "../unfinished.js";
import { tempRoot } from "./setup.mjs";

/** The number of a process that is over, and this one's parent, which goes on. */
const GONE = spawnSync(process.execPath, ["-e", ""]).pid;
const THERE = process.ppid;
/** This computer, and another one that has the same folder. */
const HERE = hostMark(hostname());
const ELSEWHERE = hostMark("another-computer");
const ID = "0c2f1e8a-1111-4222-8333-444455556666";

test("what a server was sending or naming when it ended goes, and a file that only nobody knows stays", async () => {
	const root = await tempRoot();
	const outside = new Outside({ root });
	const folder = outside.copies("p");
	mkdirSync(folder, { recursive: true });
	const put = (...names) => names.forEach((name) => writeFileSync(join(folder, name), "x"));
	outside.setKept("p", "media", { files: [{ id: "kept", name: "kept.mp4", path: `${folder}/kept.mp4` }, { id: "named", name: "named.mp4", path: `${folder}/named.mp4` }] });
	put("kept.mp4", "named.mp4", "halfway.mp4", "loose.mp4", "theirs.mp4");
	put(`.sent-${GONE}-${HERE}-${ID}.part`, `.sent-${THERE}-${HERE}-${ID}.part`, `.coming-${GONE}-${HERE}-named.mp4.part`, `.coming-${GONE}-${HERE}-halfway.mp4.part`, `.coming-${THERE}-${HERE}-theirs.mp4.part`, `.coming-${GONE}-${HERE}-copy.mp4.part`, "copy.mp4.part");
	const files = new Files({ root, outside });
	await files.coming.clear("p");
	assert.deepEqual(readdirSync(folder).sort(), [`.coming-${THERE}-${HERE}-theirs.mp4.part`, `.sent-${THERE}-${HERE}-${ID}.part`, "kept.mp4", "loose.mp4", "named.mp4", "theirs.mp4"].sort());
});

test("without a list that can be read, no file goes", async () => {
	const root = await tempRoot();
	const outside = new Outside({ root });
	const folder = outside.copies("p");
	mkdirSync(folder, { recursive: true });
	mkdirSync(join(root, "p/kept"), { recursive: true });
	writeFileSync(join(root, "p/kept/media.json"), "{");
	for (const name of ["a.mp4", `.coming-${GONE}-${HERE}-a.mp4.part`]) writeFileSync(join(folder, name), "x");
	await new Files({ root, outside }).coming.clear("p");
	assert.ok(existsSync(join(folder, "a.mp4")));
});

test("a mark that outlived its file's way into the list takes nothing: not what the person took out, nor what the list lost", async () => {
	const root = await tempRoot();
	const outside = new Outside({ root });
	const folder = outside.copies("p");
	mkdirSync(folder, { recursive: true });
	const names = ["out.mp4", "lost.mp4"];
	const files = names.map((name) => ({ id: name.slice(0, -4), name, path: `${folder}/${name}`, copied: true }));
	// The list had both; one was taken out and can come back.
	outside.setKept("p", "media", { files: [files[0]] });
	outside.setKept("p", "media", { files: [] });
	for (const name of names) writeFileSync(join(folder, name), "x");
	for (const name of names) writeFileSync(join(folder, `.coming-${GONE}-${HERE}-${name}.part`), "");
	// The power failed: the list is zeros, and its copy is from before the other one came.
	writeFileSync(join(root, "p/kept/media.json"), Buffer.alloc(200));
	await new Files({ root, outside }).coming.clear("p");
	assert.deepEqual(readdirSync(folder).sort(), [...names].sort());
});

test("a file that arrives leaves no mark once it is in the list, or was taken away again", async () => {
	const root = await tempRoot();
	const outside = new Outside({ root });
	const files = new Files({ root, outside });
	const folder = outside.copies("p");
	for (const name of ["one.mp4", "two.mp4"]) {
		const part = await files.place("p");
		writeFileSync(part, name);
		await files.settle("p", part, name);
	}
	assert.equal(readdirSync(folder).filter((name) => name.startsWith(".coming-")).length, 2);
	outside.setKept("p", "media", { files: [{ id: "one", name: "one.mp4", path: `${folder}/one.mp4` }] });
	await files.drop("p", `${folder}/two.mp4`);
	assert.deepEqual(readdirSync(folder), ["one.mp4"]);
});

test("drafts of small files and of a save go when the project is opened", async () => {
	const root = await tempRoot();
	const folder = `${root}/p`;
	await makeProject(folder, new TextEncoder().encode("{}"));
	for (const name of ["kept", "versions"]) mkdirSync(`${folder}/${name}`);
	for (const name of [`versions/list.json.${GONE}-4.new`, "project.json.new", "owner.json.new", `lock-7.${GONE}-abc.new`, `kept/media.json.${GONE}-3.new`, `kept/media.json.${THERE}-3.new`]) writeFileSync(`${folder}/${name}`, "{");
	const store = new Store(folder);
	await store.open();
	await clearDrafts(folder);
	await store.close();
	assert.deepEqual([...readdirSync(folder), ...readdirSync(`${folder}/kept`), ...readdirSync(`${folder}/versions`)].filter((name) => name.endsWith(".new")), [`media.json.${THERE}-3.new`]);
});

test("a file that can't be taken away now goes as soon as it can", { timeout: 10000 }, async () => {
	const root = await tempRoot();
	const outside = new Outside({ root });
	const files = new Files({ root, outside });
	const part = await files.place("p");
	// A folder with something in it can't be removed as a file, like one on a disk nobody may write to.
	mkdirSync(part);
	writeFileSync(join(part, "x"), "");
	await files.drop("p", part);
	assert.ok(existsSync(part));
	renameSync(part, `${root}/elsewhere`);
	writeFileSync(part, "x");
	for (let i = 0; i < 80 && existsSync(part); i += 1) await new Promise((done) => setTimeout(done, 50));
	assert.ok(!existsSync(part));
});

test("what a server of another computer is still bringing into a shared folder stays", async () => {
	const root = await tempRoot();
	const outside = new Outside({ root });
	const folder = outside.copies("p");
	mkdirSync(folder, { recursive: true });
	outside.setKept("p", "media", { files: [] });
	const names = [`.sent-${GONE}-${ELSEWHERE}-${ID}.part`, `.coming-${GONE}-${ELSEWHERE}-take.mp4.part`, "take.mp4"];
	for (const name of names) writeFileSync(join(folder, name), "x");
	await new Files({ root, outside }).coming.clear("p");
	assert.deepEqual(readdirSync(folder).sort(), names.sort());
});

test("two files that want one name in the same moment: one gets it, and the other is told", async () => {
	const root = await tempRoot();
	const files = new Files({ root, outside: new Outside({ root }) });
	const parts = [await files.place("p"), await files.place("p")];
	for (const [n, part] of parts.entries()) writeFileSync(part, `take ${n}`);
	const got = await Promise.allSettled(parts.map((part) => files.settle("p", part, "take.mp4")));
	const lost = got.findIndex(({ status }) => status === "rejected");
	assert.equal(got.filter(({ status }) => status === "fulfilled").length, 1);
	assert.equal(got[lost].reason.name, "Refusal");
	assert.ok(existsSync(parts[lost]));
});

test("half a copy of the list, as of a server that ended while it wrote it, is a whole one again at the next look", async () => {
	const root = await tempRoot();
	const outside = new Outside({ root });
	const [list, copy] = ["p/kept/media.json", "p/kept/media.json.copy"].map((name) => join(root, name));
	const files = [{ id: "one", name: "one.mp4", path: "/elsewhere/one.mp4" }];
	outside.setKept("p", "media", { files });
	// Another process looks at it first: this one has written the copy itself.
	const look = () => spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", `import { Outside } from ${JSON.stringify(new URL("../outside.js", import.meta.url).href)}; console.log(JSON.stringify(new Outside({ root: ${JSON.stringify(root)} }).kept("p", "media")))`]).stdout.toString();
	writeFileSync(copy, '{"files":[{"id":"o');
	assert.deepEqual(JSON.parse(look()), { files });
	writeFileSync(list, '{"fi');
	assert.deepEqual(JSON.parse(look()), { files });
});
