// Projects of the editor before this one, copied into this one (takeover.js, app/takeover.js), on made-up folders:
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/takeover.test.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { test } from "node:test";
import { run } from "../../app/takeover.js";
import { named, unpacked } from "../bundle.js";
import { renameSoon } from "../disk.js";
import { briefIn, calledByFile, differences, examine, fontsIn, projectsIn, said, scriptIn, takeOver, timeOf } from "../takeover.js";
import { smallWebp } from "./pictures.mjs";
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

test("clips are called by their files, as the other editor shows them", () => {
	const clip = (name, more = {}) => ({ name, mediaId: "m1", startTime: 0, ...more });
	const project = { scenes: [{ tracks: { main: { elements: [clip("a"), clip("a (slide-left)", { transitionOf: "x" }), clip("Face"), clip("b", { mediaId: "gone" }), { name: "title", startTime: 0 }] } } }] };
	const { text, count } = calledByFile(new TextEncoder().encode(JSON.stringify(project)), new Map([["m1", "harbour walk"]]));
	assert.deepEqual([JSON.parse(new TextDecoder().decode(text)).scenes[0].tracks.main.elements.map(({ name }) => name), count], [["harbour walk", "harbour walk (slide-left)", "Face", "b", "title"], 2]);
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
	assert.match(said(one).join("\n"), /1 file\(s\), 0\.0 MB, 1 with their words\n {2}1 clip\(s\) are called by their file, as they were shown there\n {2}stays there only: 2 earlier versions\n {2}nothing is lost or changed/);
	assert.deepEqual(await readdir(root), [], "a look writes nothing");
	await takeOver(one, { root, facts });
	assert.deepEqual(await readdir(root), [id]);
	const [film] = JSON.parse(await readFile(`${root}/${id}/kept/media.json`, "utf8")).files;
	assert.deepEqual([film.name, film.words], ["My film_ part 1.mp4", 1]);
	assert.deepEqual(JSON.parse(await readFile(`${root}/${id}/words/${file}.json`, "utf8")), [{ text: "Good evening", start: 0.5, end: 0.9 }]);
	assert.deepEqual([film.id, film.copied, film.duration, film.path.startsWith(`${root}/${id}/media/`)], [file, true, 12, true], JSON.stringify(film));
	assert.equal((await stat(film.path)).ino, (await stat(one.files[0].path)).ino, "one file with two names");
	// Its clip is called by its file, as there. Nothing else is another.
	const [was, now] = [JSON.parse(await readFile(`${data}/projects/${id}/project.json`, "utf8")), JSON.parse(await fileText(root, id))];
	assert.deepEqual(differences(was, now), [{ at: "scenes[0].tracks.main.elements[0].name", was: '"one"', now: '"My film: part 1"' }]);
	assert.deepEqual(await everything(data), before);
	await assert.rejects(takeOver(one, { root, facts }), /is here already/);
	assert.equal((await examine({ data, id, root, makeHost })).here, "same");
	await writeFile(`${data}/projects/${id}/project.json`, before[`${data}/projects/${id}/project.json`][0].replace("A day", "Another day"));
	const changed = await examine({ data, id, root, makeHost });
	assert.equal(changed.here, "changed");
	// It can come as a second one, which says so in its name. The first is not touched, and then all is here.
	const first = await everything(`${root}/${id}`);
	await assert.rejects(takeOver(changed, { root, facts }), /is here already/);
	const second = await takeOver(changed, { root, facts, again: true });
	assert.deepEqual([second.id, second.name], [`${id}-again`, `Another day: "one" (${timeOf(changed.changed)})`]);
	assert.equal(JSON.parse(await fileText(root, second.id)).metadata.name, second.name);
	assert.deepEqual(await everything(`${root}/${id}`), first);
	const all = await examine({ data, id, root, makeHost });
	assert.equal(all.here, "same");
	await assert.rejects(takeOver(all, { root, facts, again: true }), /is here already/);
});

test("of many projects those that are here already are told apart from those that changed since", TIME, async (t) => {
	const { data, id } = await present(t);
	const own = (await tempRoot(t)).replaceAll("\\", "/");
	const text = await readFile(`${data}/projects/${id}/project.json`, "utf8");
	const more = [1, 2, 3, 4, 5, 6].map((n) => `film-${n}`);
	for (const one of more) {
		await mkdir(`${data}/projects/${one}`);
		await writeFile(`${data}/projects/${one}/project.json`, text.replace('A day: \\"one\\"', one));
	}
	const asked = async (given) => {
		const lines = [];
		const count = await run({ from: data, data: own, ids: more, makeHost, say: (line) => lines.push(line), ...given });
		return [count, lines.join("\n")];
	};
	const [first] = await asked({ write: true });
	assert.deepEqual([first.done, first.failed, first.here], [6, 0, 0]);
	await writeFile(`${data}/projects/film-3/project.json`, text.replace('A day: \\"one\\"', "film-3 longer"));
	for (const given of [{}, { ids: [], all: true, write: true }]) {
		const [count, said] = await asked(given);
		assert.equal(count.here, 6, said);
		assert.match(said, /Here already, and not changed there since: film-1 \(film-1\), film-2/);
		assert.match(said, /CHANGED THERE since it was copied, and here as it was before: film-3 longer \(film-3\)\. --again/);
		assert.doesNotMatch(said, /Nothing is lost or changed in .*film-3/);
	}
	// One that can't come, and what is left of a copy that was cut off, are not taken for one that is here.
	const broken = `${data}/projects/film-4/project.json`;
	const whole = await readFile(broken, "utf8");
	await writeFile(broken, "{ half");
	await mkdir(`${own}/projects/.opened-x`);
	await writeFile(`${own}/projects/.opened-x/owner.json`, JSON.stringify({ from: { what: "copy", of: "film-3", sum: createHash("sha256").update(await readFile(`${data}/projects/film-3/project.json`)).digest("hex") } }));
	const [again, told] = await asked({ ids: [], all: true, again: true, write: true });
	assert.equal(again.done, 1, told);
	assert.match(told, /CAN'T COME OVER: its file is damaged/);
	assert.doesNotMatch(told, /CHANGED THERE/);
	await writeFile(broken, whole);
	const [last, said] = await asked({ write: false });
	assert.deepEqual([last.here, last.failed], [6, 0], said);
	assert.doesNotMatch(said, /CHANGED THERE/);
});

test("its script and its brief come along", TIME, async (t) => {
	const { data, id } = await present(t);
	const [root, work] = [await tempRoot(t), await tempRoot(t)].map((one) => one.replaceAll("\\", "/"));
	assert.equal(await scriptIn(data, id, [work]), null);
	await mkdir(`${work}/scripts`, { recursive: true });
	await writeFile(`${work}/scripts/${id}.md`, "A01. Hello there");
	await writeFile(`${work}/scripts/${id}.txt`, "A01. What the person sees");
	assert.equal(await scriptIn(data, id, [work]), "A01. What the person sees");
	await rm(`${work}/scripts/${id}.txt`);
	assert.equal(await briefIn(data, id, [work]), null);
	await mkdir(`${work}/briefs`, { recursive: true });
	await writeFile(`${work}/briefs/${id}.json`, JSON.stringify({ goal: "Part 3", sources: [{ id: "a1", kind: "link", value: "https://example.com", by: "agent", addedAt: "2025-03-04T05:06:07.000Z" }, { kind: "picture", value: "x" }], updatedAt: "2025-03-05T00:00:00.000Z" }));
	const one = await examine({ data, id, root, makeHost, script: await scriptIn(data, id, [work]), brief: await briefIn(data, id, [work]) });
	assert.match(said(one).join("\n"), /, its script, its brief/);
	await takeOver(one, { root, facts });
	assert.deepEqual(JSON.parse(await readFile(`${root}/${id}/kept/script.json`, "utf8")), { text: "A01. Hello there" });
	assert.deepEqual(JSON.parse(await readFile(`${root}/${id}/kept/brief.json`, "utf8")), { goal: "Part 3", sources: [{ id: "a1", kind: "link", value: "https://example.com", by: "agent", added: Date.parse("2025-03-04T05:06:07.000Z") }], updated: Date.parse("2025-03-05T00:00:00.000Z") });
});

test("a voice that was recorded to a script goes on here: its lines are said, and one can be said again", TIME, async (t) => {
	const { data, id } = await present(t, (project) => {
		const line = (i, from, long, more = {}) => ({ id: `v${i}`, name: `Voice ${i} · A0${i}`, type: "audio", mediaId: `voice-${i}`, startTime: from * 120000, duration: long * 120000, trimStart: 0, trimEnd: 0, sourceType: "upload", sourceDuration: long * 120000, params: { volume: 0, muted: false }, ...more });
		// The second one was made shorter at its end, and the song is nobody's voice.
		project.scenes[0].tracks.audio = [
			{ id: "voices", name: "Audio", type: "audio", muted: false, elements: [line(1, 0, 1.5), line(2, 1.5, 2, { sourceDuration: 300000, trimEnd: 60000 }), line(3, 3.5, 1.25)] },
			{ id: "songs", name: "Audio", type: "audio", muted: false, elements: [line(4, 0, 4, { name: "song" })] },
			// Called like a recording, but a file somebody had; and a recording at twice its speed, whose clip does not say how long it is.
			{ id: "others", name: "Audio", type: "audio", muted: false, elements: [line(5, 0, 4), line(6, 20, 2, { sourceDuration: undefined, retime: { rate: 2 } })] },
		];
	});
	for (const [i, name, duration] of [[1, "Voice 1 · A01.wav", 1.5], [2, "Voice 2 · A02.wav", 2.5], [3, "Voice 3 · A03.wav", 1.25], [4, "song.wav", 4], [5, "Voice 001.m4a", 4], [6, "Voice 6 · A04.wav", 4]]) {
		const disk = `voice-${i}${name.slice(name.lastIndexOf("."))}`;
		await writeFile(`${data}/projects/${id}/media/${disk}`, "tone");
		await writeFile(`${data}/projects/${id}/media/_metadata/voice-${i}.json`, JSON.stringify({ id: `voice-${i}`, fileName: name, diskFile: disk, name, type: "audio", size: 4, duration }));
	}
	const root = await tempRoot(t);
	const one = await examine({ data, id, root, makeHost, script: "A01. One.\nA02. Two.\nA03. Three.\nA04. Four." });
	assert.deepEqual([one.refused, one.missing, one.changes], [null, [], []], said(one).join("\n"));
	await takeOver(one, { root, facts });
	assert.match(JSON.parse(await readFile(`${root}/${id}/kept/script.json`, "utf8")).text, /^A01\. One\./);
	const taken = JSON.parse(await fileText(root, id)).scenes[0].tracks.audio.flatMap(({ elements }) => elements).map(({ id, params }) => [id, params["voice.takes"]?.[0].length ?? null]);
	assert.deepEqual(taken, [["v1", 1.5], ["v2", 2.5], ["v3", 1.25], ["v4", null], ["v5", null], ["v6", 4]]);
	const host = makeHost();
	t.after(() => host.dispose());
	if (host.ready) await host.ready;
	assert.equal(host.open(await fileText(root, id), { as: "writer", writer: "tab", seen: 0 }).ok, true);
	const lines = () => host.message("sound.lines", {}).got.lines.map(({ first, last, clip, ticks, end }) => [first, last, clip, ticks / 120000, end / 120000]);
	assert.deepEqual(lines(), [["A01", "A01", "v1", 0, 1.5], ["A02", "A02", "v2", 1.5, 3.5], ["A03", "A03", "v3", 3.5, 4.75], ["A04", "A04", "v6", 20, 22]]);
	// The first line once more, longer: it is the take that plays now, and the others make room.
	const again = host.message("sound.take", { media: "new", name: "Voice 5 · A01", length: 2.5, at: 0, again: "v1", instead: true, person: true });
	assert.equal(again.ok, true, again.why);
	assert.deepEqual([again.got.clip, again.got.takes], ["v1", 2]);
	assert.deepEqual(lines().slice(0, 3).map(([line, , , from, to]) => [line, from, to]), [["A01", 0, 2.5], ["A02", 2.5, 4.5], ["A03", 4.5, 5.75]]);
});

test("its small picture and the day it was changed come along", TIME, async (t) => {
	const { data, id } = await present(t);
	const original = `${data}/projects/${id}`;
	const then = new Date("2025-03-04T05:06:07.000Z");
	const picture = smallWebp(320, 180, { more: 2000 });
	await writeFile(`${original}/thumbnail`, picture);
	await utimes(`${original}/project.json`, then, then);
	const root = await tempRoot(t);
	await takeOver(await examine({ data, id, root, makeHost }), { root, facts });
	const [one] = await named(root, [id]);
	assert.deepEqual([one.name, one.changed, one.picture], ['A day: "one"', then.toISOString(), 0]);
	assert.deepEqual(await readFile(`${root}/${id}/picture-0.webp`), picture);
	assert.equal((await examine({ data, id, root, makeHost })).here, "same");
	// One that is none stays there, and so does one of a single colour. The project comes all the same.
	for (const [i, bytes] of [picture.subarray(0, 30), smallWebp(320, 180), Buffer.from("no picture ".repeat(9)), Buffer.alloc(3e6), Buffer.alloc(0)].entries()) {
		await writeFile(`${original}/thumbnail`, bytes);
		const other = await tempRoot(t);
		await takeOver(await examine({ data, id, root: other, makeHost }), { root: other, facts });
		assert.equal("picture" in (await named(other, [id]))[0], false, `thumbnail ${i}`);
		assert.equal((await readdir(`${other}/${id}`)).some((name) => name.startsWith("picture")), false);
	}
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

test("a file that is missing there too comes over with its name, its length and its words, and the list says so", TIME, async (t) => {
	const { data, id, file } = await present(t);
	const root = (await tempRoot(t)).replaceAll("\\", "/");
	await rm(`${data}/projects/${id}/media/${file}.mp4`);
	const one = await examine({ data, id, root, makeHost });
	assert.deepEqual([one.missing, one.files], [["My film: part 1.mp4"], []]);
	await takeOver(one, { root, facts });
	const { files } = JSON.parse(await readFile(`${root}/${id}/kept/media.json`, "utf8"));
	assert.deepEqual(files, [{ id: file, name: "My film_ part 1.mp4", kind: "video", duration: 12, width: 1280, height: 720, fps: 30, bytes: 4, path: "My film_ part 1.mp4", words: 1 }]);
	assert.deepEqual(JSON.parse(await readFile(`${root}/${id}/words/${file}.json`, "utf8")), [{ text: "Good evening", start: 0.5, end: 0.9 }]);
	// Its clip is called by that file all the same, and nothing else is another.
	assert.deepEqual(differences(JSON.parse(await readFile(`${data}/projects/${id}/project.json`, "utf8")), JSON.parse(await fileText(root, id))), [{ at: "scenes[0].tracks.main.elements[0].name", was: '"one"', now: '"My film: part 1"' }]);
});

test("the person's own fonts come along with the projects that use them", TIME, async (t) => {
	const text = (id, startTime, fontFamily) => ({ id, type: "text", name: id, startTime, duration: 120000, trimStart: 0, trimEnd: 0, params: { content: id, fontFamily } });
	const { data, id } = await present(t, (project) => project.scenes[0].tracks.overlay.push({ id: "words", type: "text", name: "Words", hidden: false, elements: [text("one", 0, "anton"), text("two", 120000, "Lost Pen"), text("three", 240000, "Arial")] }));
	const work = (await tempRoot(t)).replaceAll("\\", "/");
	const root = (await tempRoot(t)).replaceAll("\\", "/");
	await mkdir(`${work}/fonts`);
	await mkdir(`${data}/packs/mine/fonts`, { recursive: true });
	const shipped = (name) => new URL(`../../web/fonts/${name}`, import.meta.url);
	await copyFile(shipped("anton-400-latin.woff2"), `${work}/fonts/my pen.woff2`);
	await copyFile(shipped("bebas-neue-400-latin.woff2"), `${data}/packs/mine/fonts/other.woff2`);
	await writeFile(`${work}/fonts/broken.ttf`, "no font");
	await writeFile(`${work}/fonts/README.md`, "about them");
	const fonts = await fontsIn(data, [work]);
	assert.deepEqual(fonts.map(({ family }) => family).sort(), ["Anton", "Bebas Neue"]);
	const one = await examine({ data, id, root, makeHost, fonts });
	assert.deepEqual(one.files.filter(({ kind }) => kind === "font").map(({ name }) => name), ["my pen.woff2"], "only what its texts use, in any letters");
	assert.deepEqual(one.unfound, ["Lost Pen"]);
	assert.match(said(one).join("\n"), /FONT NOT FOUND: "Lost Pen"\. Its texts are drawn in another one/);
	assert.doesNotMatch(said(one).join("\n"), /nothing is lost/);
	const about = async (path) => (path.endsWith(".woff2") ? { kind: "font", family: "Anton", weight: 400, italic: false, bytes: 4 } : facts(path));
	await takeOver(one, { root, facts: about, how: "use" });
	const [font] = JSON.parse(await readFile(`${root}/${id}/kept/media.json`, "utf8")).files.filter(({ kind }) => kind === "font");
	assert.deepEqual([font.path, font.family, font.copied], [`${root}/${id}/media/my pen.woff2`, "Anton", true]);
	assert.deepEqual(await readFile(font.path), await readFile(shipped("anton-400-latin.woff2")), "a copy, also when the other files stay where they are");
	const without = await examine({ data, id, root: await tempRoot(t), makeHost });
	assert.deepEqual(without.unfound, ["Lost Pen"], "the editor has the other one itself");
});

/** A folder as the file the other editor saves of it: a tar archive with its list last. */
async function saved(folder, id, change = (list) => list) {
	const parts = [];
	const files = [];
	const put = (path, body) => {
		const head = Buffer.alloc(512);
		for (const [at, text] of [[0, path], [100, "0000644\0"], [124, `${body.length.toString(8).padStart(11, "0")}\0`], [148, "        "], [156, "0"], [257, "ustar\0" + "00"]]) head.write(text, at);
		head.write(`${head.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0")}\0 `, 148);
		parts.push(head, body, Buffer.alloc((512 - (body.length % 512)) % 512));
	};
	for (const one of (await readdir(folder, { recursive: true, withFileTypes: true })).filter((one) => one.isFile())) {
		const path = `${one.parentPath}/${one.name}`.replaceAll("\\", "/");
		const body = await readFile(path);
		const inside = `project${path.slice(folder.length)}`;
		put(inside, body);
		files.push({ path: inside, size: body.length, sha256: createHash("sha256").update(body).digest("hex") });
	}
	put("bopcut-project.json", Buffer.from(JSON.stringify(change({ format: "bopcut-project", version: 1, id, name: "A day", media: true, savedAt: "2026-01-02T03:04:05.000Z", files }))));
	return Readable.from([Buffer.concat([...parts, Buffer.alloc(1024)])]);
}

test("a rename waits for a program that reads there for a moment, and only on Windows", async () => {
	const busy = (times, code) => {
		let asked = 0;
		return async () => {
			asked += 1;
			if (asked <= times) throw Object.assign(Error("in use"), { code });
			return asked;
		};
	};
	assert.equal(await renameSoon("a", "b", { windows: true, move: busy(3, "EPERM") }), 4);
	await assert.rejects(renameSoon("a", "b", { windows: true, move: busy(99, "EBUSY") }), { code: "EBUSY" });
	await assert.rejects(renameSoon("a", "b", { windows: true, move: busy(1, "ENOENT") }), { code: "ENOENT" });
	await assert.rejects(renameSoon("a", "b", { windows: false, move: busy(1, "EPERM") }), { code: "EPERM" });
});

test("the file the other editor saves of a project opens here", TIME, async (t) => {
	const { data, id, file } = await present(t);
	const root = (await tempRoot(t)).replaceAll("\\", "/");
	const folder = `${data}/projects/${id}`;
	await writeFile(`${folder}/thumbnail`, smallWebp(180, 320, { more: 2000 }));
	assert.deepEqual(await unpacked(await saved(folder, id), { root, makeHost, facts }), { id, name: 'A day: "one"', media: 1, missing: [] });
	assert.deepEqual(await readdir(root), [id]);
	assert.deepEqual((await readdir(`${root}/${id}`)).sort(), ["kept", "media", "owner.json", "picture-0.webp", "project.json", "words"]);
	assert.equal(await readFile(`${root}/${id}/media/My film_ part 1.mp4`, "utf8"), "film");
	const [kept] = JSON.parse(await readFile(`${root}/${id}/kept/media.json`, "utf8")).files;
	assert.deepEqual([kept.id, kept.path, kept.words, kept.copied], [file, `${root}/${id}/media/My film_ part 1.mp4`, 1, true]);
	assert.deepEqual(differences(JSON.parse(await readFile(`${folder}/project.json`, "utf8")), JSON.parse(await fileText(root, id))).map(({ at }) => at), ["scenes[0].tracks.main.elements[0].name"]);
	// Once more: it opens beside the first.
	assert.equal((await unpacked(await saved(folder, id), { root, makeHost, facts })).id, `${id}-2`);
	assert.deepEqual((await readdir(root)).sort(), [id, `${id}-2`].sort());
	const refused = async (change, why) => {
		await assert.rejects(async () => unpacked(await saved(folder, id, change), { root, makeHost, facts }), why);
		assert.deepEqual((await readdir(root)).sort(), [id, `${id}-2`].sort());
	};
	const other = (more) => (list) => ({ ...list, id: "another", ...more(list) });
	await refused(other(() => ({ version: 2 })), /from a newer version/);
	await refused(other(({ files }) => ({ files: files.slice(1) })), /are not the same/);
	await refused(other(({ files }) => ({ files: files.map((one) => ({ ...one, sha256: "0" })) })), /is not what its list says/);
	await refused(other(() => ({ format: "bopcut-steps-project" })), /has no place in it/);
});
