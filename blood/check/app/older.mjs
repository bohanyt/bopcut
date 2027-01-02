// Brings the projects of the editor before this one here as the first page and an AI do, in the packed editor:
//   node check/app/older.mjs PROGRAM FROM WORK
// PROGRAM is the packed folder, FROM the data folder of the other editor, WORK an empty one. An installed editor of before
// stands in WORK as its installer leaves it, and its settings name FROM: nobody says where it is.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { everything } from "../../server/tests/older-kit.mjs";

const [, , program, from, work] = process.argv;
const node = join(program, "app", process.platform === "win32" ? "node.exe" : "node");
mkdirSync(`${work}/bopcut/apps/web`, { recursive: true });
writeFileSync(`${work}/bopcut/apps/web/.env.local`, `BOPENCUT_DATA=${from}\n`);
const env = { ...process.env, BOPCUT_NEXT_DATA: `${work}/new`, BROWSER: "none", BOPCUT_DIR: `${work}/bopcut` };

const before = await everything(from, true);
const editor = spawn(node, [join(program, "app", "start.js"), "--here"], { env, stdio: ["ignore", "pipe", "inherit"] });
try {
	const at = await new Promise((done, fail) => {
		let said = "";
		editor.stdout.on("data", (part) => {
			said += part;
			const found = /The editor is at (http:\/\/[\d.:]+)\//.exec(said);
			if (found) done(found[1]);
		});
		editor.on("exit", () => fail(Error(`it ended: ${said}`)));
	});
	const ask = async (message) => (await fetch(`${at}/older`, message && { method: "POST", headers: { origin: at }, body: JSON.stringify(message) })).json();
	const began = performance.now();
	const there = await ask();
	console.log(`${there.projects.length} project(s) in ${there.folders.map(({ path }) => path).join(", ")}, looked at in ${Math.round(performance.now() - began)} ms`);
	assert.ok(there.projects.length > 1, JSON.stringify(there));
	assert.deepEqual(await everything(from, true), before, "a look writes nothing there");

	// Two presses at once on the first. An AI brings the others.
	const [first, ...others] = there.projects;
	const [one, two] = await Promise.all([ask({ take: first.folder }), ask({ take: first.folder })]);
	assert.deepEqual([one.ok, one.made, two.made, two.id], [true, "new", false, one.id], JSON.stringify([one, two]));
	for (const { id, name } of others) {
		const { text } = await (await fetch(`${at}/agent/do`, { method: "POST", body: JSON.stringify({ ops: [{ do: "takeover", id }] }) })).json();
		console.log(`${name}: ${text}`);
		assert.match(text, /project=\S+[^]*It is here now\./);
	}
	const { projects } = await (await fetch(`${at}/projects?names=1`)).json();
	assert.deepEqual(projects.map(({ name }) => name).sort(), there.projects.map(({ name }) => name).sort());
	assert.deepEqual((await ask()).projects, []);

	let [files, linked] = [0, 0];
	for (const { id } of projects) {
		const { files: list } = await (await fetch(`${at}/media/${id}`)).json();
		for (const file of list) {
			assert.equal((await fetch(`${at}/media/${id}/${file.id}`, { headers: { range: "bytes=0-99" } })).status, 206, file.name);
			files += 1;
		}
		const own = `${work}/new/projects/${id}/media`;
		if (list.length) for (const name of readdirSync(own)) if (statSync(`${own}/${name}`).nlink > 1) linked += 1;
	}
	assert.equal(linked, files, "every film is one file with two names: nothing was copied");
	assert.deepEqual(await everything(from, true), before, "their folder is byte for byte as it was, its times too");
	console.log(`PASS  ${projects.length} projects are here with ${files} files, none of them copied; ${Object.keys(before).length} files and folders there are as they were`);
} finally {
	editor.kill();
}
