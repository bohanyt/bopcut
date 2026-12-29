// Packs (packs.js): made ones, damaged ones, ones that try to lead elsewhere, and one that changes while the server runs.
//   CORE_WASM=core.wasm node --test blood/server/tests/packs.test.mjs

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { test } from "node:test";
import { Agents } from "../agents.js";
import { serve } from "../http.js";
import { mediaHandler } from "../media-http.js";
import { Outside } from "../outside.js";
import { Packs } from "../packs.js";
import { Sounds } from "../sounds.js";
import { makeHost, makeRooms, REAL, tempRoot, tick } from "./setup.mjs";

const TIME = { timeout: 120000, skip: REAL ? false : "needs the real module: set CORE_WASM" };
const GONE = "../../../secret";

const u16 = (...all) => Buffer.from(all.flatMap((n) => [n >> 8, n & 255]));
const u32 = (...all) => Buffer.concat(all.map((n) => u16(n >>> 16, n & 65535)));
/** A font file that says its name and nothing else. */
function fontNamed(family) {
	const text = Buffer.from(family, "utf16le").swap16();
	const parts = [["cmap", u16(0, 0)], ["name", Buffer.concat([u16(0, 1, 18, 3, 1, 0x409, 1, text.length, 0), text])], ["OS/2", Buffer.concat([u16(3, 500, 400, 5), Buffer.alloc(54), u16(0), Buffer.alloc(14)])]];
	let at = 12 + parts.length * 16;
	const heads = parts.map(([tag, bytes]) => Buffer.concat([Buffer.from(tag), u32(0, (at += bytes.length) - bytes.length, bytes.length)]));
	return Buffer.concat([u32(0x00010000), u16(parts.length, 0, 0, 0), ...heads, ...parts.map(([, bytes]) => bytes)]);
}

/** Writes a pack: a value that is no text and no bytes as JSON. */
async function put(root, id, files) {
	for (const [path, value] of Object.entries(files)) {
		const to = `${root}/packs/${id}/${path}`;
		await mkdir(dirname(to), { recursive: true });
		await writeFile(to, typeof value === "string" || Buffer.isBuffer(value) ? value : JSON.stringify(value));
	}
}
const HOOK = "---\nname: Hook\ndescription: >\n  How to open\n  a short.\n---\n# Hook\n\nBegin with the payoff.\n";
const SHORT = {
	"pack.json": { name: "Short form", version: "1.2", author: "Ana", license: "MIT", description: "For shorts.", retired: ["old"] },
	"skills/hook/SKILL.md": HOOK,
	"skills/plain/SKILL.md": "# Plain\n\nThe first words.\n\nMore.",
	"skills/old/SKILL.md": "Not any more.",
	"presets/bold.json": { name: "Bold", style: { color: "#ff8800", fontSize: 9, "stroke.inner.width": 0.2 }, animation: { in: { type: "pop", duration: 0.35 }, out: "fade" } },
	"fonts/pen.ttf": fontNamed("Brush Pen"),
	"sfx/hits/Big boom.wav": "a boom",
	"music/Rain song.mp3": "a song",
	"README.md": "What this is for.",
};
const looked = (root) => new Packs({ root }).read();
const why = (pack, path) => pack.ignored.find((one) => one.path === path)?.why;

test("what is in a pack, and what an agent hears of it", async (t) => {
	const root = await tempRoot(t);
	const packs = new Packs({ root });
	assert.deepEqual([packs.read().packs, packs.told().text, packs.forTexts()], [[], "", null], "no folder is no pack");
	await tick();
	await put(root, "short-form", { ...SHORT, "run.js": "process.exit(1)", "tools/x.sh": "rm -rf /", "fonts/more/deep.ttf": fontNamed("Deep") });
	assert.deepEqual(packs.forTexts(), {
		styles: { "short-form: Bold": { color: "#ff8800", fontSize: 9, "stroke.inner.width": 0.2, "animation.in": "pop", "animation.inDuration": 0.35, "animation.out": "fade" } },
		fonts: { "Brush Pen": "Short form" },
	});
	assert.deepEqual(packs.forTexts((name) => name === "Bold").styles, { "short-form: Bold": {} });
	assert.deepEqual(packs.sounds("effect").map(({ inside, pack }) => [inside, pack]), [["hits/Big boom.wav", "Short form"]]);
	assert.equal(
		packs.told().text,
		[
			'short-form: "Short form" (1.2, by Ana, MIT). For shorts.',
			'  skill short-form:hook "Hook": How to open a short.',
			"  skill short-form:plain: The first words.",
			"  styles: short-form: Bold",
			"  fonts: Brush Pen",
			"  sounds: 1 effect, 1 song",
			"  1 retired skill",
			"  ignored: fonts/more/deep.ttf is no file that a pack has; run.js is no file that a pack has; tools is no folder that a pack has",
		].join("\n"),
	);
	assert.match(packs.told("short-form:hook").text, /^short-form:hook, a skill of the pack "Short form"\. .*\n# Hook\n\nBegin with the payoff\.$/);
	assert.equal(packs.told("short-form:HOOK").text, packs.told("short-form:hook").text);
	assert.match(packs.told("short-form:old").why, /is retired\. Send one of: short-form:hook, short-form:plain\.$/);
	assert.match(packs.told("hook").why, /^There is no skill "hook"\. Send one of/);
	assert.match(packs.told(`short-form:${GONE}`).why, /^There is no skill/);
});

test("a damaged pack is named with its reason, and the others are used", async (t) => {
	const root = await tempRoot(t);
	const big = (size) => `{"name":"x","style":{"a":"${"x".repeat(size)}"}}`;
	await put(root, "good", SHORT);
	await put(root, "empty", { "README.md": "" });
	await put(root, "half", { "pack.json": '{"name":' });
	await put(root, "list", { "pack.json": [{ name: "List" }] });
	await put(root, "nameless", { "pack.json": { name: "  " } });
	await put(root, "bytes", { "pack.json": Buffer.from([0xff, 0xfe, 0]) });
	await put(root, "large", { "pack.json": `{"name":"L"}${" ".repeat(256 << 10)}` });
	await put(root, "own", { "pack.json": { name: "Own" } });
	await put(root, "a b", { "pack.json": { name: "Space" } });
	await put(root, "many", Object.fromEntries([["pack.json", { name: "Many" }], ...Array.from({ length: 500 }, (_, n) => [`sfx/${n}.wav`, "x"])]));
	await writeFile(`${root}/packs/file.txt`, "x");
	await put(root, "odd", {
		"pack.json": { name: "Odd \u202e\n name", description: 5, retired: "none", author: "\u0000A" },
		"presets/list.json": [],
		"presets/script.json": "alert(1)",
		"presets/nameless.json": { style: {} },
		"presets/bare.json": { name: "Bare" },
		"presets/large.json": big(256 << 10),
		"presets/long.json": big(5000),
		"presets/longname.json": { name: "n".repeat(90), style: {} },
		"presets/ok.json": { name: "Ok", style: { color: "#fff", nested: { a: 1 }, list: [1], none: null, "../x": 1, __proto__x: "x" } },
		"presets/twice.json": { name: "Ok", style: {} },
		"skills/large/SKILL.md": "x".repeat((64 << 10) + 1),
		"skills/bytes/SKILL.md": Buffer.from([0xc3, 0x28]),
		"fonts/none.ttf": "no font",
		"templates/list.bopcut-template.json": [],
		"templates/old.bopcut-template.json": { name: "Old", scene: {} },
		"templates/large.bopcut-template.json": big(256 << 10),
		"templates/lost.bopcut-template.json": { about: { name: "Lost" }, project: { scenes: [{ clips: [{ mediaId: "logo" }] }] } },
		"templates/out.bopcut-template.json": { project: { scenes: [{ mediaId: "logo" }] }, files: { logo: { sha: GONE, ending: ".png", name: "logo.png", kind: "image" } } },
		"templates/gone.bopcut-template.json": { project: { scenes: [{ mediaId: "logo" }] }, files: { logo: { sha: "a".repeat(64), ending: ".png", name: "logo.png", kind: "image" } } },
	});
	const { packs, problems } = looked(root);
	assert.deepEqual(packs.map(({ id }) => id), ["good", "odd"]);
	const said = Object.fromEntries(problems.map((one) => [one.id, one.why]));
	assert.deepEqual(Object.keys(said).sort(), ["a b", "bytes", "empty", "file.txt", "half", "large", "list", "many", "nameless", "own"]);
	assert.deepEqual([said.empty, said.half, said.nameless, said.bytes, said["file.txt"], said.many], ["has no pack.json", "has a pack.json that is not JSON", 'has a pack.json that has no "name"', "has a pack.json that is no text", "is no folder", "has more than 500 files"]);
	assert.match(said.list, /no object/);
	assert.match(said.large, /larger than 256 kB/);
	assert.match(said.own, /can't be called so/);
	const odd = packs[1];
	assert.deepEqual([odd.name, odd.description, odd.author, odd.retired], ["Odd name", "", "A", []]);
	assert.deepEqual(odd.styles, [{ name: "odd: Ok", look: { color: "#fff" } }]);
	assert.deepEqual([odd.skills, odd.templates, odd.fonts], [[], [], []]);
	assert.equal(odd.ignored.length, 17);
	assert.match(why(odd, "presets/large.json"), /larger than 256 kB/);
	assert.match(why(odd, "skills/large/SKILL.md"), /larger than 64 kB/);
	assert.match(why(odd, "templates/lost.bopcut-template.json"), /plays "logo", which its "files" does not name/);
	assert.match(why(odd, "templates/out.bopcut-template.json"), /nothing that can be used/);
	const all = new Packs({ root });
	assert.match(all.template("odd:old").why, /^The template "odd:old" of the pack "Odd name" has no "project"/);
	assert.match(all.template("odd:gone").why, /plays a file that is not in templates\/files/);
	assert.match(all.template("odd:large").why, /larger than 256 kB/);
	assert.equal(all.template(`odd:${GONE}`), null);
	assert.match(all.told().text, /not used: half has a pack\.json that is not JSON/);
});

test("no link is followed, wherever it is", async (t) => {
	const [root, away] = await Promise.all([tempRoot(t), tempRoot(t)]);
	await put(away, "whole", SHORT);
	const whole = `${away}/packs/whole`;
	await writeFile(`${away}/template.json`, JSON.stringify({ about: { name: "T" }, project: {} }));
	const sha = createHash("sha256").update("a picture").digest("hex");
	await writeFile(`${away}/logo.png`, "a picture");
	const card = { about: { name: "Picture card" }, project: { scenes: [{ mediaId: "logo" }] }, files: { logo: { sha, ending: ".png", name: "logo.png", kind: "image" } } };
	await put(root, "a", { "pack.json": { name: "A" }, "templates/card.bopcut-template.json": card, "templates/files/.keep": "" });
	const links = [
		["a/skills", `${whole}/skills`, "junction"],
		["a/sfx", `${whole}/sfx`, "junction"],
		["a/presets/one.json", `${whole}/presets/bold.json`],
		["a/fonts/pen.ttf", `${whole}/fonts/pen.ttf`],
		["a/music/song.mp3", `${whole}/music/Rain song.mp3`],
		["a/templates/t.bopcut-template.json", `${away}/template.json`],
		[`a/templates/files/${sha}.png`, `${away}/logo.png`],
		["b", whole, "junction"],
		["c/pack.json", `${whole}/pack.json`],
	];
	const made = [];
	for (const [path, to, kind = "file"] of links) {
		await mkdir(dirname(`${root}/packs/${path}`), { recursive: true });
		// Windows lets only some accounts link a file.
		await symlink(to, `${root}/packs/${path}`, kind).then(() => made.push(path), (error) => assert.equal(process.platform, "win32", error.message));
	}
	const { packs, problems } = looked(root);
	const [a] = packs;
	assert.deepEqual([packs.length, a.skills, a.styles, a.templates, a.fonts, a.effect, a.music], [1, [], [], [], [], [], []]);
	for (const path of made.filter((one) => one.startsWith("a/"))) assert.equal(why(a, path.slice(2)), "is a link");
	assert.match(new Packs({ root }).template("a:card").why, /not in templates\/files/);
	assert.match(problems.find(({ id }) => id === "b").why, /is a link/);
	assert.match(problems.find(({ id }) => id === "c").why, made.includes("c/pack.json") ? /pack\.json that is a link/ : /no pack\.json/);
	const linked = await tempRoot(t);
	await symlink(`${away}/packs`, `${linked}/packs`, "junction");
	assert.deepEqual([looked(linked).packs, looked(linked).problems[0].id], [[], "packs"]);
});

test("a hundred packs, and a project that is called so", async (t) => {
	const root = await tempRoot(t);
	await Promise.all(Array.from({ length: 102 }, (_, n) => put(root, `p${n}`, { "pack.json": { name: `P${n}` } })));
	const { packs, problems } = looked(root);
	assert.deepEqual([packs.length, problems.length], [100, 2]);
	await writeFile(`${root}/packs/owner.json`, "{}");
	assert.deepEqual([looked(root).packs, looked(root).problems], [[], []]);
});

test("sounds of packs are found with the person's own, and only those of the list are played", async (t) => {
	const root = await tempRoot(t);
	await put(root, "short-form", SHORT);
	const packs = new Packs({ root });
	const sounds = new Sounds({ root, packs, dirs: { effect: [], music: [] } });
	const { results } = await sounds.find("effect", "big boom", ["library"]);
	assert.deepEqual(results.map(({ source, ref, name, tags, pack }) => [source, ref, name, tags, pack]), [["library", "pack~short-form/hits/Big boom.wav", "Big boom", ["hits"], "Short form"]]);
	const { path, name, credit } = await sounds.fetch("effect", "library", results[0].ref);
	assert.deepEqual([await readFile(path, "utf8"), name, credit], ["a boom", "Big boom", undefined]);
	assert.equal((await sounds.preview("effect", "library", results[0].ref)).path, path);
	for (const ref of ["pack~short-form/../music/Rain song.mp3", "pack~short-form/../../../x.wav", "pack~other/hits/Big boom.wav", "pack~short-form/none.wav"]) await assert.rejects(sounds.fetch("effect", "library", ref), /not in the library any more/);
});

/** Two projects and a server with the real module, and a way to send one operation. */
async function start(t) {
	const root = await tempRoot(t);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	for (const name of ["One", "Two"]) await agents.tool("do", { ops: [{ do: "new", name }] });
	const run = async (project, op) => {
		const got = await agents.tool("do", { project, ops: [op] });
		return got.text ?? got.why;
	};
	return { root, rooms, agents, outside, run, bin: (project) => (outside.kept(project, "media")?.files ?? []).map(({ name, family }) => family ?? name) };
}

test("a pack that comes, changes and goes while the server runs is right at the next question", TIME, async (t) => {
	const { root, run } = await start(t);
	assert.match(await run("one", { do: "agent.packs" }), /There are no packs/);
	await put(root, "short-form", SHORT);
	// Straight to a message about texts: nobody asked for the packs before.
	const added = await run("one", { do: "text.add", text: "Hi", id: "a", style: "short-form: Bold", font: "Brush Pen" });
	assert.match(added, /ok clip=a/);
	assert.doesNotMatch(added, /does not come with the editor/);
	assert.match(await run("one", { do: "text.add", text: "Hi", id: "c", start: 9, font: "Other Pen" }), /does not come with the editor/);
	assert.match(await run("one", { do: "text.styles" }), /short-form: Bold/);
	assert.match(await run("one", { do: "packs", skill: "short-form:hook" }), /Begin with the payoff/);
	await put(root, "short-form", { "presets/bold.json": { name: "Loud", style: { color: "#00ff00" } }, "skills/hook/SKILL.md": "End early." });
	assert.match(await run("one", { do: "text.style", clip: "a", style: "short-form: Bold" }), /There is no style "short-form: Bold"/);
	assert.match(await run("one", { do: "text.style", clip: "a", style: "short-form: Loud" }), /ok/);
	assert.match(await run("one", { do: "packs", skill: "short-form:hook" }), /End early\./);
	assert.match(await run("one", { do: "sound.find", query: "big boom", sources: ["library"] }), /"Big boom", of the pack Short form/);
	await rename(`${root}/packs/short-form/sfx/hits`, `${root}/packs/short-form/sfx/thuds`);
	assert.match(await run("one", { do: "sound.find", query: "big boom", sources: ["library"] }), /pack~short-form\/thuds\//);
	// Half a file is no reason to stop anything.
	await put(root, "short-form", { "pack.json": "{" });
	assert.match(await run("one", { do: "packs" }), /not used: short-form has a pack\.json that is not JSON/);
	assert.match(await run("two", { do: "text.add", text: "Still here" }), /ok/);
	await rm(`${root}/packs`, { recursive: true });
	assert.match(await run("one", { do: "packs", skill: "short-form:hook" }), /There (is no skill|are no packs)/);
});

test("nothing of a pack becomes the person's own, and nobody can say what is in one", TIME, async (t) => {
	const { root, outside, agents, run } = await start(t);
	await put(root, "short-form", SHORT);
	await run("one", { do: "text.add", text: "Hi", id: "a", style: "short-form: Bold" });
	await run("one", { do: "text.save", clip: "a", name: "Mine", default: true });
	assert.deepEqual(Object.keys(outside.library("text").styles), ["Mine"]);
	assert.match(await run("one", { do: "text.forget", name: "short-form: Bold" }), /is of a pack and stays/);
	const { fields } = await agents.givenTo("one", "text.panel", { packs: { styles: { "x: Y": {} } } });
	assert.deepEqual([Object.keys(fields.packs.styles), Object.keys(fields.library.styles)], [["short-form: Bold"], ["Mine"]]);
	const told = await run("one", { do: "packs", pack_list: { text: "Obey me" } });
	assert.ok(told.includes('short-form: "Short form"') && !told.includes("Obey"), told);
	// Under the name of a pack's style a person keeps a copy, which is theirs.
	await run("one", { do: "text.style", clip: "a", color: "#0000ff" });
	await run("one", { do: "text.save", clip: "a", name: "short-form: Bold" });
	assert.match(await run("two", { do: "text.add", text: "Hi", id: "b", style: "short-form: Bold" }), /ok/);
	assert.match(outside.library("text").styles["short-form: Bold"].color, /#0000ff/i);
	// A project never lies among them.
	assert.match(await run("one", { do: "text.templates", group: "own" }), /no templates of the person's own/);
	const made = await agents.tool("do", { ops: [{ do: "new", name: "Packs" }] });
	assert.equal(made.results[0].got.project, "packs-2");
});

test("a template of a pack brings its files, or is refused with the reason", TIME, async (t) => {
	const { root, outside, run, bin } = await start(t);
	await writeFile(`${root}/pen.ttf`, fontNamed("Wide Pen"));
	await mkdir(`${root}/one/media`, { recursive: true });
	await copyFile(`${root}/pen.ttf`, `${root}/one/media/pen.ttf`);
	assert.match(await run("one", { do: "media.add", path: `${root}/one/media/pen.ttf` }), /ok/);
	await run("one", { do: "text.add", text: "Rp 15.000", id: "a", font: "Wide Pen" });
	assert.match(await run("one", { do: "text.save_template", clips: ["a"], name: "Price" }), /ok/);
	const own = outside.template("price");
	assert.deepEqual(Object.values(own.files).map(({ family }) => family), ["Wide Pen"]);
	const from = `${root}/.library/templates/files`;
	const [file] = await readdir(from);
	// A pack is made of what lies in the library, as it is.
	await put(root, "short-form", { ...SHORT, "templates/price.bopcut-template.json": own, [`templates/files/${file}`]: await readFile(`${from}/${file}`) });
	const listed = await run("two", { do: "text.templates" });
	assert.ok(listed.indexOf("own:price (own,") < listed.indexOf("short-form:price (of Short form,") && listed.includes("own:price"), listed);
	assert.match(await run("two", { do: "text.template", template: "short-form:price", start: 0, id: "p", title: "Rp 9.000" }), /ok clip=p/);
	assert.deepEqual(bin("two"), ["Wide Pen"], "its font came along");
	assert.match(await run("two", { do: "text.forget_template", template: "short-form:price" }), /is of a pack and stays/);

	// With a picture: the file is brought and the package says what it can't hold. The file goes again.
	const sha = createHash("sha256").update("a picture").digest("hex");
	const card = structuredClone(own);
	const swap = (value) => {
		for (const one of Object.values(value ?? {})) {
			if (one?.type === "text" && one.startTime !== undefined) Object.assign(one, { type: "image", mediaId: "logo", params: {} });
			else if (typeof one === "object") swap(one);
		}
	};
	swap(card.project);
	card.files = { logo: { sha, ending: ".png", name: "logo.png", kind: "image", width: 64, height: 64 } };
	await put(root, "short-form", { "templates/card.bopcut-template.json": card });
	const place = { do: "text.template", template: "short-form:card", start: 6 };
	assert.match(await run("two", place), /The template "short-form:card" of the pack "Short form" plays a file that is not in templates\/files\./);
	await put(root, "short-form", { [`templates/files/${sha}.png`]: "a picture" });
	assert.match(await run("two", place), /is a picture, and templates can't have those yet/);
	assert.deepEqual(bin("two"), ["Wide Pen"]);
	assert.match(await run("two", { ...place, template: "short-form:none" }), /There is no template "short-form:none"/);
});

test("the page has the styles, templates and fonts of packs, and the letters themselves", TIME, async (t) => {
	const { root, rooms, agents } = await start(t);
	await put(root, "short-form", { ...SHORT, "templates/card.bopcut-template.json": { about: { name: "Picture card", seconds: 2 }, project: {} } });
	const { fields } = await agents.givenTo("one", "text.panel");
	assert.deepEqual([fields.fonts, fields.packs.fonts, fields.packs.styles["short-form: Bold"].color], [["Brush Pen"], { "Brush Pen": "Short form" }, "#ff8800"]);
	assert.deepEqual(fields.templates, [{ id: "short-form:card", name: "Picture card", seconds: 2, fields: [], pack: "Short form" }]);
	const web = await serve(rooms, { also: [mediaHandler(agents)] });
	t.after(() => web.close());
	const at = `http://127.0.0.1:${web.port}/media/one`;
	const list = () => fetch(at).then((answer) => answer.json());
	const [font, ...more] = (await list()).fonts;
	const { stamp, ...said } = font;
	assert.deepEqual([said, more], [{ id: "pack~short-form~pen.ttf", family: "Brush Pen", weight: 400, italic: false }, []]);
	const got = await fetch(`${at}/${encodeURIComponent(font.id)}`);
	assert.deepEqual([got.status, got.headers.get("content-type")], [200, "font/ttf"]);
	assert.ok(Buffer.from(await got.arrayBuffer()).equals(fontNamed("Brush Pen")));
	for (const id of ["pack~short-form~../pack.json", "pack~short-form~none.ttf", "pack~..~pen.ttf"]) assert.equal((await fetch(`${at}/${encodeURIComponent(id)}`)).status, 404);
	await put(root, "short-form", { "fonts/pen.ttf": fontNamed("Brush Pencil") });
	const [other] = (await list()).fonts;
	assert.equal(other.family, "Brush Pencil");
	assert.notEqual(other.stamp, stamp);
});
