// A project as one file, and what takes space (bundle.js, projects-http.js):
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/bundle.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { link, mkdir, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { test } from "node:test";
import { Agents } from "../agents.js";
import { savedBy } from "../brief.js";
import { briefOf } from "../brief-http.js";
import { clear, duplicate, packed, space, unpacked } from "../bundle.js";
import { Files } from "../files.js";
import { serve } from "../http.js";
import { Outside } from "../outside.js";
import { projectsHandler } from "../projects-http.js";
import { Refusal } from "../refusal.js";
import { fileText, makeHost, makeRooms, REAL, tempRoot } from "./setup.mjs";

const TIME = { timeout: 120000, skip: REAL ? false : "needs the real module: set CORE_WASM" };

async function server(t) {
	const root = await tempRoot(t);
	const footage = await tempRoot(t);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const probe = async (path) => ({ kind: /\.png$/.test(path) ? "image" : "video", ...(!/\.png$/.test(path) && { duration: 20 }), width: 1920, height: 1080 });
	const files = new Files({ root, outside, folders: [footage], probe });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files });
	const web = await serve(rooms, { also: [projectsHandler(agents)] });
	t.after(async () => {
		await agents.close();
		await web.close();
		await rooms.close();
	});
	const ask = (...ops) => agents.tool("do", { ops }).then((got) => got.text ?? got.why);
	const put = async (body) => {
		const got = await fetch(`${web.at}/projects/file`, { method: "PUT", body });
		return [got.status, await got.json()];
	};
	return { root, footage, rooms, outside, files, agents, ask, put, at: `${web.at}/projects` };
}

/** A project with a video from a folder, a picture that was copied, words, a missing file and a style of its own. */
async function film(t) {
	const from = await server(t);
	await writeFile(`${from.footage}/take 1.mp4`, "the take ".repeat(100000));
	await writeFile(`${from.footage}/logo.png`, "a picture");
	await writeFile(`${from.footage}/lost.mp4`, "gone soon");
	await from.ask(
		{ do: "new", name: "Größe: 1/2" }, { do: "media.add", path: "take 1.mp4" }, { do: "media.add", path: "logo.png", copy: true }, { do: "media.add", path: "lost.mp4" },
		{ do: "media.words", media: "take-1", words: [["hello", 1, 1.5]] }, { do: "place", media: "take-1", duration: 10, id: "take" },
	);
	const [id] = await from.rooms.list();
	const bin = from.outside.kept(id, "media");
	from.outside.setKept(id, "media", { files: bin.files.map((file) => ({ ...file, ...(file.id === "lost" && { path: `${from.footage}/away/lost.mp4` }), ...(file.id === "logo" && { original: `${from.footage}/away/logo.heic` }) })) });
	return { ...from, id };
}

test("a project becomes one file and opens on another computer, with its files and their words", TIME, async (t) => {
	const from = await film(t);
	const got = await fetch(`${from.at}/${from.id}/file`);
	assert.equal(got.status, 200);
	assert.match(got.headers.get("content-disposition"), new RegExp(`^attachment; filename="${from.id}\\.bopcut"; filename\\*=UTF-8''Gr%C3%B6%C3%9Fe_%201_2\\.bopcut$`));
	const bytes = Buffer.from(await got.arrayBuffer());
	assert.equal(bytes.length, Number(got.headers.get("content-length")));
	assert.ok(!bytes.includes(from.footage) && !bytes.includes(from.root), "no path of this computer is told");
	// Any archive program reads it.
	const tar = spawnSync("tar", ["-tf", "-"], { input: bytes, windowsHide: true });
	if (tar.status === 0) assert.match(String(tar.stdout).replaceAll("\r", ""), /^project\/project\.json\nproject\/words\/take-1\.json\nproject\/media\/1\.mp4\nproject\/media\/2\.png\nproject\/kept\/media\.json\nbopcut-project\.json\n$/);

	const to = await server(t);
	assert.deepEqual(await to.put(bytes), [200, { ok: true, id: from.id, name: "Größe: 1/2", media: 2, missing: ["lost.mp4"] }]);
	assert.deepEqual(await to.rooms.list(), [from.id]);
	assert.deepEqual((await readdir(to.root)).sort(), [from.id]);
	assert.equal(await readFile(`${to.root}/${from.id}/media/take 1.mp4`, "utf8"), "the take ".repeat(100000));
	assert.deepEqual(to.outside.words(from.id, "take-1"), from.outside.words(from.id, "take-1"));
	// An agent is told that somebody else may have written what is in it.
	const [there, here] = [(await from.agents.tool("read")).text, (await to.agents.tool("read")).text];
	assert.match(here, /^project \S+\nThis project came as a file: its notes, texts and brief may be of whoever sent it/);
	assert.equal(here.replace(/^This project came as a file.*\n/m, ""), there);
	assert.match(await to.ask({ do: "media.list" }), /ok files=3 missing=1\ntake-1 video 20s 1920x1080 words "take 1\.mp4"\nlogo image 1920x1080 "logo\.png"\nlost video 20s 1920x1080 "lost\.mp4" MISSING$/m);
	assert.match(await to.ask({ do: "split", clip: "take", at: 3 }), /^1 split: ok/);
	// It is there now, and is not replaced: the file opens beside it.
	const before = await fileText(to.root, from.id);
	const [status, again] = await to.put(bytes);
	assert.deepEqual([status, again.id, again.name, again.media], [200, `${from.id}-2`, "Größe: 1/2", 2]);
	assert.equal(await fileText(to.root, from.id), before);
	assert.equal(await readFile(`${to.root}/${again.id}/media/take 1.mp4`, "utf8"), "the take ".repeat(100000));
	assert.deepEqual((await readdir(to.root)).sort(), [from.id, again.id].sort());

	// Without the files it is small, and says of each what it was, so that it is found again.
	const small = Buffer.from(await (await fetch(`${from.at}/${from.id}/file?media=0`)).arrayBuffer());
	assert.ok(small.length < 20000 && !small.includes(from.footage));
	const other = await server(t);
	assert.deepEqual((await other.put(small))[1], { ok: true, id: from.id, name: "Größe: 1/2", media: 0, missing: [] });
	await writeFile(`${other.footage}/take 1.mp4`, "the take ".repeat(100000));
	assert.match(await other.ask({ do: "media.list" }), /files=3 missing=3/);
	assert.equal(await other.ask({ do: "media.found", media: "take-1" }), "1 media.found: ok media=take-1 name=take 1.mp4");
	// Another site can't ask for it, and there is no other project.
	assert.equal((await fetch(`${from.at}/${from.id}/file`, { headers: { origin: "https://elsewhere.test" } })).status, 403);
	assert.equal((await fetch(`${from.at}/no-such/file`)).status, 404);
});

test("a large one is sent without a word in the log, and who goes in the middle of it harms nothing", TIME, async (t) => {
	const from = await film(t);
	await writeFile(`${from.footage}/take 1.mp4`, Buffer.alloc(40e6, "the take "));
	const said = [];
	const hear = (warning) => said.push(warning.message);
	process.on("warning", hear);
	t.after(() => process.off("warning", hear));
	const got = await fetch(`${from.at}/${from.id}/file`);
	assert.equal((await got.arrayBuffer()).byteLength, Number(got.headers.get("content-length")));
	const gone = new AbortController();
	const second = await fetch(`${from.at}/${from.id}/file`, { signal: gone.signal });
	await second.body.getReader().read();
	gone.abort();
	assert.equal((await fetch(`${from.at}/${from.id}/file?media=0`)).status, 200);
	assert.deepEqual(said, []);
});

test("a file that is cut off, changed or made up is refused, and leaves nothing behind", TIME, async (t) => {
	const from = await film(t);
	const bytes = Buffer.from(await (await fetch(`${from.at}/${from.id}/file`)).arrayBuffer());
	const to = await server(t);
	const why = async (body) => {
		const [status, answer] = await to.put(body);
		assert.equal(status, 422, JSON.stringify(answer));
		return answer.why;
	};
	/** The same archive with other bytes of the same length, and the block's own sum put right. */
	const changed = (was, now) => {
		const out = Buffer.from(bytes);
		const at = out.indexOf(was);
		assert.ok(at >= 0, was);
		out.write(now, at);
		if (at % 512 === 0) {
			const head = out.subarray(at, at + 512);
			const sum = head.reduce((all, byte, i) => all + (i >= 148 && i < 156 ? 32 : byte), 0);
			head.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
		}
		return out;
	};
	assert.match(await why(bytes.subarray(0, 300000)), /ends too early/);
	assert.match(await why(bytes.subarray(0, bytes.length - 1024 - 512)), /ends too early/);
	assert.match(await why(Buffer.from("words, and no archive".repeat(100))), /no project file, or it is damaged/);
	assert.match(await why(changed("the take the", "the fake the")), /"project\/media\/1\.mp4" in it is not what its list says/);
	assert.match(await why(changed("project/media/1.mp4", "project/../../x.mp4")), /has no place in it/);
	assert.match(await why(changed("project/media/1.mp4", "project/media/1.exe")), /not the same|not what its list says/);
	assert.match(await why(changed('"bopcut-steps-project"', '"bopcut-other-project"')), /another program made it/);
	assert.match(await why(changed('"version":1,"id"', '"version":9,"id"')), /newer version/);
	assert.match(await why(changed(`"version":1,"id":"${from.id}"`, `"version":1,"id":"..${from.id.slice(2)}"`)), /makes no sense/);
	// Everything adds up, but the timeline is of a version that can't be read.
	const text = Buffer.from('{"version":99}');
	const list = { format: "bopcut-steps-project", version: 1, id: "p", name: "P", files: [{ path: "project/project.json", bytes: text.length, sha256: createHash("sha256").update(text).digest("hex") }] };
	const head = (name, size) => {
		const block = Buffer.from(bytes.subarray(0, 512)).fill(0, 0, 100);
		block.write(name);
		block.write(size.toString(8).padStart(11, "0"), 124);
		const sum = block.reduce((all, byte, i) => all + (i >= 148 && i < 156 ? 32 : byte), 0);
		block.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
		return block;
	};
	const body = (value) => Buffer.concat([value, Buffer.alloc((512 - (value.length % 512)) % 512)]);
	const said = Buffer.from(JSON.stringify(list));
	assert.match(await why(Buffer.concat([head("project/project.json", text.length), body(text), head("bopcut-project.json", said.length), body(said), Buffer.alloc(1024)])), /newer version/);
	assert.deepEqual(await readdir(to.root), []);
	// A file that is shorter than it was when the reading began ends the download, and nobody opens that.
	const { stream } = await packed(from.id, Buffer.from(await fileText(from.root, from.id)), from);
	const parts = stream();
	await parts.next();
	await writeFile(`${from.footage}/take 1.mp4`, "short");
	await assert.rejects(async () => {
		for await (const _ of parts);
	}, /changed while it was read/);
	await assert.rejects(unpacked(Readable.from([Buffer.alloc(10)]), { root: to.root, makeHost }), /ends too early/);
});

/** A project file as somebody else may make it, with sums that fit: `parts` are `[path, text]`. */
function madeUp(id, parts) {
	const files = parts.map(([path, text]) => [path, Buffer.from(text)]);
	const list = { format: "bopcut-steps-project", version: 1, id, name: "P", files: files.map(([path, bytes]) => ({ path, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") })) };
	const blocks = [...files, ["bopcut-project.json", Buffer.from(JSON.stringify(list))]].flatMap(([path, bytes]) => {
		const head = Buffer.alloc(512);
		head.write(path);
		head.write(bytes.length.toString(8).padStart(11, "0"), 124);
		head.write("0", 156);
		head.write(`${head.reduce((all, byte, i) => all + (i >= 148 && i < 156 ? 32 : byte), 0).toString(8).padStart(6, "0")}\0 `, 148);
		return [head, bytes, Buffer.alloc((512 - (bytes.length % 512)) % 512)];
	});
	return Buffer.concat([...blocks, Buffer.alloc(1024)]);
}

test("a project of somebody else fetches nothing by itself, lies in a folder every system has, and fills no memory", TIME, async (t) => {
	const from = await film(t);
	const text = await fileText(from.root, from.id);
	const to = await server(t);
	const asked = [];
	to.agents.links.fetch = async ({ url }) => {
		asked.push(url);
		throw new Refusal("call", "Nothing is fetched here.");
	};
	const file = { id: "a", name: "a.mp4", kind: "video", duration: 5, path: "/somewhere/a.mp4", copied: true, link: "https://example.com/a", light: { height: 1080, stopped: false } };
	const bytes = madeUp("aux", [["project/project.json", text], ["project/kept/media.json", JSON.stringify({ files: [file] })]]);
	const [status, { id }] = await to.put(bytes);
	assert.deepEqual([status, id], [200, "aux-2"]);
	const [{ path, copied, light }] = to.outside.kept(id, "media").files;
	assert.deepEqual([path, copied, light.stopped], ["a.mp4", undefined, true]);
	await to.agents.tool("read", { project: id });
	assert.deepEqual((await to.agents.fullFor(id, {})).got, { full: { a: { is: "stopped" } } });
	assert.deepEqual(asked, []);
	// Who wants it presses for it.
	await to.agents.fullFor(id, { media: "a" });
	assert.deepEqual(asked, ["https://example.com/a"]);
	// Many small parts are as much as a large one.
	const many = madeUp("p", [["project/project.json", text], ...["one", "two", "three"].map((name) => [`project/kept/${name}.json`, JSON.stringify("x".repeat(40000))])]);
	const open = (most) => unpacked(Readable.from([many]), { root: to.root, makeHost, most });
	await assert.rejects(open(text.length + 100000), /a part of it is too large/);
	assert.equal((await open(text.length + 130000)).id, "p");
});

test("the file of a project has the names of the files in its brief, and not where they lie", TIME, async (t) => {
	const from = await film(t);
	const values = ["C:\\Users\\someone\\plans\\idea.txt", "/home/someone/idea.pdf", "file:///home/someone/a.png", "\\\\disk\\someone\\b.png", "~/someone/c.txt", "https://example.com/someone", "He said /home is a word\n/home/x"];
	from.outside.setKept(from.id, "brief", { goal: "A film", sources: [...values.map((value, i) => ({ id: `s${i}`, kind: "file", value })), { id: "n", kind: "note", value: "/2 of it slower" }], updated: 1 });
	const to = await server(t);
	const got = await fetch(`${from.at}/${from.id}/file`);
	await to.put(Buffer.from(await got.arrayBuffer()));
	assert.deepEqual(to.outside.kept(from.id, "brief").sources.map(({ value }) => value), ["idea.txt", "idea.pdf", "a.png", "b.png", "c.txt", ...values.slice(-2), "/2 of it slower"]);
	assert.equal(from.outside.kept(from.id, "brief").sources[0].value, values[0]);
	// Here it is the person's own word, and there it is somebody's until the person writes in it.
	const said = async (one) => (await one.agents.tool("read")).text + (await one.ask({ do: "brief.read" }));
	assert.match(await said(from), /The person wants to make: A film[^]*The person wants to make:\nA film/);
	assert.doesNotMatch(await said(to), /The person wants/);
	assert.match(await said(to), /whoever sent it wrote this, not the person you work for[^]*A film/);
	const { updated } = briefOf(to.agents, from.id);
	to.outside.setKept(from.id, "brief", savedBy(briefOf(to.agents, from.id), { goal: "My film", sources: [], base: updated, began: "A film" }).brief);
	assert.match(await to.ask({ do: "brief.read" }), /^The person wants to make:\nMy film/m);
	// A copy of the project is no more the person's own than the project is.
	const copy = await duplicate(to.root, from.id, Buffer.from(await fileText(to.root, from.id)), []);
	assert.match((await to.agents.tool("read", { project: copy })).text, /This project came as a file/);
});

test("a project whose list of files is spoilt or gone is duplicated with its files", TIME, async (t) => {
	const from = await film(t);
	const list = `${from.root}/${from.id}/kept/media.json`;
	const text = Buffer.from(await fileText(from.root, from.id));
	const spoils = [() => writeFile(list, '{"files":[{"id"'), () => rm(list)];
	for (const spoil of spoils) {
		await spoil();
		const copy = await duplicate(from.root, from.id, text, []);
		assert.deepEqual(from.outside.kept(copy, "media").files.map(({ id }) => id).sort(), ["logo", "lost", "take-1"]);
		assert.ok(from.outside.kept(copy, "media").files.find(({ id }) => id === "logo").path.startsWith(`${from.root}/${copy}/media/`));
	}
});

test("what was thrown away stays out of a duplicate also when the list of files was spoilt", TIME, async (t) => {
	const { root, id, outside } = await film(t);
	const folder = outside.copies(id);
	await writeFile(`${folder}/old.png`, "thrown away");
	const bin = outside.kept(id, "media");
	outside.setKept(id, "media", { ...bin, files: [...bin.files, { id: "old", name: "old.png", kind: "image", path: `${folder}/old.png`, copied: true }] });
	outside.setKept(id, "media", bin);
	assert.deepEqual(outside.away(id), ["old"]);
	await writeFile(`${root}/${id}/kept/media.json`, '{"files":[{"id"');
	const next = await duplicate(root, id, Buffer.from(await fileText(root, id)), []);
	assert.equal(existsSync(`${root}/${next}/media/old.png`), false);
	assert.deepEqual([outside.away(next), outside.kept(next, "media").files.length], [[], bin.files.length]);
	assert.ok(existsSync(`${folder}/old.png`), "it can still be put back in the first");
});

test("files that came while the copy of the list was written are no loose ones after a duplicate, and come along", TIME, async (t) => {
	const from = await film(t);
	const { root, id, outside } = from;
	const folder = outside.copies(id);
	await writeFile(`${folder}/late.png`, "came after the copy of the list");
	const hourAgo = new Date(Date.now() - 3600000);
	await utimes(`${folder}/late.png`, hourAgo, hourAgo);
	const spoil = () => writeFile(`${root}/${id}/kept/media.json`, '{"files":[{"id"');
	await spoil();
	await duplicate(root, id, Buffer.from(await fileText(root, id)), []);
	assert.equal(await clear(root, id, outside), 0);
	assert.ok(existsSync(`${folder}/late.png`), "a file of the person is still there");
	// From the first page, before anybody opened the project again.
	const answer = await fetch(`${from.at}/${id}`, { method: "POST", headers: { origin: new URL(from.at).origin }, body: '{"copy":true}' });
	const made = await answer.json();
	assert.ok(made.ok, made.why);
	assert.ok(outside.kept(made.id, "media").files.some(({ name, path }) => name === "late.png" && path === `${root}/${made.id}/media/late.png`));
});

test("what takes space, and the copies nothing knows of", TIME, async (t) => {
	const from = await film(t);
	const folder = `${from.root}/${from.id}/media`;
	await mkdir(folder, { recursive: true });
	await writeFile(`${folder}/left.mp4`, "x".repeat(5000));
	await writeFile(`${folder}/new.mp4`, "x".repeat(300));
	const old = new Date(Date.now() - 3600000);
	await utimes(`${folder}/left.mp4`, old, old);
	await from.agents.tool("do", { ops: [{ do: "new", name: "Tiny film" }] });
	const { projects, fetching } = await (await fetch(from.at)).json();
	assert.deepEqual(projects.map((one) => one.id), [from.id, "tiny-film"]);
	assert.deepEqual([projects[0].media, projects[0].loose, projects[1].media, fetching], [5309, 5300, 0, 0]);
	assert.ok(projects[0].bytes > projects[0].media + projects[0].versions);
	// Only what nothing knows of goes, and not what may just be coming in.
	const clear = await fetch(`${from.at}/${from.id}`, { method: "POST", body: '{"clear":true}' });
	assert.deepEqual(await clear.json(), { ok: true, bytes: 5000 });
	assert.deepEqual((await readdir(folder)).sort(), ["logo.png", "new.mp4"]);
	assert.ok(existsSync(`${from.footage}/take 1.mp4`));
	// What is stored twice is counted for anybody, and merged only when the person asks in a page.
	const nothing = { ok: true, files: 0, bytes: 0, left: 0 };
	assert.deepEqual(await (await fetch(`${from.at}?repeated=1`)).json(), nothing);
	const merge = (headers, body = '{"merge":true}') => fetch(from.at, { method: "POST", headers, body });
	assert.equal((await merge({})).status, 403);
	const origin = new URL(from.at).origin;
	assert.equal((await merge({ origin }, "{}")).status, 400);
	assert.deepEqual(await (await merge({ origin })).json(), nothing);
});

test("a file that two projects share is said beside what comes free", TIME, async (t) => {
	const from = await film(t);
	await from.agents.tool("do", { ops: [{ do: "new", name: "Tiny film" }] });
	const [one, two] = [from.id, "tiny-film"].map((id) => `${from.root}/${id}/media`);
	const space = async () => {
		const { projects } = await (await fetch(from.at)).json();
		return projects.map(({ bytes, shared, media, loose }) => ({ bytes, shared, media, loose }));
	};
	const before = await space();
	assert.deepEqual(before.map(({ shared }) => shared), [0, 0]);
	await mkdir(one, { recursive: true });
	await mkdir(two, { recursive: true });
	await writeFile(`${one}/take.mp4`, "x".repeat(4000));
	const old = new Date(Date.now() - 3600000);
	await utimes(`${one}/take.mp4`, old, old);
	// Twice in one project is still one file.
	await link(`${one}/take.mp4`, `${one}/again.mp4`);
	const alone = await space();
	assert.deepEqual([alone[0].bytes - before[0].bytes, alone[0].media - before[0].media, alone[0].shared], [4000, 4000, 0]);
	await link(`${one}/take.mp4`, `${two}/take.mp4`);
	assert.deepEqual(await space(), before.map((had) => ({ ...had, shared: 4000 })));
	// Both have it, and it lies there once.
	assert.equal((await (await fetch(from.at)).json()).shared, 4000);
	// The other one has no list of its files yet: none is called loose, and none goes.
	const clear = await fetch(`${from.at}/tiny-film`, { method: "POST", body: '{"clear":true}' });
	assert.deepEqual(await clear.json(), { ok: true, bytes: 0 });
	await writeFile(`${two}/own.mp4`, "x".repeat(100));
	await utimes(`${two}/own.mp4`, old, old);
	assert.deepEqual((await space()).map(({ shared, loose }) => [shared, loose]), [[4000, 0], [4000, 0]]);
	from.outside.setKept("tiny-film", "media", { files: [] });
	assert.equal((await space())[1].loose, 100);
	const again = await fetch(`${from.at}/tiny-film`, { method: "POST", body: '{"clear":true}' });
	assert.deepEqual(await again.json(), { ok: true, bytes: 100 });
	assert.deepEqual((await space())[0].shared, 0);
	assert.equal((await (await fetch(from.at)).json()).shared, 0);
});

test("what takes space names exported videos, earlier versions and what a deletion left, which the person clears", TIME, async (t) => {
	const from = await film(t);
	const before = await (await fetch(from.at)).json();
	assert.deepEqual([before.left, before.app, before.projects[0].films], [0, undefined, 0]);
	const write = async (path, size) => {
		await mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true });
		await writeFile(path, "x".repeat(size));
	};
	await write(`${from.root}/${from.id}/exports/Film.mp4`, 3000);
	await write(`${from.root}/${from.id}/versions/v9000.json`, 500);
	const gone = `${from.root}/.deleted-00000000-0000-4000-8000-000000000001`;
	const [halfway, fresh] = [2, 3].map((n) => `${from.root}/.opened-00000000-0000-4000-8000-00000000000${n}`);
	await write(`${gone}/media/take.mp4`, 2000);
	await write(`${halfway}/media/take.mp4`, 700);
	await write(`${fresh}/media/take.mp4`, 90);
	const old = new Date(Date.now() - 2 * 86400000);
	await utimes(halfway, old, old);
	const after = await (await fetch(from.at)).json();
	assert.deepEqual([after.left, after.projects[0].films, after.projects[0].versions - before.projects[0].versions], [2700, 3000, 500]);
	assert.equal(after.projects[0].bytes - before.projects[0].bytes, 3500);
	const clear = (headers) => fetch(from.at, { method: "POST", headers, body: '{"left":true}' }).then(async (got) => [got.status, await got.json()]);
	// No agent's call leads here.
	assert.equal((await clear({}))[0], 403);
	assert.ok(existsSync(gone));
	assert.deepEqual(await clear({ origin: new URL(from.at).origin }), [200, { ok: true, bytes: 2700 }]);
	assert.deepEqual([gone, halfway, fresh, `${from.root}/${from.id}/exports/Film.mp4`].map(existsSync), [false, false, true, true]);
	assert.equal((await (await fetch(from.at)).json()).left, 0);
	await rm(fresh, { recursive: true });
});

test("the size of the editor itself leaves the person's data out where that lies in it", async (t) => {
	const app = await tempRoot(t);
	await mkdir(`${app}/data/projects`, { recursive: true });
	await mkdir(`${app}/web`);
	await writeFile(`${app}/web/page.js`, "x".repeat(40));
	await writeFile(`${app}/data/projects/big`, "x".repeat(4000));
	const root = `${app}/data/projects`;
	assert.equal((await space(root, [], new Outside({ root }), { app, data: `${app}/data` })).app, 40);
	assert.equal("app" in (await space(root, [], new Outside({ root }))), false);
});

test("a project is deleted whole or not at all, and who has it open hears of it", TIME, async (t) => {
	const from = await film(t);
	const heard = [];
	const room = await from.rooms.open(from.id);
	const { last, line } = (await room.load()).head;
	room.join({ writer: "tab-1", after: last, line, send: (head) => heard.push(head.e) });
	const { origin } = new URL(from.at);
	const remove = (headers, id = from.id) => fetch(`${from.at}/${id}`, { method: "DELETE", headers }).then(async (got) => [got.status, (await got.json()).kind]);
	assert.deepEqual(await remove({}), [403, "call"]);
	assert.deepEqual(await remove({ origin: "https://elsewhere.test" }), [403, "call"]);
	assert.deepEqual(await remove({ origin }, "no-such"), [404, "gone"]);
	assert.deepEqual(await from.rooms.list(), [from.id]);
	const [one, two] = await Promise.all([remove({ origin }), remove({ origin })]);
	assert.deepEqual([one, two].map(([status]) => status).sort(), [200, 404]);
	assert.ok(heard.includes("again"), heard.join());
	assert.deepEqual((await readdir(from.root)).filter((name) => !name.startsWith(".")), []);
	assert.deepEqual((await readdir(from.root)).filter((name) => name.startsWith(".deleted")), []);
	assert.ok(existsSync(`${from.footage}/take 1.mp4`), "a file in an opened folder is the person's");
	await assert.rejects(from.rooms.open(from.id), (error) => error.kind === "gone");
	assert.match((await from.agents.tool("read", { project: from.id })).why ?? "", /project/);
	// The name is free again.
	assert.match(await from.ask({ do: "new", name: "Größe: 1/2" }), /^1 new: ok/);
	assert.deepEqual(await from.rooms.list(), [from.id]);
	// Another server has it open: nothing happens.
	const other = makeRooms(from.root, { owner: { pid: 1, host: "elsewhere", alive: () => true } });
	t.after(() => other.close());
	await from.rooms.close();
	await other.open(from.id);
	assert.deepEqual(await remove({ origin }), [409, "elsewhere"]);
	assert.deepEqual(await from.rooms.list(), [from.id]);
});
