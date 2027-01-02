// What was thrown away and comes back (removed.js):
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/removed.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { DAYS } from "../../web/removed-lists.js";
import { Agents } from "../agents.js";
import { packed } from "../bundle.js";
import { carry } from "../carry.js";
import { Files } from "../files.js";
import { serve } from "../http.js";
import { mediaHandler } from "../media-http.js";
import { Outside } from "../outside.js";
import { Removed } from "../removed.js";
import { projectsHandler } from "../projects-http.js";
import { makeHost, makeRooms, REAL, tempRoot } from "./setup.mjs";

const TIME = { timeout: 120000, skip: REAL ? false : "needs the real module: set CORE_WASM" };
const DAY = 86_400_000;

async function server(t, root) {
	root ??= await tempRoot();
	const footage = await tempRoot();
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const probe = async (path) => ({ kind: /\.png$/.test(path) ? "image" : "video", ...(!/\.png$/.test(path) && { duration: 20 }), width: 1080, height: 1920 });
	const files = new Files({ root, outside, folders: [footage], probe });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files });
	const web = await serve(rooms, { also: [projectsHandler(agents), mediaHandler(agents)] });
	const close = async () => {
		await agents.close();
		await web.close();
		await rooms.close();
	};
	t.after(close);
	const { origin } = new URL(web.at);
	const send = async (path, method, body) => {
		const got = await fetch(`${web.at}${path}`, { method, headers: { origin }, ...(body && { body: JSON.stringify(body) }) });
		return { status: got.status, ...(await got.json()) };
	};
	const edit = async (project, ...ops) => {
		const got = await agents.tool("do", { project, ops });
		if (!got.ok) throw Error(got.text ?? got.why);
		return got;
	};
	const removed = async () => (await send("/projects?removed=1", "GET")).removed;
	const bin = (id) => (outside.kept(id, "media")?.files ?? []).map((file) => file.id);
	return { root, footage, rooms, outside, files, agents, send, edit, removed, bin, close };
}

/** A project with the clip `take` of a video that was copied into it, with its words. */
async function film(t) {
	const from = await server(t);
	await writeFile(`${from.footage}/take 1.mp4`, "the take ".repeat(1000));
	const made = await from.agents.tool("do", { ops: [{ do: "new", name: "Film" }, { do: "media.add", path: "take 1.mp4", copy: true }, { do: "media.words", media: "take-1", words: [["hello", 1, 1.5]] }, { do: "place", media: "take-1", duration: 10, id: "take" }] });
	assert.ok(made.ok, made.text ?? made.why);
	const [id] = await from.rooms.list();
	return { ...from, id, file: `${from.root}/${id}/media/take 1.mp4` };
}
/** What goes on after an answer. */
const soon = async (is) => {
	for (let i = 0; i < 200 && !is(); i += 1) await new Promise((done) => setTimeout(done, 10));
	assert.ok(is());
};

test("a file that was thrown away comes back with the clip that plays it, also after the server started again", TIME, async (t) => {
	const from = await film(t);
	await from.edit(from.id, { do: "delete", clip: "take" });
	const gone = await from.send(`/media/${from.id}`, "POST", { do: "take", media: ["take-1"] });
	assert.deepEqual(gone.keys, [`file/${from.id}/take-1`]);
	assert.deepEqual([from.bin(from.id), existsSync(from.file)], [[], true]);
	// Another file of the same name is another one, and its clip plays that.
	await writeFile(`${from.footage}/take 1.mp4`, "another one");
	await from.edit(from.id, { do: "media.add", path: "take 1.mp4", copy: true });
	assert.deepEqual(from.bin(from.id), ["take-1-2"]);
	await from.edit(from.id, { do: "undo" });
	await soon(() => from.bin(from.id).includes("take-1"));
	assert.equal(from.outside.words(from.id, "take-1")[0].text, "hello");
	assert.deepEqual(await from.removed(), []);

	await from.edit(from.id, { do: "delete", clip: "take" }, { do: "media.remove", media: "take-1" });
	await from.close();
	const next = await server(t, from.root);
	const [one] = await next.removed();
	assert.deepEqual([one.what, one.name, one.project, one.until - one.at, one.bytes], ["file", "take 1.mp4", from.id, DAYS * DAY, 9000]);
	assert.equal((await next.send("/projects", "POST", { back: one.key })).id, "take-1");
	assert.deepEqual(next.bin(from.id), ["take-1", "take-1-2"], "where it stood");
	assert.equal((await next.send("/projects", "POST", { back: [one.key] })).back[0].name, "take 1.mp4", "it is there by now");
	assert.equal((await next.send("/projects", "POST", { back: [`file/${from.id}/nothing`] })).status, 404);
});

test("a file thrown away goes for good when its time is over or the person clears it, and only its own copy", TIME, async (t) => {
	const from = await film(t);
	const { id: copy } = await from.send(`/projects/${from.id}`, "POST", { copy: true });
	const other = `${from.root}/${copy}/media/take 1.mp4`;
	assert.equal((await stat(from.file)).ino, (await stat(other)).ino);
	for (const id of [from.id, copy]) await from.edit(id, { do: "delete", clip: "take" });
	await from.edit(from.id, { do: "media.remove", media: "take-1" });
	// A copy of the project and its file have nothing of what was thrown away.
	const { id: third } = await from.send(`/projects/${from.id}`, "POST", { copy: true });
	assert.deepEqual([from.outside.kept(third, "media"), readdirSync(`${from.root}/${third}/media`)], [{ files: [] }, []]);
	const whole = [];
	for await (const part of (await packed(from.id, (await (await from.rooms.open(from.id)).load()).text, from)).stream()) whole.push(Buffer.from(part));
	assert.ok(!Buffer.concat(whole).includes("take 1.mp4"));

	// Loose files are others.
	await from.send(`/projects/${from.id}`, "POST", { clear: true });
	assert.ok(existsSync(from.file));
	from.agents.removed.now = () => Date.now() + (DAYS - 1) * DAY;
	assert.equal(await from.agents.removed.sweep(), 0);
	assert.ok(existsSync(from.file));
	from.agents.removed.now = () => Date.now() + (DAYS + 1) * DAY;
	// The other project has it still: nothing comes free.
	assert.equal(await from.agents.removed.sweep(), 0);
	assert.deepEqual([existsSync(from.file), readFileSync(other).length, from.outside.words(from.id, "take-1"), from.bin(copy)], [false, 9000, null, ["take-1"]]);

	await from.edit(copy, { do: "media.remove", media: "take-1" });
	const [{ key }] = await from.removed();
	assert.equal((await from.send("/projects", "POST", { end: [key] })).bytes, 9000);
	assert.deepEqual([existsSync(other), await from.removed()], [false, []]);
});

test("what is thrown away says how much room it still takes, also when two of it share a file", TIME, async (t) => {
	const from = await film(t);
	const { id: copy } = await from.send(`/projects/${from.id}`, "POST", { copy: true });
	const sum = async () => (await from.removed()).reduce((all, { bytes }) => all + bytes, 0);
	await from.send(`/projects/${from.id}`, "DELETE");
	const first = await sum();
	await from.send(`/projects/${copy}`, "DELETE");
	const said = await sum();
	assert.ok(said - first >= 9000, `${first} bytes, then ${said}: the file both had is in it`);
	assert.equal((await from.send("/projects", "GET")).removed, said);
	const keys = (await from.removed()).map(({ key }) => key);
	assert.equal((await from.send("/projects", "POST", { end: keys })).bytes, said);
});

test("clearing goes on where one project can't be read, and says so; throwing something away ends what is over", TIME, async (t) => {
	const from = await film(t);
	const { id: copy } = await from.send(`/projects/${from.id}`, "POST", { copy: true });
	const other = `${from.root}/${copy}/media/take 1.mp4`;
	for (const id of [from.id, copy]) await from.edit(id, { do: "delete", clip: "take" }, { do: "media.remove", media: "take-1" });
	const open = from.rooms.open.bind(from.rooms);
	from.rooms.open = (id) => (id === from.id ? Promise.reject(Error("another program has it")) : open(id));
	await assert.rejects(from.agents.removed.end(() => true), /another program/);
	assert.deepEqual([existsSync(from.file), existsSync(other)], [true, false]);
	from.rooms.open = open;
	// Nobody looks at the list of projects, and a month goes by.
	from.agents.removed.now = () => Date.now() + (DAYS + 1) * DAY;
	await writeFile(`${from.footage}/more.mp4`, "more");
	await from.edit(copy, { do: "media.add", path: "more.mp4" }, { do: "media.remove", media: "more" });
	await soon(() => !existsSync(from.file));
});

test("a clip has its file however it came back: with no step, as another take of a voice, and pasted in another project", TIME, async (t) => {
	const from = await film(t);
	// The server ended between the step and the look after it.
	from.outside.setKept(from.id, "media", { files: [] });
	assert.deepEqual(from.bin(from.id), []);
	assert.deepEqual((await from.send(`/media/${from.id}`, "GET")).files.map(({ id, missing }) => [id, missing]), [["take-1", undefined]]);

	// A voice plays one of its takes. A step that brings it has both, and one that does not leaves the other one away.
	const text = JSON.stringify({ scenes: [{ tracks: [{ mediaId: "a", params: { "voice.takes": [{ media: "a" }, { media: "b" }] } }] }] });
	const removed = new Removed({ root: from.root, outside: from.outside, rooms: { open: async () => ({ load: async () => ({ text: Buffer.from(text) }) }) } });
	const bin = (...ids) => from.outside.setKept("voices", "media", { files: ids.map((id) => ({ id, name: id, path: `/in/${id}.wav` })) });
	bin("a", "b", "c");
	bin();
	assert.deepEqual(await removed.played("voices"), ["a"]);
	bin();
	assert.deepEqual((await removed.played("voices", text)).sort(), ["a", "b"]);

	await from.edit(from.id, { do: "delete", clip: "take" }, { do: "media.remove", media: "take-1" });
	assert.ok((await from.agents.tool("do", { ops: [{ do: "new", name: "Second" }] })).ok);
	const pasted = await carry(from.agents, "second", { from: from.id, text: JSON.stringify([{ mediaId: "take-1" }]) });
	assert.equal(pasted.brought, 1);
	assert.equal(from.outside.words("second", JSON.parse(pasted.text)[0].mediaId)[0].text, "hello");
	// A file that lies aside under the same id there is another one.
	await from.edit("second", { do: "media.remove", media: "take-1" });
	await from.agents.removed.end(({ key }) => key.startsWith(`file/${from.id}/`));
	await assert.rejects(carry(from.agents, "second", { from: from.id, text: JSON.stringify([{ mediaId: "take-1" }]) }), /not where it was/);
});

test("a project that was thrown away comes back with its files, beside another one that has its name by now", TIME, async (t) => {
	const from = await film(t);
	const { key } = await from.send(`/projects/${from.id}`, "DELETE");
	assert.deepEqual(await from.rooms.list(), []);
	assert.deepEqual((await from.removed()).map(({ key: one, what, name }) => [one, what, name]), [[key, "project", "Film"]]);
	assert.ok((await from.agents.tool("do", { ops: [{ do: "new", name: "Film" }] })).ok);
	const back = await from.send("/projects", "POST", { back: key });
	assert.deepEqual([back.id, back.name], [`${from.id}-2`, "Film"]);
	assert.equal(from.outside.kept(back.id, "media").files[0].path, `${from.root}/${back.id}/media/take 1.mp4`);
	assert.match((await from.agents.tool("read", { project: back.id })).text, /take/);
	// Gone for good only once the person says so.
	const again = await from.send(`/projects/${back.id}`, "DELETE");
	assert.ok((await from.send("/projects", "POST", { end: [again.key] })).bytes > 9000);
	assert.deepEqual([readdirSync(from.root).filter((name) => /^\.(removed|deleted)/.test(name)), await from.removed()], [[], []]);
	// Nobody reaches another folder with a key.
	for (const bad of ["project/../x", `project/${from.id}`, "template/../../a.json", "list/media/files/a", "file/../a"]) assert.ok((await from.send("/projects", "POST", { back: bad })).status >= 400, bad);
});

test("styles, curves and templates lie aside too, and a template comes back with its files", TIME, async (t) => {
	const from = await film(t);
	from.outside.setLibrary("animation", { curves: ["0.1 0 0.9 1", "0.3 0 0.7 1"] });
	from.outside.setLibrary("animation", { curves: ["0.3 0 0.7 1"] });
	from.outside.setLibrary("text", { styles: { Mine: { fontSize: 9 } }, default: "Mine" });
	from.outside.setLibrary("text", { styles: {}, gone: [{ name: "Mine", look: { fontSize: 9 } }, { name: "Bold" }] });
	// What is written of something else since keeps them.
	from.outside.setLibrary("animation", { curves: ["0.3 0 0.7 1", "0 0 1 1"] });
	await from.agents.templates.keep(from.id, "intro", { about: { name: "Opening sign" }, clips: [{ mediaId: "take-1" }] });
	const files = readdirSync(from.agents.templates.folder);
	await from.agents.templates.keep(from.id, "intro", null);
	assert.deepEqual([from.outside.templates(), readdirSync(from.agents.templates.folder)], [[], files]);
	const all = await from.removed();
	assert.deepEqual(all.map(({ what, name }) => `${what} ${name}`).sort(), ["curve 0.1 0 0.9 1", "style Bold", "style Mine", "template Opening sign"]);
	for (const { key } of all) assert.equal((await from.send("/projects", "POST", { back: key })).status, 200, key);
	assert.deepEqual(from.outside.library("animation"), { curves: ["0.3 0 0.7 1", "0 0 1 1", "0.1 0 0.9 1"] });
	assert.deepEqual(from.outside.library("text"), { styles: { Mine: { fontSize: 9 } }, default: "Mine", gone: [] });
	assert.deepEqual(from.outside.templates().map(({ id, name, plays }) => [id, name, plays]), [["intro", "Opening sign", 1]]);
	// For good: then its files go as well.
	await from.agents.templates.keep(from.id, "intro", null);
	await from.agents.removed.end(() => true);
	assert.deepEqual([await from.removed(), readdirSync(from.agents.templates.folder)], [[], []]);
});

test("on a full disk files, curves and projects can be thrown away, and clearing makes room", TIME, async (t) => {
	const root = await tempRoot();
	if (spawnSync("mount", ["-t", "tmpfs", "-o", "size=3m", "tmpfs", root]).status !== 0) return t.skip("no small disk can be made here");
	t.after(() => spawnSync("umount", ["-l", root]));
	const from = await server(t, root);
	await writeFile(`${from.footage}/take 1.mp4`, Buffer.alloc(300_000, 7));
	const made = await from.agents.tool("do", { ops: [{ do: "new", name: "Film" }, { do: "media.add", path: "take 1.mp4", copy: true }] });
	assert.ok(made.ok, made.text);
	const [id] = await from.rooms.list();
	from.outside.setLibrary("animation", { curves: ["0.1 0 0.9 1"] });
	await mkdir(`${root}/rest`);
	for (const size of [65536, 4096, 1]) {
		try {
			for (let i = 0; ; i += 1) writeFileSync(`${root}/rest/${size}-${i}`, Buffer.alloc(size, 1));
		} catch (error) {
			assert.equal(error.code, "ENOSPC");
		}
	}
	assert.throws(() => writeFileSync(`${root}/more`, "x"), { code: "ENOSPC" });
	const gone = await from.send(`/media/${id}`, "POST", { do: "remove", media: "take-1" });
	assert.equal(gone.status, 200, gone.why);
	from.outside.setLibrary("animation", { curves: [] });
	assert.deepEqual((await from.removed()).map(({ what }) => what).sort(), ["curve", "file"]);
	const { status, key, why } = await from.send(`/projects/${id}`, "DELETE");
	assert.equal(status, 200, why);
	const { bytes } = await from.send("/projects", "POST", { end: [key] });
	assert.ok(bytes >= 300_000, `${bytes} came free`);
	writeFileSync(`${root}/more`, Buffer.alloc(200_000));
});
