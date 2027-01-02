// Takes the projects of the editor before this one over into the packed one, and uses them there:
//   node check/app/takeover.mjs PROGRAM FROM NEW [FILE]
// PROGRAM is the packed folder, FROM the data folder of the other editor, NEW an empty one. FILE is a
// project the other editor saved as one file.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const [, , program, from, data, file] = process.argv;
const node = join(program, "app", process.platform === "win32" ? "node.exe" : "node");
const starter = join(program, "app", "start.js");
const env = { ...process.env, BOPCUT_NEXT_DATA: data, BROWSER: "none" };

/** Every file with what is in it and when it was written. */
const everything = () =>
	readdirSync(from, { recursive: true, withFileTypes: true })
		.filter((one) => one.isFile())
		.map((one) => join(one.parentPath, one.name))
		.sort()
		.map((path) => `${path} ${statSync(path).mtimeMs} ${createHash("sha256").update(readFileSync(path)).digest("hex")}`);

const take = (...args) => {
	const { stdout, stderr, status } = spawnSync(node, [starter, "--takeover", "--from", from, ...args], { env, encoding: "utf8" });
	console.log(stdout + stderr);
	assert.equal(status, 0);
	return stdout;
};

const before = everything();
const looked = take();
assert.match(looked, /nothing was written/);
const many = Number(/(\d+) project\(s\) looked at/.exec(looked)[1]);
assert.ok(many > 0);
assert.match(take("--do", "all"), new RegExp(`${many} copied, 0 not`));
assert.match(take("--do", "all"), /0 copied, 0 not/);
assert.deepEqual(everything(), before, "the other editor's folder is as it was");
// Nobody outside is asked for fonts here.
assert.equal(process.env.BLOOD_FONTS, "none");

const editor = spawn(node, [starter, "--here"], { env, stdio: ["ignore", "pipe", "inherit"] });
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
	const agent = async (name, args) => {
		const answer = await fetch(`${at}/agent/mcp`, {
			method: "POST",
			headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
		});
		const { result } = await answer.json();
		assert.ok(result && !result.isError, JSON.stringify(result));
		return result.content[0].text;
	};
	const { projects } = await (await fetch(`${at}/projects?names=1`)).json();
	assert.equal(projects.length, many);
	for (const { id, name } of projects) {
		console.log(`== ${name}\n${await agent("read", { project: id })}`);
		const files = await agent("do", { project: id, ops: [{ do: "media.list" }] });
		console.log(files);
		assert.doesNotMatch(files, /MISSING/);
		const { files: list } = await (await fetch(`${at}/media/${id}`)).json();
		for (const file of list) assert.equal((await fetch(`${at}/media/${id}/${file.id}`, { headers: { range: "bytes=0-99" } })).status, 206, file.name);
	}
	if (file) {
		// The same project as a file: it opens beside the one that is here, and in its place when that is gone.
		const open = async () => (await fetch(`${at}/projects/file`, { method: "PUT", body: readFileSync(file) })).json();
		const beside = await open();
		console.log(JSON.stringify(beside));
		const { id } = projects.find((one) => looked.includes(one.id) && beside.id === `${one.id}-2`);
		assert.deepEqual([beside.ok, beside.missing], [true, []]);
		assert.equal((await fetch(`${at}/projects/${id}`, { method: "DELETE", headers: { origin: at } })).status, 200);
		const opened = await open();
		assert.deepEqual([opened.ok, opened.id, opened.missing], [true, id, []]);
	}
	console.log(`PASS  ${many} projects came over`);
} finally {
	editor.kill();
}
