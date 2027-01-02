// The files of a project: what a package wants with a call (wants.js), what is kept outside the
// project's text (outside.js), the opened folders and a file's facts (files.js), and the bin as an
// agent reaches it (the package `media`):
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/media.test.mjs
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Agents, emptyProject } from "../agents.js";
import { clear, duplicate } from "../bundle.js";
import { factsOf, Files } from "../files.js";
import { serve } from "../http.js";
import { mediaHandler } from "../media-http.js";
import { Outside } from "../outside.js";
import { tone, wav } from "../../check/lib/sounds.mjs";
import { givenHandler } from "../given-http.js";
import { loadWants, Wants, wantsOf } from "../wants.js";
import { fileText, glb, makeHost, makeRooms, makeSeat, newProject, REAL, sleep, soon, tempRoot, until } from "./setup.mjs";

const TIME = { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" };

/** What stands in for ffprobe: it goes by the name of the file. */
async function probe(path) {
	if (path.endsWith(".mp4")) return { kind: "video", duration: path.includes("short") ? 12.5 : 62.5, width: 1920, height: 1080, fps: 30, audio: 2 };
	if (path.endsWith(".png")) return { kind: "image", width: 512, height: 512 };
	if (path.endsWith(".txt")) return { kind: null };
	return null;
}

/** Folders of files: `footage` and `more` are opened, `closed` is not. */
async function folders(t) {
	const base = (await realpath(await mkdtemp(join(tmpdir(), "files-")))).replaceAll("\\", "/");
	t.after(() => rm(base, { recursive: true, force: true }));
	const made = {};
	for (const name of ["footage", "more", "closed"]) {
		made[name] = `${base}/${name}`;
		await mkdir(made[name]);
	}
	await writeFile(`${made.footage}/take 1.mp4`, "first");
	await writeFile(`${made.footage}/logo.png`, "picture");
	await writeFile(`${made.footage}/voice.wav`, "sound");
	await writeFile(`${made.footage}/notes.txt`, "words");
	await writeFile(`${made.more}/take 1.mp4`, "second, another file");
	await writeFile(`${made.closed}/take 9.mp4`, "not for anybody");
	return made;
}

async function start(t) {
	const root = await tempRoot(t);
	const at = await folders(t);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const still = async (path, second, to) => writeFile(to, `${path.split("/").at(-1)} ${second}`).then(() => true);
	const files = new Files({ root, outside, folders: [at.footage, at.more], probe, still });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	return { root, at, rooms, agents, outside, files };
}

const one = (agents, op, who) => agents.tool("do", { ops: [op] }, who).then((got) => got.text ?? got.why);

test("a package says what it wants with a message, a line each", () => {
	assert.deepEqual(wantsOf("# the bin\n*: kept\nlist, found: gone, now\n"), [
		["*", ["kept"]],
		["list", ["gone", "now"]],
		["found", ["gone", "now"]],
	]);
	const wants = new Wants().add("media", "*: kept\nlist: gone", "media/wants.txt").add("text", "caption: words", "text/wants.txt");
	assert.deepEqual([...wants.of("media.list")].sort(), ["gone", "kept"]);
	assert.deepEqual([...wants.of("media.add")], ["kept"]);
	assert.deepEqual([...wants.of("text.caption")], ["words"]);
	assert.deepEqual([...wants.of("text.style")], []);
	assert.throws(() => wantsOf("list: everything"), /there is no "everything"/);
	assert.throws(() => wantsOf("list gone"), /is not "message: thing"/);
	// The packages of this tree: the agents' operations are told the time, and the bin is kept.
	const here = loadWants();
	assert.ok(here.of("agent.note").has("now"));
	assert.ok(here.of("agent.place").has("facts"));
	assert.ok(here.of("media.list").has("gone") && here.of("media.add").has("kept"));
	assert.ok(here.of("media.renew").has("renew") && here.of("media.renew").has("kept"));
	assert.equal(here.of("text.style").has("now"), false, "nothing is added to a call of a package that did not ask");
	assert.ok(here.of("text.caption").has("words") && here.of("media.said").has("words"));
	assert.ok(here.of("review.note").has("now") && !here.of("review.notes").has("now"));
	assert.ok(here.of("export.check").has("media") && here.of("export.check").has("spoken") && !here.of("export.plan").has("spoken"));
});

test("what ffprobe says of a file: a video, a turned one, a picture, a sound with a cover", () => {
	const wide = { codec_type: "video", width: 1920, height: 1080, avg_frame_rate: "30000/1001", r_frame_rate: "30000/1001", nb_frames: "1873" };
	const sound = { codec_type: "audio", duration: "62.4" };
	assert.deepEqual(factsOf({ format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "62.458333" }, streams: [wide, sound, sound] }), {
		kind: "video",
		duration: 62.458,
		width: 1920,
		height: 1080,
		fps: 29.97,
		audio: 2,
	});
	// A phone holds the picture lying and says how far it is turned.
	const turned = factsOf({ format: { format_name: "mov,mp4", duration: "5" }, streams: [{ ...wide, side_data_list: [{ rotation: -90 }] }] });
	assert.deepEqual([turned.width, turned.height, turned.audio], [1080, 1920, 0]);
	assert.deepEqual(factsOf({ format: { format_name: "png_pipe" }, streams: [{ codec_type: "video", width: 512, height: 512, avg_frame_rate: "25/1" }] }), {
		kind: "image",
		width: 512,
		height: 512,
	});
	const cover = { codec_type: "video", width: 600, height: 600, disposition: { attached_pic: 1 } };
	assert.deepEqual(factsOf({ format: { format_name: "mp3", duration: "180.03" }, streams: [sound, cover] }), { kind: "audio", duration: 180.03, audio: 1 });
	assert.equal(factsOf({ format: { format_name: "tty" }, streams: [] }).kind, null);
	assert.equal(factsOf(null).kind, null);
});

test("a missing file is looked for in the opened folders, by its name and its length", async (t) => {
	const root = await tempRoot(t);
	const at = await folders(t);
	const files = new Files({ root, outside: new Outside({ root }), folders: [at.more, at.footage], probe });
	assert.deepEqual(await files.search({ name: "take 1.mp4", bytes: 5 }), { path: `${at.footage}/take 1.mp4` });
	// A folder that is not opened is not looked in, and a file of another length is only named.
	assert.deepEqual(await files.search({ name: "take 9.mp4", bytes: 15 }), { path: null, named: [], whole: true });
	assert.deepEqual(await files.search({ name: "logo.png", bytes: 1 }), { path: null, named: [`${at.footage}/logo.png`], whole: true });
	// The project may call it otherwise than the disk did.
	assert.deepEqual(await files.search({ name: "take 1 (2).mp4", also: "Take 1.mp4", bytes: 5 }), { path: `${at.footage}/take 1.mp4` });
	assert.deepEqual((await files.search({ name: "far.mp4", also: "take 1.mp4" })).named, [`${at.more}/take 1.mp4`, `${at.footage}/take 1.mp4`]);
	// Renamed: one file of that length and ending is it, also where one opened folder is in another. Two are not.
	await mkdir(`${at.footage}/day 2`);
	await writeFile(`${at.footage}/day 2/interview.mp4`, "interview");
	await files.open(`${at.footage}/day 2`);
	assert.deepEqual(await files.search({ name: "old name.MP4", bytes: 9 }), { path: `${at.footage}/day 2/interview.mp4` });
	await writeFile(`${at.more}/other.mp4`, "123456789");
	assert.deepEqual((await files.search({ name: "old name.mp4", bytes: 9 })).named.sort(), [`${at.footage}/day 2/interview.mp4`, `${at.more}/other.mp4`]);
	assert.equal((await files.search({ name: "nothing.mp4", bytes: 1 }, { entries: 1 })).whole, false);
});

test("what the opened folders have to bring in: a few folders deep, and not without end", async (t) => {
	const root = await tempRoot(t);
	const at = await folders(t);
	await mkdir(`${at.more}/a/b/c/d`, { recursive: true });
	await mkdir(`${at.more}/.hidden`);
	for (const place of ["a", "a/b/c", "a/b/c/d", ".hidden"]) await writeFile(`${at.more}/${place}/in.mp4`, "x");
	const files = new Files({ root, outside: new Outside({ root }), folders: [at.footage, at.more, `${at.more}/gone`], probe });
	const bin = { files: [{ id: "logo", path: `${at.footage}/logo.png` }] };
	assert.deepEqual(files.unused(bin), [
		{ folder: at.footage, files: ["take 1.mp4", "voice.wav"] },
		{ folder: at.more, files: ["take 1.mp4", "a/in.mp4", "a/b/c/in.mp4"] },
		{ folder: `${at.more}/gone`, files: [] },
	]);
	assert.deepEqual(files.unused(bin, { most: 1 })[0], { folder: at.footage, files: ["take 1.mp4"], more: true });
	assert.equal(files.unused({}, { entries: 1 })[1].more, true);
});

test("a path leads to a file in an opened folder, and nowhere else", async (t) => {
	const root = await tempRoot(t);
	const at = await folders(t);
	const outside = new Outside({ root });
	const files = new Files({ root, outside, folders: [at.footage, at.more], probe });
	assert.equal(await files.find("p", "take 1.mp4"), `${at.footage}/take 1.mp4`);
	assert.equal(await files.find("p", `${at.more}/take 1.mp4`), `${at.more}/take 1.mp4`);
	assert.equal(await files.find("p", "../more/take 1.mp4"), `${at.more}/take 1.mp4`, "the way does not matter, where it ends does");
	const refused = (path) => files.find("p", path).then(() => "found", (error) => error.message);
	const opened = `The opened folders are: ${at.footage}, ${at.more}.`;
	assert.equal(await refused("../closed/take 9.mp4"), `"../closed/take 9.mp4" is outside the folders the person opened. ${opened}`);
	assert.equal(await refused(`${at.closed}/take 9.mp4`), `"${at.closed}/take 9.mp4" is outside the folders the person opened. ${opened}`);
	const lost = await refused("take 2.mp4");
	assert.ok(lost.startsWith(`There is no file "take 2.mp4". ${opened} In them: `) && lost.includes(`"take 1.mp4"`), lost);
	// Without its ending, or in other letters, when only one file can be meant.
	await writeFile(`${at.more}/Cat scared.png`, "a picture");
	assert.equal(await files.find("p", "cat scared"), `${at.more}/Cat scared.png`);
	assert.equal(await files.find("p", "cat scared.PNG"), `${at.more}/Cat scared.png`);
	assert.match(await refused("take 1"), /^There is no file "take 1"\. .* In them: "take 1\.mp4", "take 1\.mp4"\.$/);
	await rm(`${at.more}/Cat scared.png`);
	assert.match(await refused(at.footage), /is a folder\. media\.list with "folders":true/, "a folder is no file");
	assert.match(await refused(""), /^"path" is where the file is/);
	assert.match(await refused("take\0 1.mp4"), /^"path" is where the file is/);
	// A link in an opened folder that leads out of it is outside.
	const linked = await symlink(at.closed, `${at.footage}/link`, "junction").then(() => true, () => false);
	if (linked) assert.match(await refused("link/take 9.mp4"), /is outside the folders the person opened/);
	else t.diagnostic("no link could be made here");
	// The project's own copies are always in reach, and nothing else of the root is.
	await mkdir(`${root}/p/media`, { recursive: true });
	await writeFile(`${root}/p/media/copy.mp4`, "copy");
	await writeFile(`${root}/p/project.json`, "{}");
	assert.equal(await files.find("p", `${root}/p/media/copy.mp4`), (await realpath(`${root}/p/media/copy.mp4`)).replaceAll("\\", "/"));
	assert.match(await refused(`${root}/p/project.json`), /is outside the folders/);
	const none = new Files({ root, outside, probe });
	assert.equal(await none.find("p", "take 1.mp4").catch((error) => error.message), 'There is no file "take 1.mp4". No folder is opened yet. Ask the person to press "Open folder" in the editor, under Media.');
	// A folder that a person opens is remembered.
	assert.equal(await none.open(at.footage), at.footage);
	assert.deepEqual(new Files({ root, outside, probe }).folders, [at.footage]);
	assert.deepEqual(await files.facts(`${at.footage}/take 1.mp4`), { kind: "video", duration: 62.5, width: 1920, height: 1080, fps: 30, audio: 2, bytes: 5 });
	assert.deepEqual(await files.facts(`${at.footage}/voice.wav`), { bytes: 5, unread: true });
	// A recorded voice says itself how long it is, where no ffprobe is installed.
	await writeFile(`${root}/p/media/said.wav`, wav(1.5, tone(0.1), 8000));
	assert.deepEqual(await new Files({ root, outside, probe: async () => null }).facts(`${root}/p/media/said.wav`), { kind: "audio", duration: 1.5, audio: 1, bytes: 24044 });
});

test("what is kept outside a project's text comes back as it was put, under plain names only", async (t) => {
	const root = await tempRoot(t);
	const outside = new Outside({ root });
	assert.equal(outside.kept("p", "media"), null);
	outside.setKept("p", "media", { files: [{ id: "take-1" }] });
	assert.deepEqual(outside.kept("p", "media"), { files: [{ id: "take-1" }] });
	assert.deepEqual(JSON.parse(readFileSync(`${root}/p/kept/media.json`, "utf8")), { files: [{ id: "take-1" }] });
	outside.setLibrary("text", { styles: { Mine: { size: 90 } } });
	assert.deepEqual(new Outside({ root }).library("text"), { styles: { Mine: { size: 90 } } });
	assert.equal(outside.library("looks"), null);
	outside.setWords("p", "take-1", [{ text: "so", start: 0.5, end: 0.8 }]);
	assert.deepEqual(outside.words("p", "take-1"), [{ text: "so", start: 0.5, end: 0.8 }]);
	outside.setWords("p", "take-1", []);
	assert.equal(outside.words("p", "take-1"), null);
	assert.equal(existsSync(`${root}/p/words/take-1.json`), false);
	for (const bad of ["../x", "a/b", "", "The bin", "x.y"]) assert.throws(() => outside.kept("p", bad), /no name to keep something under/);
	assert.throws(() => outside.kept("../p", "media"), /no name to keep something under/);
	assert.throws(() => outside.words("p", "../../x"), /no name to keep something under/);
	assert.throws(() => outside.library("../x"), /no name of a package/);
});

test("the folder of all projects was moved: a project finds its own files in it, under the name they have on the disk", async (t) => {
	const root = `${await tempRoot(t)}/link`;
	const real = (await realpath(await tempRoot(t))).replaceAll("\\", "/");
	await symlink(real, root, "junction");
	const own = `${real}/film/media`;
	await mkdir(own, { recursive: true });
	await writeFile(`${own}/shot.mp4`, "video");
	const outside = new Outside({ root });
	const files = [
		{ id: "shot", path: "E:/before/projects/film/media/shot.mp4", copied: true },
		{ id: "gone", path: "E:/before/projects/film/media/gone.mp4", copied: true },
		{ id: "far", path: "E:/films/shot.mp4" },
	];
	outside.setKept("film", "media", { files });
	assert.deepEqual(outside.kept("film", "media").files.map(({ path }) => path), [`${own}/shot.mp4`, files[1].path, files[2].path]);
	// A copy of the folder, while the one before is still there: each has its own.
	const copy = (await realpath(await tempRoot(t))).replaceAll("\\", "/");
	await mkdir(`${copy}/film/media`, { recursive: true });
	await writeFile(`${copy}/film/media/shot.mp4`, "video");
	const second = new Outside({ root: copy });
	second.setKept("film", "media", outside.kept("film", "media"));
	assert.equal(second.kept("film", "media").files[0].path, `${copy}/film/media/shot.mp4`);
	assert.deepEqual(outside.kept("film", "media").files.map(({ id, copied }) => [id, copied]), [["shot", true], ["gone", true], ["far", undefined]]);
});

test("a folder of projects that has two names: what is sent stays, and a second project has files of its own", TIME, async (t) => {
	const real = await tempRoot(t);
	const root = `${(await tempRoot(t)).replaceAll("\\", "/")}/link`;
	await symlink(real, root, "junction");
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const files = new Files({ root, outside, folders: [], probe });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const text = emptyProject({ id: "film", name: "Film", width: 1080, height: 1920, now: "2026-01-02T03:04:05.000Z" });
	await newProject(root, "film", text);
	const part = await files.place("film");
	await writeFile(part, "sent");
	const sent = await agents.received("film", part, "shot.mp4");
	assert.equal(sent.ok, true, JSON.stringify(sent));
	const [shot] = outside.kept("film", "media").files;
	assert.equal(readFileSync(shot.path, "utf8"), "sent");
	const second = await duplicate(root, "film", Buffer.from(text), ["Film"]);
	const [other] = JSON.parse(readFileSync(`${root}/${second}/kept/media.json`, "utf8")).files;
	assert.equal(other.path, `${root}/${second}/media/shot.mp4`);
	assert.equal(readFileSync(other.path, "utf8"), "sent");
});

test("an agent brings a file in, and place knows how long and how large it is", TIME, async (t) => {
	const { root, at, agents, outside } = await start(t);
	const near = 'In the folders the person opened, for the "path" of media.add:';
	// The first guide says what the person's files are called, whether there is a project or not. One on a topic doesn't.
	const lies = `\n${near}\n${at.footage}: "logo.png", "take 1.mp4", "voice.wav"\n${at.more}: "take 1.mp4"\nOne of them: {"do":"media.add","path":"a.mp4"} {"do":"place","media":"a.mp4","duration":5}`;
	assert.ok((await agents.tool("guide")).text.endsWith(`"shape":"tall"}.${lies}`));
	await agents.tool("do", { ops: [{ do: "new", name: "My files", shape: "tall" }] });
	assert.ok((await agents.tool("guide")).text.endsWith(lies));
	assert.ok(!(await agents.tool("guide", { topic: "cut" })).text.includes(near));
	// A project without files is told what there is to bring in.
	assert.equal(await one(agents, { do: "media.list" }), `1 media.list: ok files=0\nThe project has no files yet. Add one with media.add and its "path".\n${near}\n${at.footage}: "logo.png", "take 1.mp4", "voice.wav"\n${at.more}: "take 1.mp4"`);
	assert.equal(await one(agents, { do: "media.add", path: "take 1.mp4" }), "1 media.add: ok media=take-1 name=take 1.mp4 kind=video duration=62.5 width=1920 height=1080");
	assert.equal(await one(agents, { do: "media.list" }), '1 media.list: ok files=1\ntake-1 video 62.5s 1920x1080 30fps 2 audio tracks "take 1.mp4"');
	assert.ok((await one(agents, { do: "media.list", folders: true })).endsWith(`"take 1.mp4"\n${near}\n${at.footage}: "logo.png", "voice.wav"\n${at.more}: "take 1.mp4"`));
	assert.deepEqual(outside.kept("my-files", "media").files[0], { id: "take-1", name: "take 1.mp4", path: `${at.footage}/take 1.mp4`, kind: "video", duration: 62.5, width: 1920, height: 1080, fps: 30, audio: 2, bytes: 5 });
	// The same file again is the one that is there. What a caller sends as "kept" counts for nothing.
	assert.equal(await one(agents, { do: "media.add", path: `${at.footage}/take 1.mp4` }), '1 media.add: ok media=take-1 already=in the project');
	assert.match(await one(agents, { do: "media.list", kept: { files: [] } }), /ok files=1\n/);

	// A file that lies wide in a tall frame covers it at 3.16, and the clip can't be longer than the file.
	assert.equal(await one(agents, { do: "place", media: "take-1", duration: 10, from: 5, id: "take", fill: true }), "1 place: ok clip=take");
	assert.match((await agents.tool("read")).text, /take video 0-10 of take-1 from 5 fills the frame/);
	assert.match((await agents.tool("check")).text, /^Nothing is wrong\./);
	// A film that begins with nothing to see, and a hole that a picture above it covers.
	await one(agents, { do: "place", media: "take-1", duration: 4, start: 2, id: "above", fill: true });
	assert.match(await one(agents, { do: "delete", clip: "take" }), /ok/);
	const checked = await agents.tool("check");
	assert.match(checked.text, /Worth a look before an export:\nNothing shows from 0 to 2 s/);
	assert.ok(checked.findings >= 1 && !checked.text.includes("main track"), checked.text);
	// Another cut is looked at too, and each is named. An empty one is not.
	await agents.tool("do", { ops: [{ do: "scenes.new", name: "Wide", size: "16:9" }, { do: "scenes.new", name: "Later", size: "1:1", empty: true }] });
	const both = await agents.tool("check");
	assert.match(both.text, /^In "[^"]+" \(s\):\nWorth a look before an export:\nNothing shows from 0 to 2 s[^]*\nIn "Wide" \(\w+\):\nWorth a look before an export:\nNothing shows from 0 to 2 s/);
	assert.ok(both.findings >= 2 * checked.findings && !both.text.includes("Later"), both.text);
	for (let i = 0; i < 4; i += 1) await one(agents, { do: "undo" });
	assert.match((await agents.tool("check")).text, /^Nothing is wrong\./);
	await one(agents, { do: "scenes.new", name: "Wide", size: "16:9" });
	assert.match((await agents.tool("check")).text, /Nothing is wrong in "[^"]+" \(s\)/);
	await one(agents, { do: "undo" });
	assert.match(await one(agents, { do: "place", media: "take-1", duration: 100, id: "long" }), /^1 place: The file is 62\.5 s long/);
	// Its name does as well as its id, with or without a folder.
	for (const media of ["take 1.mp4", "Take 1.MP4", `${at.footage}/take 1.mp4`]) {
		assert.match(await one(agents, { do: "place", media, duration: 10, id: "named", fill: true }), /^1 place: ok clip=named start=[\d.]+ note=It goes on after the main track/, media);
		assert.match((await agents.tool("read")).text, /named video [\d.]+-[\d.]+ of take-1/);
		assert.match(await one(agents, { do: "undo" }), /^1 undo: ok/);
	}
	assert.match(await one(agents, { do: "place", media: "take 9.mp4", duration: 10 }), /^1 place: There is no file "take 9\.mp4"\. Send one of: take-1; or add it with media\.add/);
	// As large as fits, a wide file leaves the frame empty above and below: check says so, read says nothing.
	assert.equal(await one(agents, { do: "transform", clip: "take", scale: 1 }), "1 transform: ok clip=take");
	assert.match((await agents.tool("read")).text, /take video 0-10 of take-1 from 5\n|take video 0-10 of take-1 from 5$/);
	let found = await agents.tool("check");
	assert.equal(found.problems, 1);
	assert.equal(found.text, 'The clip "take" leaves a part of the frame empty. Send transform with "fill":true to cover it, {"do":"scenes.background","blur":30} for itself blurred beside it, or leave it so.');
	assert.equal(await one(agents, { do: "transform", clip: "take", fill: true }), "1 transform: ok clip=take");
	assert.match((await agents.tool("read")).text, /take video 0-10 of take-1 from 5 fills the frame/);
	// Moved so far that the frame shows past its edge, it fills the frame no longer.
	assert.equal(await one(agents, { do: "transform", clip: "take", x: 1500 }), "1 transform: ok clip=take");
	assert.match((await agents.tool("read")).text, /take video 0-10 of take-1 from 5 x 1500 scale 3\.16(\n|$)/);
	found = await agents.tool("check");
	assert.equal(found.problems, 1);
	assert.equal(await one(agents, { do: "transform", clip: "take", x: 0 }), "1 transform: ok clip=take");

	// What is not in an opened folder stays out, and what is no video, picture or sound too.
	assert.match(await one(agents, { do: "media.add", path: `${at.closed}/take 9.mp4` }), /^1 media\.add: ".*take 9\.mp4" is outside the folders the person opened\. The opened folders are: /);
	assert.match(await one(agents, { do: "media.add", path: `${root}/my-files/project.json` }), /is outside the folders the person opened/);
	assert.equal(await one(agents, { do: "media.add", path: "notes.txt" }), '1 media.add: "notes.txt" is no video, picture, sound, 3D model, file of colors or font.');
	assert.equal(await one(agents, { do: "media.add", path: "logo.png" }), "1 media.add: ok media=logo name=logo.png kind=image width=512 height=512");
	// Without ffprobe the caller says how long it is.
	assert.match(await one(agents, { do: "media.add", path: "voice.wav" }), /^1 media\.add: The server can't read "voice\.wav": ffprobe of FFmpeg is not installed\. Send "duration"/);
	assert.equal(await one(agents, { do: "media.add", path: "voice.wav", duration: 3 }), "1 media.add: ok media=voice name=voice.wav kind=audio duration=3");
});

test("the words of a recording: kept beside the project, read as lines, and given to the captions of a clip", TIME, async (t) => {
	const { agents, outside } = await start(t);
	await agents.tool("do", { ops: [{ do: "new", name: "My files", shape: "tall" }] });
	await one(agents, { do: "media.add", path: "take 1.mp4" });
	assert.equal(await one(agents, { do: "place", media: "take-1", duration: 10, from: 5, id: "take", fill: true }), "1 place: ok clip=take");
	// No words yet: who needs them is told how to send them.
	assert.match(await one(agents, { do: "media.said", media: "take-1" }), /^1 media\.said: The file "take-1" has no words yet\. Send them once with \{"do":"media\.words"/);
	assert.match(await one(agents, { do: "text.caption", clip: "take" }), /^1 text\.caption: The file "take-1" has no words yet\./);
	// In any order, as objects or as lists: they are kept in the order of their starts.
	const words = [["Then", 7, 7.3], ["wait", 7.3, 7.6], { text: "So", start: 6, end: 6.2 }, ["this", 6.2, 6.4], ["works.", 6.4, 6.9]];
	assert.equal(await one(agents, { do: "media.words", media: "take-1", words }), "1 media.words: ok media=take-1 count=5");
	assert.deepEqual(outside.words("my-files", "take-1")[0], { text: "So", start: 6, end: 6.2 });
	assert.equal(outside.words("my-files", "take-1").length, 5);
	assert.equal(outside.kept("my-files", "media").files[0].words, 5);
	assert.match(await one(agents, { do: "media.list" }), /2 audio tracks words "take 1\.mp4"/);
	assert.equal(await one(agents, { do: "media.said", media: "take-1" }), "1 media.said: ok lines=2\n6-6.9 So this works.\n7-7.6 Then wait");
	assert.equal(await one(agents, { do: "media.said", clip: "take", from: 7 }), "1 media.said: ok lines=1\n7-7.6 Then wait");
	// Captions of the clip: the call names only the clip, and the server gives the words.
	assert.match(await one(agents, { do: "text.caption", clip: "take" }), /^1 text\.caption: ok /);
	assert.match(await one(agents, { do: "text.list" }), /works/);
	// The check before an export is told of the files and the words, and takes them.
	assert.match(await one(agents, { do: "export.check" }), /^1 export\.check: ok/);
	// Words of another recording, and none: they go.
	assert.match(await one(agents, { do: "media.words", media: "take-1", words: [["late", 70, 71]] }), /^1 media\.words: The last word ends at 71 s, and "take 1\.mp4" is 62\.5 s long\./);
	assert.equal(await one(agents, { do: "media.words", media: "take-1", words: [] }), "1 media.words: ok media=take-1 count=0");
	assert.equal(outside.words("my-files", "take-1"), null);
	assert.equal(outside.kept("my-files", "media").files[0].words, undefined);
});

test("captions of a compound clip need only its id: the words of the files inside are given", TIME, async (t) => {
	const { at, agents } = await start(t);
	await agents.tool("do", { ops: [{ do: "new", name: "Box" }, { do: "media.add", path: "take 1.mp4" }, { do: "media.add", path: `${at.more}/take 1.mp4`, id: "guest" }, { do: "place", media: "take-1", duration: 10, id: "take" }, { do: "place", media: "guest", start: 10, duration: 5, id: "second" }] });
	const { results } = await agents.tool("do", { ops: [{ do: "compound", clips: ["take", "second"], name: "Shore, both takes" }] });
	assert.equal(results[0].ok, true, results[0].why);
	const [, clip] = /(\S+) compound /.exec(await one(agents, { do: "read" }));
	assert.match(await one(agents, { do: "text.caption", clip }), /The file "take-1", which plays in ".+", has no words yet\. Send them once with .*or send text\.hear/);
	for (const media of ["take-1", "guest"]) await one(agents, { do: "media.words", media, words: [], heard: [[0, 5]] });
	assert.match(await one(agents, { do: "text.caption", clip }), /Nobody speaks in what was heard of the files in ".+": take-1, guest\./);
	await one(agents, { do: "media.words", media: "take-1", words: [["Under", 6, 6.4], ["water", 6.4, 6.9]] });
	const { fields } = await agents.givenTo("box", "text.caption", { clip });
	assert.deepEqual(fields.words, { "take-1": [{ text: "Under", start: 6, end: 6.4 }, { text: "water", start: 6.4, end: 6.9 }] });
	// In one of them nobody speaks, and nothing is missing.
	const whole = await one(agents, { do: "text.caption", clip });
	assert.match(whole, /^1 text\.caption: ok /);
	assert.doesNotMatch(whole, /Without captions/);
	assert.match(await one(agents, { do: "text.list" }), /water/);
	// One that nobody listened to yet is named, with the way to its words.
	await agents.tool("do", { ops: [{ do: "undo" }, { do: "media.add", path: "voice.wav", duration: 4 }, { do: "place", media: "voice", kind: "audio", start: 20, duration: 4, id: "talk" }] });
	// It goes on after the last picture, which is told once.
	assert.equal((await agents.tool("check")).text.split("Only sound plays").length, 2);
	await agents.tool("do", { ops: [{ do: "compound", clips: [clip, "talk"], name: "Shore and talk" }] });
	const [, outer] = /(\S+) compound /.exec(await one(agents, { do: "read" }));
	assert.match(await one(agents, { do: "text.caption", clip: outer }), /^1 text\.caption: ok .*\n(.*\n)*Without captions: voice, which has no words yet\. Send \{"do":"text\.hear","clips":\[".+"\]\}, then this again with "replace":true\./);
	assert.match((await agents.givenTo("box", "text.caption", { clip: outer })).notes[0], /^Without captions: voice,/);
});

test("words of a part of a recording join those that are there, and who asks learns which seconds were heard", TIME, async (t) => {
	const { agents, outside } = await start(t);
	await agents.tool("do", { ops: [{ do: "new", name: "My files" }, { do: "media.add", path: "take 1.mp4" }, { do: "place", media: "take-1", duration: 10, id: "take" }] });
	agents.wants.add("agent", "say: spoken, heard", "a check");
	const known = async () => {
		const { fields } = await agents.givenTo("my-files", "agent.say", {});
		return [fields.words, fields.heard];
	};
	assert.deepEqual(await known(), [{}, {}]);
	assert.match(await one(agents, { do: "media.words", media: "take-1", words: [], heard: [[0, 5]] }), /^1 media\.words: ok media=take-1 count=0/);
	assert.deepEqual(await known(), [{}, { "take-1": [[0, 5]] }]);
	assert.match(await one(agents, { do: "text.caption", clip: "take" }), /Nobody speaks in what was heard of "take-1", 0-5 s\./);
	await one(agents, { do: "media.words", media: "take-1", words: [["So", 6, 6.2, 0.41], ["this", 9, 9.4]], heard: [[5, 10]] });
	// The same seconds once more: the word in them goes, the others stay. What a caller calls the earlier words is not taken.
	await one(agents, { do: "media.words", media: "take-1", words: [["that", 9, 9.4]], heard: [[8, 12]], before: [["made up", 1, 2]] });
	assert.deepEqual(await known(), [{ "take-1": [["So", 6, 6.2, 0.41], ["that", 9, 9.4]] }, { "take-1": [[0, 12]] }]);
	assert.equal(outside.words("my-files", "take-1").length, 2);
	await one(agents, { do: "media.words", media: "take-1", words: [["Whole", 1, 2]] });
	assert.deepEqual(await known(), [{ "take-1": [["Whole", 1, 2]] }, {}]);
});

test("a copy with the project, a file that is missing and found again, and one that clips play stays", TIME, async (t) => {
	const { root, at, agents, outside } = await start(t);
	await agents.tool("do", { ops: [{ do: "new", name: "My files" }, { do: "media.add", path: "take 1.mp4" }, { do: "place", media: "take-1", duration: 10, id: "take" }] });
	// Another file of the same name, copied: its own name in the list and its own id.
	assert.equal(await one(agents, { do: "media.add", path: `${at.more}/take 1.mp4`, copy: true }), "1 media.add: ok media=take-1-2 name=take 1 (2).mp4 kind=video duration=62.5 width=1920 height=1080");
	const copy = `${root}/my-files/media/take 1.mp4`;
	assert.equal(readFileSync(copy, "utf8"), "second, another file");
	const kept = outside.kept("my-files", "media").files[1];
	assert.deepEqual([kept.id, kept.copied, kept.path.endsWith("/my-files/media/take 1.mp4")], ["take-1-2", true, true]);
	assert.equal(await one(agents, { do: "media.rename", media: "take-1-2", name: "B: roll?" }), "1 media.rename: ok media=take-1-2 name=B_ roll_");
	assert.equal(await one(agents, { do: "media.remove", media: "take-1" }), '1 media.remove: The file "take-1" is played by take. Delete those clips first, or leave the file.');
	assert.equal(await one(agents, { do: "media.remove", media: "take-1-2" }), "1 media.remove: ok media=take-1-2");
	for (let i = 0; i < 100 && existsSync(copy); i += 1) await new Promise((done) => setTimeout(done, 20));
	assert.equal(existsSync(copy), false, "the copy goes with the file");
	assert.equal(existsSync(`${at.more}/take 1.mp4`), true, "the file it was copied from stays");

	// The file is moved away: the list says so, with the clips that play it.
	await rm(`${at.footage}/take 1.mp4`);
	assert.equal(await one(agents, { do: "media.list" }), '1 media.list: ok files=1 missing=1\ntake-1 video 62.5s 1920x1080 30fps 2 audio tracks "take 1.mp4" MISSING, played by take');
	await writeFile(`${at.more}/short.mp4`, "another recording");
	assert.equal(
		await one(agents, { do: "media.found", media: "take-1", path: `${at.more}/short.mp4` }),
		'1 media.found: The file there is 12.5 s long, and "take 1.mp4" was 62.5 s: another recording. Send "over":true to take it anyway.',
	);
	// Without a path it is looked for in the opened folders. Another length in bytes is not the same file.
	assert.match(await one(agents, { do: "media.found", media: "take-1" }), /^1 media\.found: "take 1\.mp4" was not found as it was\. It may be: .*\/take 1\.mp4\. Send the right one as "path", with "over":true\.$/);
	await mkdir(`${at.more}/deeper`);
	await writeFile(`${at.more}/deeper/take 1.mp4`, "first");
	assert.equal(await one(agents, { do: "media.found", media: "take-1" }), "1 media.found: ok media=take-1 name=take 1.mp4");
	assert.match(await one(agents, { do: "media.found", media: "take-1" }), /^1 media\.found: "take 1\.mp4" is where it was\./);
	assert.match(await one(agents, { do: "media.found", media: "no-such" }), /^1 media\.found: .*no-such/);
	await rm(`${at.more}/deeper/take 1.mp4`);
	// As long as it was, and other bytes: it is asked first.
	assert.equal(await one(agents, { do: "media.found", media: "take-1", path: `${at.more}/take 1.mp4` }), '1 media.found: The file there has 20 bytes, and "take 1.mp4" had 5: not the same file. Send "over":true to take it anyway.');
	assert.equal(await one(agents, { do: "media.found", media: "take-1", path: `${at.more}/take 1.mp4`, over: true }), "1 media.found: ok media=take-1 name=take 1.mp4");
	assert.equal(await one(agents, { do: "media.list" }), '1 media.list: ok files=1\ntake-1 video 62.5s 1920x1080 30fps 2 audio tracks "take 1.mp4"');
});

test("a page hears which files a missing one may be, and the others of its folder come back with it", TIME, async (t) => {
	const { at, agents, outside } = await start(t);
	const names = ["one", "two", "three", "four"];
	for (const name of names) await writeFile(`${at.footage}/${name}.mp4`, name);
	await agents.tool("do", { ops: [{ do: "new", name: "Gone" }, ...names.map((name) => ({ do: "media.add", path: `${at.footage}/${name}.mp4` })), { do: "place", media: "one", duration: 60, id: "clip" }] });
	for (const name of names) await rm(`${at.footage}/${name}.mp4`);
	const none = await agents.foundFor("gone", { media: "one" });
	assert.deepEqual([none.ok, none.may, none.unfit], [false, [], undefined]);

	// Two of its name, and one of them is another recording. An agent hears where they are too.
	await mkdir(`${at.more}/moved/deep`, { recursive: true });
	await mkdir(`${at.more}/short`);
	await writeFile(`${at.more}/moved/one.mp4`, "one, written again");
	await writeFile(`${at.more}/short/one.mp4`, "one, but short");
	const { why, may, was } = await agents.foundFor("gone", { media: "one" });
	assert.match(why, /It may be: /);
	assert.deepEqual(was, { kind: "video", duration: 62.5, width: 1920, height: 1080, bytes: 3 });
	const facts = { name: "one.mp4", kind: "video", width: 1920, height: 1080 };
	assert.deepEqual(may.sort((a, b) => b.duration - a.duration), [
		{ path: `${at.more}/moved/one.mp4`, folder: `${at.more}/moved`, ...facts, duration: 62.5, bytes: 18, over: true },
		{ path: `${at.more}/short/one.mp4`, folder: `${at.more}/short`, ...facts, duration: 12.5, bytes: 14, over: true },
	]);
	const { results } = await agents.tool("do", { ops: [{ do: "media.found", media: "one" }] });
	assert.deepEqual(results[0].may.sort(), may.map(({ path }) => path).sort());

	// The very same recording comes with it, one that only has the name is told, and one that is nowhere is not.
	await writeFile(`${at.more}/moved/two.mp4`, "two");
	await writeFile(`${at.more}/moved/three.mp4`, "three, written again");
	const { ok, got } = await agents.foundFor("gone", { media: "one", path: `${at.more}/moved/one.mp4`, over: true });
	assert.deepEqual([ok, got.media, got.also, got.left.map(({ media, name, may: [one] }) => [media, name, one.path])], [true, "one", ["two.mp4"], [["three", "three.mp4", `${at.more}/moved/three.mp4`]]]);
	assert.equal(outside.kept("gone", "media").files.find(({ id }) => id === "two").path, `${at.more}/moved/two.mp4`);
	assert.match(await one(agents, { do: "media.list" }), /ok files=4 missing=2/);

	// The same bytes under its name: nothing has to be asked.
	await rm(`${at.more}/moved/one.mp4`);
	await rm(`${at.more}/short/one.mp4`);
	await writeFile(`${at.footage}/one.mp4`, "one, written again");
	assert.equal((await agents.foundFor("gone", { media: "one" })).ok, true);
});

test("a page sends the file that is missing: it takes its place, and one that differs is asked about first", TIME, async (t) => {
	const { at, agents, outside, root } = await start(t);
	await writeFile(`${at.footage}/one.mp4`, "one");
	await agents.tool("do", { ops: [{ do: "new", name: "Sent" }, { do: "media.add", path: `${at.footage}/one.mp4` }, { do: "place", media: "one", duration: 60, id: "clip" }] });
	await rm(`${at.footage}/one.mp4`);
	const text = await fileText(root, "sent");
	const send = async (name, bytes, over) => {
		const part = await agents.files.place("sent");
		await writeFile(part, bytes);
		return agents.receivedFor("sent", part, name, {}, { media: "one", over });
	};
	// Too short for the clip: nothing of it stays, and the page can say what differs.
	const no = await send("short.mp4", "one, but short");
	assert.deepEqual([no.ok, no.was.duration, no.may], [false, 62.5, [{ name: "short.mp4", kind: "video", duration: 12.5, width: 1920, height: 1080, bytes: 14, over: true }]]);
	assert.deepEqual(await agents.files.copies("sent"), []);
	const file = () => outside.kept("sent", "media").files.find(({ id }) => id === "one");
	// As long, with other bytes: that is asked too.
	const other = await send("other.mp4", "one, written again");
	assert.deepEqual([other.ok, other.may.map(({ duration, bytes, over }) => [duration, bytes, over])], [false, [[62.5, 18, true]]]);
	assert.deepEqual(await agents.files.copies("sent"), []);
	const yes = await send("other.mp4", "one, written again", true);
	assert.deepEqual([yes.ok, file().name, file().path, file().copied], [true, "one.mp4", `${outside.copies("sent").replaceAll("\\", "/")}/other.mp4`, true]);
	// The project is as it was: its clips have the file back, and no step was made.
	assert.equal(await fileText(root, "sent"), text);
	await rm(file().path);
	assert.equal((await send("short.mp4", "one, but short", true)).ok, true);
	assert.equal(file().duration, 12.5);
});

test("a file that came back stays, also when the look for the others fails", TIME, async (t) => {
	const { at, agents, outside } = await start(t);
	const names = ["one", "two"];
	for (const name of names) await writeFile(`${at.footage}/${name}.mp4`, name);
	await agents.tool("do", { ops: [{ do: "new", name: "Back" }, ...names.map((name) => ({ do: "media.add", path: `${at.footage}/${name}.mp4` }))] });
	for (const name of names) await rm(`${at.footage}/${name}.mp4`);
	agents.files.beside = async () => {
		throw Error("the disk was pulled out");
	};
	const said = t.mock.method(console, "error", () => {});
	const part = await agents.files.place("back");
	await writeFile(part, "one");
	assert.deepEqual((await agents.receivedFor("back", part, "one.mp4", {}, { media: "one" })).ok, true);
	assert.ok(said.mock.calls.some((call) => /the disk was pulled out/.test(call.arguments[0])));
	const { path } = outside.kept("back", "media").files.find(({ id }) => id === "one");
	assert.equal(readFileSync(path, "utf8"), "one");
});

test("a page sends a file, brings one in and takes it out, and everybody hears that the bin changed", TIME, async (t) => {
	const { root, at, rooms, agents, outside } = await start(t);
	await agents.tool("do", { ops: [{ do: "new", name: "My files" }] });
	const tab = makeSeat(rooms, "my-files", "tab-1");
	await soon(tab.join(), "the page to join");
	const web = await serve(rooms, { also: [mediaHandler(agents)] });
	t.after(async () => {
		tab.leave();
		await web.close();
	});
	const url = `${web.at}/media/my-files`;
	const heard = () => tab.tells.filter((told) => told.kind === "files").length;
	const send = async (method, more, body) => {
		const got = await fetch(`${url}${more}`, { method, body });
		return [got.status, await got.json()];
	};
	assert.deepEqual(await send("PUT", "?name=take%201.mp4", "first"), [200, { ok: true, media: "take-1", name: "take 1.mp4", kind: "video", duration: 62.5, width: 1920, height: 1080 }]);
	await until(() => heard() === 1, "the page to hear of it");
	// The same name again is another file, on the disk and in the bin.
	assert.equal((await send("PUT", "?name=take%201.mp4", "second"))[1].name, "take 1 (2).mp4");
	assert.equal(await (await fetch(`${url}/take-1`)).text(), "first");
	assert.equal(await (await fetch(`${url}/take-1-2`, { headers: { range: "bytes=-3" } })).text(), "ond");
	assert.deepEqual(outside.kept("my-files", "media").files.map((file) => file.copied), [true, true]);
	// What is no video, picture or sound is refused, and leaves nothing behind.
	const notes = await send("PUT", "?name=notes.txt", "words");
	assert.deepEqual([notes[0], notes[1].kind], [422, "call"]);
	assert.match(notes[1].why, /is no video, picture, sound, 3D model, file of colors or font/);
	assert.deepEqual((await readdir(`${root}/my-files/media`)).sort(), ["take 1 (2).mp4", "take 1.mp4"]);
	// Without ffprobe the page says how long it is.
	assert.equal((await send("PUT", "?name=voice.wav", "sound"))[0], 422);
	assert.equal((await send("PUT", "?name=voice.wav&duration=4.5", "sound"))[1].duration, 4.5);
	// A file of an opened folder, by the path the list of the folder gave.
	assert.deepEqual((await send("POST", "", JSON.stringify({ do: "add", path: `${at.footage}/logo.png` })))[1], { ok: true, media: "logo", name: "logo.png", kind: "image", width: 512, height: 512 });
	assert.equal((await send("POST", "", JSON.stringify({ do: "add", path: `${at.closed}/take 9.mp4` })))[0], 422);
	assert.equal((await send("POST", "", JSON.stringify({ do: "remove", media: "take-1-2" })))[0], 200);
	assert.deepEqual((await (await fetch(url)).json()).files.map((file) => file.id), ["take-1", "voice", "logo"]);
	await until(() => heard() === 5, "the page to hear of each change");
	assert.equal(tab.host.seen, 0, "none of it is a step");
});

test("files a person takes out of the bin come back with their words, until the space is cleared", TIME, async (t) => {
	const { root, rooms, agents, outside } = await start(t);
	await agents.tool("do", { ops: [{ do: "new", name: "My files" }] });
	const web = await serve(rooms, { also: [mediaHandler(agents)] });
	t.after(() => web.close());
	const url = `${web.at}/media/my-files`;
	const send = (method, more, body) => fetch(`${url}${more}`, { method, body }).then(async (got) => [got.status, await got.json()]);
	const ask = (what) => send("POST", "", JSON.stringify(what)).then(([, got]) => got);
	const list = () => fetch(url).then((got) => got.json());
	const ids = async () => (await list()).files.map(({ id }) => id).join();
	for (const name of ["one.mp4", "two.mp4", "three.mp4"]) await send("PUT", `?name=${name}`, name);
	const words = [{ text: "so", start: 0.5, end: 0.8 }];
	outside.setWords("my-files", "one", words);
	outside.setLoud("my-files", "one", { db: [1] });
	assert.equal(await one(agents, { do: "place", media: "two", duration: 4, id: "take" }), "1 place: ok clip=take");

	// One that a clip plays stays. What another window took out already is no reason to stop.
	assert.deepEqual(await ask({ do: "take", media: ["one", "two", "three", "nothing"] }), { ok: true, gone: ["one", "three"], stay: ["two"] });
	assert.equal(await ids(), "two");
	assert.deepEqual((await list()).removed.map(({ id }) => id), ["one", "three"]);
	assert.equal(outside.words("my-files", "one"), null, "another file with its id would have its words");
	assert.equal(readFileSync(`${root}/my-files/media/one.mp4`, "utf8"), "one.mp4");
	// Each comes back to its place, with what was known of it. The second time there is nothing to do.
	assert.deepEqual(await ask({ do: "back", media: ["one", "three"] }), { ok: true, back: ["three", "one"] });
	assert.equal(await ids(), "one,two,three");
	assert.deepEqual([outside.words("my-files", "one"), outside.loud("my-files", "one")], [words, { db: [1] }]);
	assert.equal(await (await fetch(`${url}/three`)).text(), "three.mp4");
	assert.deepEqual(await ask({ do: "back", media: ["one", "three"] }), { ok: true, back: [] });
	assert.equal((await list()).removed, undefined);

	// Another file of its name came meanwhile. It does not take the place of the one on the disk, and both are there.
	await ask({ do: "take", media: ["three"] });
	assert.equal((await send("PUT", "?name=three.mp4", "another three"))[1].media, "three-2");
	assert.deepEqual(await ask({ do: "back", media: ["three"] }), { ok: true, back: ["three"] });
	assert.equal(await (await fetch(`${url}/three`)).text(), "three.mp4");
	assert.equal(await (await fetch(`${url}/three-2`)).text(), "another three");

	// Only the person clears them, and then nothing says any more that they could come back.
	await ask({ do: "take", media: ["one", "three"] });
	const old = new Date(Date.now() - 3600000);
	for (const name of ["one", "two", "three"]) await utimes(`${root}/my-files/media/${name}.mp4`, old, old);
	assert.equal(await clear(root, "my-files", outside), "one.mp4".length + "three.mp4".length);
	assert.deepEqual(outside.removed("my-files"), []);
	assert.deepEqual(await ask({ do: "back", media: ["one"] }), { ok: true, back: [] });
	assert.equal(await ids(), "two,three-2");
	assert.equal((await send("POST", "", '{"do":"take","media":"two"}'))[0], 422);
});

test("a file that the project has already is not kept again when the page asks for that", TIME, async (t) => {
	const { root, rooms, agents } = await start(t);
	await agents.tool("do", { ops: [{ do: "new", name: "My files" }] });
	const web = await serve(rooms, { also: [mediaHandler(agents)] });
	t.after(() => web.close());
	const send = async (more, body) => (await fetch(`${web.at}/media/my-files?${more}`, { method: "PUT", body })).json();
	const kept = async () => (await readdir(`${root}/my-files/media`)).sort();
	assert.equal((await send("name=take%201.mp4&once=1", "first")).media, "take-1");
	assert.deepEqual(await send("name=take%201.mp4&once=1", "first"), { ok: true, media: "take-1", same: true });
	assert.deepEqual(await kept(), ["take 1.mp4"]);
	// Other bytes of the same length are another file, and it is known under the name it came with.
	assert.equal((await send("name=take%201.mp4&once=1", "again")).name, "take 1 (2).mp4");
	assert.equal((await send("name=take%201.mp4&once=1", "again")).media, "take-1-2");
	// Under another name it is meant to be another one, and without the word all are kept.
	assert.equal((await send("name=take%202.mp4&once=1", "first")).name, "take 2.mp4");
	assert.equal((await send("name=take%202.mp4", "first")).name, "take 2 (2).mp4");
	assert.deepEqual(await kept(), ["take 1 (2).mp4", "take 1.mp4", "take 2 (2).mp4", "take 2.mp4"]);
});

test("a copy for a file that is not taken after all goes again", TIME, async (t) => {
	const { root, agents } = await start(t);
	await agents.tool("do", { ops: [{ do: "new", name: "My files" }] });
	assert.match(await one(agents, { do: "media.add", path: "take 1.mp4", copy: true, id: "no good" }), /^1 media\.add: "id" is letters/);
	// Never reached, as the one before it was refused.
	await agents.tool("do", { ops: [{ do: "media.rename", media: "none", name: "x" }, { do: "media.add", path: "logo.png", copy: true }] });
	assert.deepEqual(await readdir(`${root}/my-files/media`), []);
	assert.match(await one(agents, { do: "media.add", path: "logo.png", copy: true }), /^1 media\.add: ok media=logo /);
	assert.deepEqual(await readdir(`${root}/my-files/media`), ["logo.png"]);
});

test("two agents bring in files of one name at once: each gets an id of its own", TIME, async (t) => {
	const { at, agents, outside } = await start(t);
	await agents.tool("do", { ops: [{ do: "new", name: "My files" }] });
	const got = await Promise.all([
		one(agents, { do: "media.add", path: `${at.footage}/take 1.mp4` }, "first"),
		one(agents, { do: "media.add", path: `${at.more}/take 1.mp4` }, "second"),
	]);
	assert.deepEqual(got.map((text) => /media=(\S+)/.exec(text)?.[1]).sort(), ["take-1", "take-1-2"], got.join("\n"));
	assert.deepEqual(outside.kept("my-files", "media").files.map((file) => file.name).sort(), ["take 1 (2).mp4", "take 1.mp4"]);
});

test("a freeze gets its picture out of the video, also in a list that makes the clip", TIME, async (t) => {
	const { root, agents, files, outside } = await start(t);
	await agents.tool("do", { ops: [{ do: "new", name: "My files" }, { do: "media.add", path: "take 1.mp4" }, { do: "place", media: "take-1", duration: 10, from: 20, id: "take" }] });
	const bin = () => outside.kept("my-files", "media").files.map((file) => file.name);
	const got = await agents.tool("do", { ops: [{ do: "speed", clip: "take", rate: 2 }, { do: "freeze", clip: "take", at: 1.5 }] });
	assert.equal(got.ok, true, got.text);
	assert.deepEqual(bin(), ["take 1.mp4", "take 1 at 23 s.png"]);
	assert.equal(readFileSync(`${root}/my-files/media/take 1 at 23 s.png`, "utf8"), "take 1.mp4 23");
	const picture = outside.kept("my-files", "media").files[1];
	assert.deepEqual([picture.kind, picture.width, picture.height, picture.copied], ["image", 1920, 1080, true]);
	assert.match((await agents.tool("read")).text, new RegExp(`image 1\\.5-3\\.5 of ${picture.id}`));
	// In one step too. A freeze that is refused leaves no picture, and one outside the clip takes none.
	assert.equal((await agents.tool("do", { ops: [{ do: "freeze", clip: "take", at: 0.5, duration: 1 }], one: true })).ok, true);
	assert.equal(bin().length, 3);
	assert.match(await one(agents, { do: "freeze", clip: "take", at: 0.25, duration: -1 }), /has to be above 0/);
	await until(async () => (await files.copies("my-files")).length === 2, "the picture to go");
	assert.equal(bin().length, 3);
	assert.match(await one(agents, { do: "freeze", clip: "take", at: 99 }), /Send "at" between them/);
	assert.equal(bin().length, 3);
	// Of a clip that the same step puts in and cuts, at a word of captions it makes.
	const late = await agents.tool("do", {
		one: true,
		ops: [
			{ do: "place", media: "take-1", parts: [[50, 53]], id: "late" },
			{ do: "text.caption", timeline: true, words: [["easy", 9, 9.5]] },
			{ do: "split", clip: "late", at: 8.5 },
			{ do: "freeze", clip: "a5", at: "easy", duration: 1 },
		],
	});
	assert.equal(late.ok, true, late.text);
	assert.deepEqual(bin().slice(3), ["take 1 at 51 s.png"]);
	// A picture that is no file of the project is not believed: the real one is taken.
	assert.match(await one(agents, { do: "freeze", clip: "take", at: 0.25, duration: 1, image: "still" }), /^1 freeze: ok/);
	assert.doesNotMatch((await agents.tool("read")).text, / of still\b/);
	files.still = async () => false;
	assert.match(await one(agents, { do: "freeze", clip: "take", at: 0.25 }), /FFmpeg is not installed/);
	assert.deepEqual((await readdir(`${root}/my-files/media`)).length, 4);
});

test("a 3D model comes into the bin, and a message about it is told what is in it", TIME, async (t) => {
	const { at, agents } = await start(t);
	await writeFile(`${at.footage}/hero.glb`, glb({ scenes: [{ nodes: [0] }], nodes: [{ name: "Left Arm" }] }));
	await writeFile(`${at.footage}/broken.glb`, "words");
	await agents.tool("do", { ops: [{ do: "new", name: "My files" }] });
	assert.equal(await one(agents, { do: "media.add", path: "hero.glb" }), "1 media.add: ok media=hero name=hero.glb kind=model");
	assert.equal(await one(agents, { do: "media.add", path: "broken.glb" }), '1 media.add: "broken.glb" can\'t be read as a 3D model.');
	assert.equal(await one(agents, { do: "media.list" }), '1 media.list: ok files=1\nhero model "hero.glb"');
	assert.equal(await one(agents, { do: "place", media: "hero", duration: 4 }), '1 place: "hero" is a 3D model: model.add puts it on the timeline.');
	agents.wants.add("agent", "say: file, words", "a check");
	const { fields } = await agents.givenTo("my-files", "agent.say", { media: "hero", mood: "glad" });
	assert.deepEqual([fields.media, fields.mood, fields.file, fields.words], ["hero", "glad", { parts: ["Left_Arm"], animations: [] }, undefined]);
});

test("a copy that leaves the list is marked before: a server that ends in between leaves no file that nobody knows", TIME, async (t) => {
	const { root, at, agents, outside } = await start(t);
	await agents.tool("do", { ops: [{ do: "new", name: "Leaves" }, { do: "media.add", path: `${at.more}/take 1.mp4`, copy: true }] });
	const folder = `${root}/leaves/media`;
	assert.deepEqual(readdirSync(folder), ["take 1.mp4"]);
	let then = null;
	outside.hears.push((project, pack) => void (pack === "media" && (then ??= readdirSync(folder))));
	const [{ id }] = outside.kept("leaves", "media").files;
	assert.match(await one(agents, { do: "media.remove", media: id }), /^1 media\.remove: ok/);
	assert.equal(then.filter((name) => /^\.coming-.*-take 1\.mp4\.part$/.test(name)).length, 1, `a mark among ${then}`);
	for (let i = 0; i < 100 && readdirSync(folder).length; i += 1) await new Promise((done) => setTimeout(done, 20));
	assert.deepEqual(readdirSync(folder), []);

	// A list that can't be written, as on a full disk, leaves no mark and the file where it is.
	await agents.tool("do", { ops: [{ do: "media.add", path: `${at.more}/take 1.mp4`, copy: true }] });
	const { setKept } = outside;
	outside.setKept = () => {
		throw Object.assign(Error("no space"), { code: "ENOSPC" });
	};
	await agents.tool("do", { ops: [{ do: "media.remove", media: id }] }).catch(() => {});
	outside.setKept = setKept;
	assert.deepEqual(readdirSync(folder), ["take 1.mp4"]);
	assert.match(await one(agents, { do: "media.remove", media: id }), /^1 media\.remove: ok/);
	for (let i = 0; i < 100 && readdirSync(folder).length; i += 1) await new Promise((done) => setTimeout(done, 20));

	// Its words are still there when the server ends right then: another file of that name has none of them.
	outside.setWords("leaves", id, [{ text: "old", start: 0, end: 1 }]);
	outside.setLoud("leaves", id, { rows: [1] });
	assert.match(await one(agents, { do: "media.add", path: `${at.more}/take 1.mp4`, copy: true }), /: ok media=/);
	assert.equal(outside.kept("leaves", "media").files[0].id, id);
	assert.deepEqual([outside.words("leaves", id), outside.loud("leaves", id)], [null, null]);
});

test("a file of colours comes into the bin, and is put on no track", TIME, async (t) => {
	const { at, agents } = await start(t);
	await agents.tool("do", { ops: [{ do: "new", name: "Colours" }] });
	await writeFile(`${at.footage}/warm.cube`, `TITLE "warm"\nLUT_3D_SIZE 2\n${"0 0 0\n".repeat(8)}`);
	await writeFile(`${at.footage}/bad.cube`, "colours, somehow");
	assert.equal(await one(agents, { do: "media.add", path: "warm.cube" }), "1 media.add: ok media=warm name=warm.cube kind=lut");
	assert.match(await one(agents, { do: "media.add", path: "bad.cube" }), /"bad\.cube" can't be read as a file of colors\./);
	assert.match(await one(agents, { do: "place", media: "warm", duration: 2 }), /"warm" is a file of colors: looks\.lut puts it on a clip\./);
	// It stays while a clip wears it.
	await agents.tool("do", { ops: [{ do: "media.add", path: "take 1.mp4" }, { do: "place", media: "take-1", duration: 10, id: "worn" }] });
	assert.match(await one(agents, { do: "looks.lut", clip: "worn", media: "warm", strength: 60 }), /^1 looks\.lut: ok/);
	assert.match(await one(agents, { do: "media.remove", media: "warm" }), /The file "warm" is played by worn\./);
	assert.match(await one(agents, { do: "media.list" }), /warm lut/);
});

test("a font comes into the bin with its family, and the page and the texts are told of it", TIME, async (t) => {
	const { rooms, at, agents } = await start(t);
	await agents.tool("do", { ops: [{ do: "new", name: "Fonts" }] });
	const own = readFileSync(new URL("../../web/fonts/anton-400-latin.woff2", import.meta.url));
	await writeFile(`${at.footage}/tall.woff2`, own);
	await writeFile(`${at.footage}/tall 2.woff2`, own);
	await writeFile(`${at.footage}/x.ttf`, "letters, somehow");
	assert.equal(await one(agents, { do: "media.add", path: "x.ttf" }), '1 media.add: "x.ttf" can\'t be read as a font: it is no font.');
	assert.match(await one(agents, { do: "media.add", path: "tall.woff2" }), /^1 media\.add: ok media=tall name=tall\.woff2 kind=font family=Anton weight=400/);
	assert.match(await one(agents, { do: "media.add", path: "tall 2.woff2" }), /media=tall-2 /);
	assert.match(await one(agents, { do: "place", media: "tall", duration: 2 }), /"tall" is a font: text\.style puts a text in it, as \{"font":"Anton"\}\./);
	// Each family once, for whoever asks.
	agents.wants.add("agent", "say: fonts", "a check");
	const { fields } = await agents.givenTo("fonts", "agent.say", {});
	assert.deepEqual(fields.fonts, ["Anton"]);
	const web = await serve(rooms, { also: [mediaHandler(agents)] });
	t.after(() => web.close());
	const { files } = await (await fetch(`${web.at}/media/fonts`)).json();
	const { family, weight, italic } = files.find(({ id }) => id === "tall");
	assert.deepEqual([family, weight, italic ?? false], ["Anton", 400, false]);
	const got = await fetch(`${web.at}/media/fonts/tall`);
	assert.equal(got.headers.get("content-type"), "font/woff2");
	assert.deepEqual(Buffer.from(await got.arrayBuffer()), own);
	// A text in that family holds the file.
	await agents.tool("do", { ops: [{ do: "text.add", text: "High up", id: "sign", font: "Anton" }] });
	assert.match(await one(agents, { do: "media.remove", media: "tall" }), /"tall" is the font of sign\./);
});

test("a page gets what a message needs, and does it at its own seat", TIME, async (t) => {
	const { rooms, agents, outside } = await start(t);
	await agents.tool("do", { ops: [{ do: "new", name: "My files" }, { do: "media.add", path: "take 1.mp4" }, { do: "place", media: "take-1", duration: 10, id: "take" }] });
	const tab = makeSeat(rooms, "my-files", "tab-1", { mode: "strict" });
	await soon(tab.join(), "the page to join");
	const web = await serve(rooms, { also: [givenHandler(agents)] });
	t.after(async () => {
		tab.leave();
		await web.close();
	});
	const ask = async (body, project = "my-files") => {
		const got = await fetch(`${web.at}/given/${project}`, { method: "POST", body: JSON.stringify(body) });
		return [got.status, await got.json()];
	};
	const none = await ask({ do: "text.caption", clip: "take" });
	assert.deepEqual([none[0], none[1].kind], [422, "call"]);
	assert.match(none[1].why, /^The file "take-1" has no words yet\./);
	const words = [{ text: "It", start: 1, end: 1.2 }, { text: "works.", start: 1.2, end: 1.8 }];
	outside.setWords("my-files", "take-1", words);
	const [status, given] = await ask({ do: "text.caption", clip: "take" });
	assert.deepEqual([status, given], [200, { ok: true, fields: { clip: "take", library: {}, fonts: [], words } }]);
	const made = tab.message("text.caption", given.fields);
	assert.equal(made.ok, true, made.why);
	await soon(tab.settled(), "the captions");
	// It is the person's step: their undo takes it back.
	assert.ok(tab.undo().seq > 0);
	// A clip that is named as a voice gives its words too, and may have none.
	agents.wants.add("agent", "say: words, library", "a check");
	assert.deepEqual((await ask({ do: "agent.say", clip: "other", voice: "take" }))[1].fields.words, words);
	assert.equal((await ask({ do: "agent.say", clip: "other", voice: "no-such" }))[1].fields.words, undefined);
	// What is kept for the person is stored only where the package asked for it, and never forged with a call.
	assert.deepEqual((await ask({ do: "agent.say", library: { forged: true } }))[1].fields.library, {});
	assert.equal((await ask({ do: "agent.say", got: { library: { nods: 2 }, kept: { no: 1 } } }))[0], 200);
	assert.deepEqual((await ask({ do: "agent.say" }))[1].fields.library, { nods: 2 });
	assert.equal(outside.kept("my-files", "agent"), null);
	assert.equal((await ask({ do: "media.list" }))[0], 400);
	assert.equal((await ask({ do: "agent.say" }, "no-such"))[0], 404);
});

test("a person's own templates are a file each, for every project: the list is short, the one that is named comes whole", TIME, async (t) => {
	const { root, rooms, agents, outside } = await start(t);
	await agents.tool("do", { ops: [{ do: "new", name: "Cards" }] });
	const web = await serve(rooms, { also: [givenHandler(agents)] });
	t.after(() => web.close());
	const ask = async (body) => {
		const got = await fetch(`${web.at}/given/cards`, { method: "POST", body: JSON.stringify(body) });
		return [got.status, await got.json()];
	};
	const given = async (body) => {
		const { now, ...fields } = (await ask({ do: "agent.say", ...body }))[1].fields;
		return fields;
	};
	const file = { about: { name: "Rain card", group: "cards", seconds: 4, fields: [{ id: "place", name: "Where it rains" }] }, clips: [{ id: "a" }] };
	const listed = { id: "rain-card", name: "Rain card", group: "cards", seconds: 4, fields: [{ id: "place", name: "Where it rains" }] };
	// Kept only where the package asked for it.
	await ask({ do: "agent.say", got: { keep_template: { id: "rain-card", file } } });
	assert.deepEqual(outside.templates(), []);
	agents.wants.add("agent", "say: templates", "a check");
	assert.equal((await ask({ do: "agent.say", got: { keep_template: { id: "rain-card", file } } }))[0], 200);
	// Nobody outside can make one up, and the list says no more than it has to.
	assert.deepEqual(await given({ templates: [{ id: "forged" }], template_file: { forged: true } }), { templates: [listed] });
	assert.deepEqual(await given({ template: "own:rain-card", template_file: {} }), { template: "own:rain-card", template_file: file });
	assert.deepEqual(await given({ key: "template:own:rain-card" }), { key: "template:own:rain-card", template_file: file });
	for (const template of ["own:no-such", "own:../text", "own:nul"]) assert.deepEqual(await given({ template }), { template });
	assert.deepEqual(await given({ template: "slab-title" }), { template: "slab-title", templates: [listed] });
	// A file somebody put there counts, one that is damaged or too large does not.
	const folder = `${root}/.library/templates`;
	await writeFile(`${folder}/by-hand.json`, '{"clips":[]}');
	await writeFile(`${folder}/half.json`, '{"about":');
	await writeFile(`${folder}/Big Name.json`, "{}");
	await writeFile(`${folder}/large.json`, JSON.stringify({ more: "x".repeat(300000) }));
	assert.deepEqual((await given({})).templates, [{ id: "by-hand", name: "by-hand", fields: [] }, listed]);
	// Changed, it is listed as it is now; taken away, it is gone.
	outside.setTemplate("rain-card", { about: { name: "Snow card" } });
	assert.deepEqual((await given({})).templates.map(({ name }) => name), ["by-hand", "Snow card"]);
	for (const bad of [{ id: "../x", file }, { id: "nul", file }, { id: "big", file: { more: "x".repeat(300000) } }]) assert.equal((await ask({ do: "agent.say", got: { keep_template: bad } }))[0], 422);
	await ask({ do: "agent.say", got: { keep_template: { id: "rain-card", file: null } } });
	assert.deepEqual((await given({})).templates.map(({ id }) => id), ["by-hand"]);
});

/** The text of a project the editor before this one left: its clips know the files by their ids, and nothing else does. */
function oldProject() {
	const clip = (id, type, mediaId, name, more) => ({ id, type, mediaId, name, startTime: 0, duration: 240000, trimStart: 0, trimEnd: 0, params: {}, ...more });
	const track = (id, type, elements) => ({ id, name: id, type, hidden: false, muted: false, elements });
	const project = JSON.parse(emptyProject({ id: "old", name: "Old film", width: 1920, height: 1080, now: "2025-01-02T03:04:05.000Z" }));
	project.madeBy = "a field nobody knows";
	const { tracks } = project.scenes[0];
	tracks.main.elements = [clip("a", "video", "5f1c", "Trip.mp4", { sourceDuration: 7500000 }), clip("b", "video", "5f1c", "Trip.mp4", { startTime: 240000, trimStart: 240000, sourceDuration: 7500000 })];
	tracks.overlay = [track("things", "video", [clip("robot", "image", "3f2a", "robot.glb")]), track("later", "hologram", [clip("beam", "hologram", undefined, "Beam", { power: 9 })])];
	tracks.audio = [track("sound", "audio", [clip("talk", "audio", "77aa", "talk.wav", { sourceType: "upload" })])];
	return JSON.stringify(project, null, 1);
}

test("an old project: looking at it changes nothing, its files are named and come back under their ids", TIME, async (t) => {
	const { root, at, rooms, agents } = await start(t);
	const text = oldProject();
	await newProject(root, "old", text);
	const all = async () => (await readdir(`${root}/old`, { recursive: true })).filter((name) => !name.startsWith("lock")).sort();
	const before = await all();
	const missing = [
		'3f2a image "robot.glb" MISSING, played by robot',
		'5f1c video 62.5s "Trip.mp4" MISSING, played by a, b',
		'77aa audio "talk.wav" MISSING, played by talk',
		"The project came without its files. Bring each one back under its id with media.found, and its \"path\" when it is not found by its name.",
	];
	const listed = await one(agents, { do: "media.list" });
	assert.ok(listed.startsWith(`1 media.list: ok files=0 missing=3\n${missing.join("\n")}\nIn the folders the person opened`), listed);
	assert.match((await agents.tool("read")).text, /a video 0-2 of 5f1c/);
	assert.match(await one(agents, { do: "export.check" }), /ok findings=3\n.*The file "robot\.glb" is missing: /);
	// A name alone says nothing, and neither does a file that is not there or not in an opened folder.
	await writeFile(`${at.more}/robot.glb`, glb({ scenes: [{ nodes: [0] }], nodes: [{ name: "Head" }] }));
	assert.match(await one(agents, { do: "media.found", media: "3f2a" }), /^1 media\.found: Nothing is kept that tells "robot\.glb" from another file of that name\. Found: .*\/robot\.glb\. Send the right one as "path"\.$/);
	assert.match(await one(agents, { do: "media.found", media: "5f1c" }), /^1 media\.found: "Trip\.mp4" is not in the opened folders\./);
	// A page hears of the same file what it needs to ask the person, or that none of them fits.
	const asked = await agents.foundFor("old", { media: "3f2a" });
	assert.deepEqual([asked.was, asked.may.map(({ kind, over }) => [kind, over])], [{ kind: "image", duration: undefined, width: undefined, height: undefined, bytes: undefined }, [["model", undefined]]]);
	await writeFile(`${at.more}/talk.wav`, "no sound of which a length is known");
	assert.deepEqual([(await agents.foundFor("old", { media: "77aa" })).may, (await agents.foundFor("old", { media: "77aa" })).unfit], [[], true]);
	await rm(`${at.more}/talk.wav`);
	await agents.tool("check");
	await agents.close();
	await rooms.close();
	assert.equal(await fileText(root, "old"), text, "the file is as it was, to the letter");
	assert.deepEqual(await all(), before);
});

test("files that the list lost with an older copy are taken up again under the ids of their clips, and none of them is loose", TIME, async (t) => {
	const { root, rooms, agents, outside } = await start(t);
	await newProject(root, "old", oldProject());
	const folder = `${root}/old/media`;
	await mkdir(folder);
	// Loose before the copy was written, and that is no news.
	await writeFile(`${folder}/long ago.png`, "picture");
	await sleep(2600);
	outside.setKept("old", "media", { files: [] });
	await writeFile(`${folder}/Trip.mp4`, "the trip");
	await writeFile(`${folder}/robot (2).glb`, glb({ scenes: [{ nodes: [0] }], nodes: [{ name: "Head" }] }));
	await writeFile(`${folder}/new.png`, "picture");
	await writeFile(`${folder}/odd.txt`, "words");
	// The list had all of them, and is zeros now.
	await writeFile(`${root}/old/kept/media.json`, Buffer.alloc(300));
	const tab = makeSeat(rooms, "old", "tab-1");
	await soon(tab.join(), "the tab to join");
	await soon(agents.takeUp("old"), "the files to be taken up");
	const files = outside.kept("old", "media").files;
	assert.deepEqual(files.map(({ name }) => name).sort(), ["Trip.mp4", "new.png", "robot (2).glb"]);
	assert.deepEqual(files.filter(({ id }) => ["5f1c", "3f2a"].includes(id)).map(({ id, name }) => `${id} ${name}`).sort(), ["3f2a robot (2).glb", "5f1c Trip.mp4"]);
	assert.ok(files.every(({ copied }) => copied === true));
	await until(() => tab.tells.some(({ kind }) => kind === "note"), "the tab to be told");
	assert.equal(tab.tells.find(({ kind }) => kind === "note").why, "The list of this project's files was damaged. These are in it again: Trip.mp4, new.png, robot (2).glb. These could not be read and stay in the project's folder: odd.txt.");
	// Once. And what could not be read is not thrown away as a loose file, however old it is.
	assert.equal(agents.takeUp("old"), null);
	const hourAgo = new Date(Date.now() - 3600_000);
	await utimes(`${folder}/odd.txt`, hourAgo, hourAgo);
	assert.equal(await clear(root, "old", outside), 0);
	assert.ok(existsSync(`${folder}/odd.txt`));
	tab.leave();
});

test("without any list that can be read all files of the project's folder come back", TIME, async (t) => {
	const { root, agents, outside } = await start(t);
	await newProject(root, "old", oldProject());
	await mkdir(`${root}/old/media`);
	await mkdir(`${root}/old/kept`);
	// The clip is called "Trip.mp4": only its length tells.
	await writeFile(`${root}/old/media/from the phone.mp4`, "the trip");
	await writeFile(`${root}/old/kept/media.json`, '{"files":[{"id":');
	await soon(agents.takeUp("old"), "the files to be taken up");
	assert.deepEqual(outside.kept("old", "media").files.map(({ id, name }) => `${id} ${name}`), ["5f1c from the phone.mp4"]);
});

test("the files of an old project come back, and the first edit keeps the project as it was", TIME, async (t) => {
	const { root, at, agents, outside } = await start(t);
	await newProject(root, "old", oldProject());
	await writeFile(`${at.more}/robot.glb`, glb({ scenes: [{ nodes: [0] }], nodes: [{ name: "Head" }] }));
	await writeFile(`${at.more}/Trip.mp4`, "the trip");
	assert.equal(await one(agents, { do: "media.found", media: "5f1c" }), "1 media.found: ok media=5f1c name=Trip.mp4");
	assert.match(await one(agents, { do: "media.found", media: "3f2a", path: `${at.more}/Trip.mp4` }), /The file there is video, and the clips that play "3f2a" need image\./);
	assert.equal(await one(agents, { do: "media.found", media: "3f2a", path: `${at.more}/robot.glb` }), "1 media.found: ok media=3f2a name=robot.glb");
	assert.equal(await one(agents, { do: "media.found", media: "77aa", path: "voice.wav", duration: 3 }), "1 media.found: ok media=77aa name=voice.wav");
	assert.equal(await one(agents, { do: "media.list" }), '1 media.list: ok files=3\n5f1c video 62.5s 1920x1080 30fps 2 audio tracks "Trip.mp4"\n3f2a model "robot.glb"\n77aa audio 3s "voice.wav"');
	assert.equal(outside.kept("old", "media").files[0].path, `${at.more}/Trip.mp4`);
	assert.equal(await fileText(root, "old"), oldProject(), "bringing files back is no edit");
	// The first edit. What nobody here knows stays, and the version before it is the old project.
	assert.equal(await one(agents, { do: "split", clip: "a", at: 1 }), "1 split: ok left=a right=a1");
	assert.match(await one(agents, { do: "review.versions" }), /ok versions=1/);
	assert.match(await one(agents, { do: "review.restore", version: "v1", over: true }), /^1 review\.restore: ok/);
	const now = JSON.parse((await agents.versions.text("old", "v1")).toString());
	assert.equal(now.madeBy, "a field nobody knows");
	assert.equal(now.scenes[0].tracks.overlay[1].elements[0].power, 9);
	assert.doesNotMatch((await agents.tool("read")).text, /\ba1\b/);
	// Longer than what the clips play is enough, shorter is not.
	const bin = outside.kept("old", "media");
	outside.setKept("old", "media", { files: bin.files.map(({ id, name, kind }) => ({ id, name, kind, path: `${at.footage}/away/${name}` })) });
	assert.match(await one(agents, { do: "media.found", media: "5f1c" }), /Nothing is kept that tells "Trip\.mp4" from another file/);
	assert.match(await one(agents, { do: "media.found", media: "5f1c", path: `${at.more}/Trip.mp4`, duration: 3 }), /The file there is 3 s long, and the clip "b" plays it up to 4 s: another recording\./);
	assert.equal(await one(agents, { do: "media.found", media: "5f1c", path: `${at.more}/Trip.mp4` }), "1 media.found: ok media=5f1c name=Trip.mp4");
});

test("newer files from a folder take the place of the old ones", TIME, async (t) => {
	const { at, agents, outside, files } = await start(t);
	const renew = (more = {}) => one(agents, { do: "media.renew", path: "renders", ...more });
	const bin = () => outside.kept("renew", "media").files;
	const of = (id) => bin().find((file) => file.id === id);
	await agents.tool("do", { ops: [{ do: "new", name: "Renew" }, { do: "media.add", path: `${at.footage}/take 1.mp4` }, { do: "place", media: "take-1", duration: 10, id: "clip" }, { do: "media.add", path: `${at.footage}/logo.png`, copy: true }] });
	const old = of("logo").path;
	assert.match(await renew(), /There is no folder "renders"/);
	assert.match(await renew({ path: `${at.closed}` }), /is outside the folders/);
	assert.match(await renew({ path: `${at.footage}/logo.png` }), /is a file/);

	await mkdir(`${at.more}/renders/in/a`, { recursive: true });
	await writeFile(`${at.more}/renders/Take 1.mp4`, "newer");
	await writeFile(`${at.more}/renders/in/logo.png`, "picture");
	await writeFile(`${at.more}/renders/in/intro.png`, "one");
	await writeFile(`${at.more}/renders/words.txt`, "no media");
	outside.setWords("renew", "take-1", [{ text: "old", start: 0, end: 1 }]);
	// Looking changes nothing, not even on the disk.
	const copies = await files.copies("renew");
	assert.match(await renew({ check: true }), /would renew take 1\.mp4 \(1 clip\)\nthe same: 1\nnew, not in the project: in\/intro\.png/);
	assert.equal(of("take-1").path, `${at.footage}/take 1.mp4`);
	assert.match(await renew({ only: ["logo"] }), /Nothing changes\.\nthe same: 1\nnot in "only", so left as they are: 1/);
	assert.match(await renew(), /renewed take 1\.mp4 \(1 clip\)/);
	assert.equal(of("take-1").path, `${at.more}/renders/Take 1.mp4`);
	assert.equal(outside.words("renew", "take-1") ?? null, null, "what was heard in the old one is not known of the newer");
	assert.deepEqual(await files.copies("renew"), copies);
	assert.match(await renew(), /Nothing changes\.\nthe same: 2/);

	// The old one was a copy: so is the newer, and the old copy goes.
	await writeFile(`${at.more}/renders/in/logo.png`, "another picture");
	assert.match(await renew(), /renewed logo\.png/);
	assert.notEqual(of("logo").path, old);
	assert.equal(await readFile(of("logo").path, "utf8"), "another picture");
	assert.ok(of("logo").copied);
	// The answer does not wait for the old one to be gone from the disk.
	for (let i = 0; i < 60 && (await files.copies("renew")).length > 1; i++) await new Promise((done) => setTimeout(done, 50));
	assert.deepEqual(await files.copies("renew"), [of("logo").path.split("/").at(-1)]);

	// What came before a refusal stays done, as the answer says: the bin and the copies too.
	await writeFile(`${at.more}/renders/in/logo.png`, "not this time");
	const stopped = await agents.tool("do", { one: true, ops: [{ do: "media.renew", path: "renders" }, { do: "media.remove", media: "nothing" }] });
	assert.equal(stopped.ok, false);
	assert.equal(stopped.done, 1);
	assert.equal(await readFile(of("logo").path, "utf8"), "not this time");
	for (let i = 0; i < 60 && (await files.copies("renew")).length > 1; i++) await new Promise((done) => setTimeout(done, 50));
	assert.deepEqual(await files.copies("renew"), [of("logo").path.split("/").at(-1)]);
	await writeFile(`${at.more}/renders/in/logo.png`, "another picture");
	assert.match(await renew(), /renewed logo\.png/);

	// Taken out and brought in again with its words in one step: the words are those of the new one, also when something after it is refused.
	const again = (text, ...more) => agents.tool("do", { one: true, ops: [{ do: "media.remove", media: "note" }, { do: "media.add", path: `${at.more}/note.wav`, duration: 2 }, { do: "media.words", media: "note", words: [[text, 0, 0.5]] }, ...more] });
	const said = () => outside.words("renew", "note").map((word) => word.text ?? word[0]);
	await writeFile(`${at.more}/note.wav`, "sound");
	await agents.tool("do", { ops: [{ do: "media.add", path: `${at.more}/note.wav`, duration: 2 }, { do: "media.words", media: "note", words: [["first", 0, 0.5]] }] });
	assert.deepEqual(said(), ["first"]);
	assert.equal((await again("second", { do: "media.remove", media: "nothing" })).ok, false);
	assert.deepEqual(said(), ["second"]);
	assert.ok((await again("third")).ok);
	assert.deepEqual(said(), ["third"]);
	await agents.tool("do", { one: true, ops: [{ do: "media.remove", media: "note" }] });

	// Two of one name: the folder tells which is meant, and nothing is guessed when it doesn't.
	await writeFile(`${at.more}/renders/in/a/logo.png`, "a third");
	assert.match(await renew(), /Nothing changes\.\nthe same: 1\nnew, not in the project: in\/intro\.png\nunsure, more than one has this name: in\/a\/logo\.png, in\/logo\.png/);
	await mkdir(`${at.footage}/a`);
	await writeFile(`${at.footage}/a/intro.png`, "old");
	await writeFile(`${at.more}/renders/in/a/intro.png`, "new");
	await agents.tool("do", { ops: [{ do: "media.add", path: `${at.footage}/a/intro.png` }] });
	assert.match(await renew(), /renewed intro\.png/);
	assert.equal(of("intro").path, `${at.more}/renders/in/a/intro.png`);

	// Too much to look through.
	await mkdir(`${at.more}/deep/${"d/".repeat(9)}`, { recursive: true });
	assert.match(await renew({ path: "deep" }), /more than 8 folders deep/);
});

test("a project of a version that can't be read is told so, and its file stays", TIME, async (t) => {
	const { root, agents } = await start(t);
	for (const [version, why] of [[12, /older version of the editor/], [99, /newer version of the editor/]]) {
		const text = oldProject().replace(/"version": 31/, `"version": ${version}`);
		await newProject(root, `v${version}`, text);
		assert.match((await agents.tool("read", { project: `v${version}` })).why, why);
		assert.equal(await fileText(root, `v${version}`), text);
	}
});
