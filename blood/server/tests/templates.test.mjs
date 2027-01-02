// The files that a person's own templates play (templates.js):
//   CORE_WASM=core.wasm node --test blood/server/tests/templates.test.mjs

import assert from "node:assert/strict";
import { copyFile, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { Outside } from "../outside.js";
import { serve } from "../http.js";
import { renamed } from "../templates.js";
import { templatesHandler } from "../templates-http.js";
import { makeHost, makeRooms, REAL, tempRoot, until } from "./setup.mjs";

const TIME = { timeout: 120000, skip: REAL ? false : "needs the real module: set CORE_WASM" };
const probe = async (path) => (path.endsWith(".png") ? { kind: "image", width: 512, height: 256 } : { kind: "video", duration: 4, width: 640, height: 360, fps: 30, audio: 0 });

test("the files in a template get other names where clips and masks name them, and nowhere else", () => {
	const inside = { name: "logo", clips: [{ id: "logo", mediaId: "logo", params: { content: "logo", "cutout.media": "logo", "cutout.masks": "mask-1 0 4.5;mask-2 4.5 9" } }], fields: [{ clip: "logo", param: "mediaId" }] };
	assert.deepEqual(renamed(inside, (id) => `${id}-2`), {
		name: "logo",
		clips: [{ id: "logo", mediaId: "logo-2", params: { content: "logo", "cutout.media": "logo-2", "cutout.masks": "mask-1-2 0 4.5;mask-2-2 4.5 9" } }],
		fields: [{ clip: "logo", param: "mediaId" }],
	});
});

test("an agent reads an answer whose values have parts", TIME, async (t) => {
	const { run } = await start(t);
	const many = `[${Array.from({ length: 12 }, (_, x) => `[${x}]`).join(",")}] and 2 more`;
	assert.equal(await run("one", { do: "cards.about" }), `1 cards.about: ok words=a,b none= one={"x":1} few=[{"id":"a"}] many=${many}`);
});

/** Two projects, "one" with files and "two" without, and a package that keeps and places templates: it stands in for `text`. */
async function start(t) {
	const [root, footage] = (await Promise.all([tempRoot(t), tempRoot(t)])).map((path) => path.replaceAll("\\", "/"));
	await writeFile(`${footage}/logo.png`, "a picture");
	await writeFile(`${footage}/other.png`, "another picture");
	await copyFile(fileURLToPath(new URL("../../web/fonts/anton-400-latin.woff2", import.meta.url)), `${footage}/anton.woff2`);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const files = new Files({ root, outside, folders: [footage], probe });
	const given = [];
	const withCards = () => {
		const host = makeHost();
		const message = host.message.bind(host);
		host.message = (name, fields, ...rest) => {
			if (name === "cards.save") return { ok: true, seq: null, got: { keep_template: { id: fields.id, file: fields.file ?? null } } };
			if (name === "cards.about") return { ok: true, seq: null, got: { words: ["a", "b"], none: [], one: { x: 1 }, few: [{ id: "a" }], many: Array.from({ length: 14 }, (_, x) => [x]) } };
			if (name !== "cards.place") return message(name, fields, ...rest);
			given.push(fields.template_file);
			if (fields.refuse || !fields.template_file) return { ok: false, kind: "call", why: "No such place." };
			return message("agent.place", { now: fields.now, media: fields.template_file.clips[0].mediaId, kind: "image", length: 1, start: fields.start ?? 0, duration: 2 }, ...rest);
		};
		return host;
	};
	const agents = new Agents({ rooms, makeHost: withCards, idleAfter: 0, outside, files });
	agents.wants.add("cards", "*: now\nsave, place: templates\nplace: template_files", "a check");
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const run = async (project, ops, more) => {
		const got = await agents.tool("do", { project, ops: [ops].flat(), ...more });
		return got.text ?? got.why;
	};
	for (const name of ["One", "Two"]) await agents.tool("do", { ops: [{ do: "new", name }] });
	await run("one", ["logo.png", "anton.woff2"].map((path) => ({ do: "media.add", path })));
	const bin = (project) => (outside.kept(project, "media")?.files ?? []).map(({ id, name, kind }) => [id, name, kind]);
	// Without a template there is no such folder yet.
	const library = async () => (await readdir(`${root}/.library/templates/files`).catch(() => [])).sort();
	return { root, footage, agents, outside, run, bin, given, library };
}

const card = (media, more = {}) => ({ about: { name: "price card" }, clips: [{ id: "a", mediaId: media }], ...more });

test("a template takes the files its clips play along, and brings them into another project once", TIME, async (t) => {
	const { root, agents, outside, run, bin, given, library } = await start(t);
	const file = card("logo", { words: [{ fontFamily: "anton" }] });
	assert.match(await run("one", { do: "cards.save", id: "price", file }), /^1 cards\.save: ok$/);
	const { files } = outside.template("price");
	assert.deepEqual(Object.values(files).map(({ name, kind, family }) => [name, kind, family]), [["logo.png", "image", undefined], ["anton.woff2", "font", "Anton"]]);
	assert.equal((await library()).length, 2);
	assert.equal(await readFile(`${root}/.library/templates/files/${files.logo.sha}.png`, "utf8"), "a picture");

	// The package gets the template without where its files are kept.
	assert.match(await run("two", { do: "cards.place", template: "own:price" }), /^1 cards\.place: ok/);
	assert.deepEqual(given.at(-1), file);
	// This stand-in writes nothing with the font, and what no clip uses does not stay.
	assert.deepEqual(bin("two"), [["logo", "logo.png", "image"]]);
	const copies = async () => (await readdir(`${root}/two/media`)).sort();
	await until(async () => (await copies()).length === 1, "the font to go");
	// A page is given the files before it sends the message.
	await agents.givenTo("two", "cards.place", { template: "own:price" });
	assert.deepEqual(bin("two"), [["logo", "logo.png", "image"], ["anton", "anton.woff2", "font"]]);
	assert.deepEqual(await copies(), ["anton.woff2", "logo.png"]);
	// Again, and in the project it is from: the files are there.
	assert.match(await run("two", { do: "cards.place", template: "own:price", start: 3 }), /ok/);
	assert.match(await run("one", { do: "cards.place", template: "own:price" }), /ok/);
	assert.deepEqual([bin("two").length, bin("one").length], [2, 2]);
});

test("a file of the same name that is another one keeps its place: the template's gets a name of its own", TIME, async (t) => {
	const { footage, run, bin, given, agents } = await start(t);
	await run("one", { do: "cards.save", id: "price", file: card("logo") });
	await writeFile(`${footage}/logo.png`, "not the picture it was");
	await run("two", { do: "media.add", path: "logo.png" });
	// A page gets it as an agent does, by the key of its panel too.
	const { fields } = await agents.givenTo("two", "cards.place", { key: "template:own:price" });
	const [, [id]] = bin("two");
	assert.notEqual(id, "logo");
	assert.equal(fields.template_file.clips[0].mediaId, id);
	// Another key that names it brings nothing.
	await run("one", { do: "cards.save", id: "second", file: card("logo") });
	await agents.givenTo("two", "cards.place", { key: "forget:own:second" });
	assert.equal(bin("two").length, 2);
	assert.equal(given.length, 0);
});

test("what came with a template that was refused goes again, and saving and placing go in one call", TIME, async (t) => {
	const { root, run, bin } = await start(t);
	const save = { do: "cards.save", id: "price", file: card("logo") };
	await run("one", save);
	assert.match(await run("two", { do: "cards.place", template: "own:price", refuse: true }), /No such place/);
	assert.deepEqual(bin("two"), []);
	await until(async () => !(await readdir(`${root}/two/media`)).length, "the copy to go");
	assert.match(await run("one", [{ ...save, id: "fresh" }, { do: "cards.place", template: "own:fresh" }]), /^1 cards\.save: ok\n2 cards\.place: ok/);
	// All of a list as one step.
	assert.match(await run("two", [{ do: "cards.place", template: "own:price" }, { do: "cards.place", template: "own:price", start: 4 }], { one: true }), /2 cards\.place: ok/);
	assert.equal(bin("two").length, 1);
});

test("a template is only kept with all of its files, and what no template needs goes", TIME, async (t) => {
	const { root, footage, outside, run, library, agents } = await start(t);
	assert.match(await run("one", { do: "cards.save", id: "price", file: card("nobody") }), /plays "nobody", which is not among the files of the project/);
	await run("one", { do: "media.add", path: "other.png" });
	await rm(`${footage}/other.png`);
	assert.match(await run("one", { do: "cards.save", id: "price", file: card("other") }), /"other" of this template is not where it was/);
	assert.equal(outside.template("price"), null);
	// Two templates with the same picture hold it once, until the last of them is gone.
	for (const id of ["price", "sale"]) await run("one", { do: "cards.save", id, file: card("logo") });
	assert.equal((await library()).length, 1);
	await run("one", { do: "cards.save", id: "price" });
	assert.equal((await library()).length, 1);
	// A page's answer waits for the files as an agent's does.
	await agents.keepGiven("one", "cards.save", { keep_template: { id: "sale", file: { about: { name: "no picture" }, clips: [] } } });
	assert.equal((await library()).length, 1, "what was thrown away can come back");
	await agents.removed.end(() => true);
	assert.deepEqual(await library(), []);
	// A file that is gone from the library is told, and a template from elsewhere names no other place.
	await run("one", { do: "cards.save", id: "price", file: card("logo") });
	for (const name of await library()) await rm(`${root}/.library/templates/files/${name}`);
	assert.match(await run("two", { do: "cards.place", template: "own:price" }), /"logo\.png", which this template plays, is gone from the person's library/);
	outside.setTemplate("odd", { ...card("logo"), files: { logo: { sha: "../../../secret", ending: "", name: "x", kind: "image" } } });
	assert.doesNotMatch(await run("two", { do: "cards.place", template: "own:odd" }), /secret/);
	assert.deepEqual(await readdir(join(root, "two", "media")).catch(() => []), []);
});

/** The server of a person's templates: `file(id)` downloads one, `add(file, as)` brings one in. */
async function overHttp(t) {
	const { agents, run, bin, outside, library } = await start(t);
	const web = await serve(agents.rooms, { also: [templatesHandler(agents)] });
	t.after(() => web.close());
	const address = `${web.at}/templates`;
	const post = async (at, body, headers = { origin: web.at }) => {
		const got = await fetch(at, { method: "POST", body, headers });
		return [got.status, await got.json()];
	};
	return {
		agents,
		run,
		bin,
		outside,
		library,
		post,
		address,
		file: async (id) => (await fetch(`${address}/${id}`)).text(),
		add: async (file, as) => (await post(`${address}${as ? `?as=${as}` : ""}`, typeof file === "string" ? file : JSON.stringify(file))).at(1),
		names: () => outside.templates().map(({ id, name }) => [id, name]),
	};
}

test("a template is given as one file and taken in again, here or where another one has its name", TIME, async (t) => {
	const { agents, run, outside, library, file, add, names, address, post } = await overHttp(t);
	assert.match(await run("one", [{ do: "text.add", text: "Fresh bread", id: "hi", start: 0, duration: 2 }, { do: "place", media: "logo", duration: 2, id: "pic" }]), /2 place: ok/);
	assert.match(await run("one", { do: "text.save_template", clips: ["hi", "pic"], name: "Our sign" }), /text\.save_template: ok/);
	assert.deepEqual(names(), [["our-sign", "Our sign"]]);
	const text = await file("our-sign");
	const got = JSON.parse(text);
	assert.deepEqual([got.format, got.v, Object.keys(got.files), Buffer.from(got.files.logo.data, "base64").toString()], ["bopcut-template", 2, ["logo"], "a picture"]);
	assert.match((await fetch(`${address}/our-sign`)).headers.get("content-disposition"), /Our%20sign\.bopcut-template\.json$/);

	assert.deepEqual(await add(text), { ok: true, id: "our-sign", name: "Our sign", known: true });
	// Gone here, as on another computer.
	await run("one", { do: "text.forget_template", template: "own:our-sign" });
	await agents.removed.end(() => true);
	assert.deepEqual([names(), await library()], [[], []]);
	assert.deepEqual(await add(text), { ok: true, id: "our-sign", name: "Our sign" });
	assert.equal((await library()).length, 1);
	assert.match(await run("two", { do: "text.template", template: "own:our-sign", start: 0 }), /ok/);

	// Another one of that name: the person decides.
	const other = JSON.parse(text);
	other.project.scenes[0].tracks.overlay.forEach((track) => track.elements.forEach((clip) => clip.params.content && (clip.params.content = "Good bye")));
	assert.deepEqual(await add(other), { ok: true, taken: "Our sign" });
	assert.equal(names().length, 1);
	assert.deepEqual(await add(other, "new"), { ok: true, id: "our-sign-2", name: "Our sign 2" });
	assert.deepEqual((await post(`${address}/our-sign-2`, '{"name":"Our sign"}'))[1].why, 'There is a template "Our sign" already.');
	assert.deepEqual((await post(`${address}/our-sign-2`, '{"name":"Bye"}'))[1], { ok: true, id: "our-sign-2", name: "Bye" });
	assert.deepEqual(names(), [["our-sign-2", "Bye"], ["our-sign", "Our sign"]]);
	const third = JSON.parse(text);
	third.project.scenes[0].tracks.overlay.forEach((track) => track.elements.forEach((clip) => clip.params.content && (clip.params.content = "Third")));
	assert.deepEqual(await add(third, "replace"), { ok: true, id: "our-sign", name: "Our sign" });
	assert.match(JSON.stringify(outside.template("our-sign").project), /Third/);
	await agents.templates.idle();
});

test("a template of the editor before this one comes in with its pictures", TIME, async (t) => {
	const { add, outside, run } = await overHttp(t);
	const clip = (id, more) => ({ id, name: id, startTime: 0, duration: 240000, trimStart: 0, trimEnd: 0, params: {}, ...more });
	const row = (id, type, elements) => ({ id, name: id, type, elements, hidden: false });
	const old = {
		format: "bopcut-template", v: 1, project: 31, id: "opener", name: "Opener", group: "titles", frame: { width: 1920, height: 1080 }, duration: 2, in: 0.5, out: 0.25,
		fields: [{ id: "title", name: "Title", set: [{ element: "words", param: "content" }] }], fonts: [],
		tracks: { overlay: [row("a", "text", [clip("words", { type: "text", params: { content: "Fresh bread", fontSize: 9, color: "#ffffff" } })]), row("b", "video", [clip("sun", { type: "image", mediaId: "sun" })])], main: { ...row("main", "video", []), muted: false }, audio: [] },
		pictures: { sun: { type: "image/png", data: Buffer.from("a sun").toString("base64"), name: "sun.png" } },
	};
	assert.deepEqual(await add(old), { ok: true, id: "opener", name: "Opener" });
	const kept = outside.template("opener");
	assert.deepEqual([kept.about.fields, kept.project.scenes[0].template.in, kept.files.sun.name, kept.files.sun.kind], [[{ id: "title", name: "Title" }], 60000, "sun.png", "image"]);
	assert.match(await run("two", { do: "text.template", template: "own:opener", start: 0, fields: { title: "Hi" } }), /ok/);
	assert.match((await add({ ...old, pictures: {} })).why, /A picture of this template is missing/);
});

test("what is no template is refused, and nobody but the person brings one", TIME, async (t) => {
	const { add, post, address, names, library } = await overHttp(t);
	assert.equal((await add("hello")).why, "This file is no template of this editor.");
	assert.equal((await add({ format: "bopcut-template", v: 9 })).why, "This template is from a newer version of the editor.");
	assert.match((await add({ format: "bopcut-template", v: 2, about: { name: "x" }, project: { version: 31 } })).why, /can't be read/);
	assert.equal((await post(address, "{}", {}))[0], 403);
	assert.equal((await fetch(`${address}/..%2F..%2Fsecret`)).status, 404);
	assert.equal((await post(`${address}/gone`, '{"name":"x"}'))[0], 404);
	assert.deepEqual([names(), await library()], [[], []]);
});
