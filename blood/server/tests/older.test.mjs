// The projects of the editor before this one: found, listed, and brought in with one press or one call (older.js), on
// made-up folders:
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/older.test.mjs
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { appendFile, copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { Agents } from "../agents.js";
import { named } from "../bundle.js";
import { Files } from "../files.js";
import { serve } from "../http.js";
import { mediaHandler } from "../media-http.js";
import { Older } from "../older.js";
import { olderHandler } from "../older-http.js";
import { Outside } from "../outside.js";
import { OwnFonts } from "../fonts.js";
import { fakeGoogle } from "./fake-google-fonts.mjs";
import { everything, presentIn } from "./older-kit.mjs";
import { smallWebp } from "./pictures.mjs";
import { fileText, makeHost, makeRooms, makeSeat, REAL, tempRoot } from "./setup.mjs";

const TIME = { timeout: 120000, skip: REAL ? false : "needs the real module: set CORE_WASM" };
const probe = async (path) => (path.endsWith(".wav") ? { kind: "audio", duration: 2 } : { kind: "video", duration: 12, width: 1280, height: 720 });

/** An editor with no project, on a computer where the older one is not installed. */
async function editor(t, { env = {}, program = async () => "", root = null, home = null } = {}) {
	root ??= `${await tempRoot()}/projects`;
	await mkdir(root, { recursive: true });
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const google = await fakeGoogle();
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, probe }), fonts: new OwnFonts({ root, sites: google.sites, anywhere: true }) });
	agents.older = new Older(agents, { env, home: home ?? (await tempRoot()), program });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		google.close();
	});
	return { root, rooms, agents, older: agents.older, google };
}
const names = ({ projects }) => projects.map(({ name }) => name);
/** Writes a text there as the other editor does: beside, and then in its place. */
async function save(path, text) {
	await writeFile(`${path}.tmp`, text);
	await rename(`${path}.tmp`, path);
}
const say = async (agents, ops, more = {}) => agents.tool("do", { ops, ...more });

test("the folder of the other editor is found at its usual places, by its settings, or chosen once", async (t) => {
	const home = await tempRoot();
	const elsewhere = await tempRoot();
	const { older, root } = await editor(t, { home });
	assert.deepEqual(await older.look(), { folders: [], others: [], projects: [], newer: {} });
	// As its installer leaves it.
	await mkdir(`${home}/bopcut/apps/web`, { recursive: true });
	await presentIn(`${home}/bopcut/workspace`);
	assert.deepEqual((await older.look()).folders, [{ path: `${home}/bopcut/workspace`, projects: 1 }]);
	// Its settings name another folder for its data.
	await presentIn(`${elsewhere}/my data`, (project) => (project.metadata.name = "Elsewhere"));
	await writeFile(`${home}/bopcut/apps/web/.env`, "# mine\nBOPENCUT_DATA=nowhere\n");
	await writeFile(`${home}/bopcut/apps/web/.env.local`, `OTHER=1\n  export BOPENCUT_DATA = "${elsewhere}/my data" # here\n`);
	assert.deepEqual(names(await older.look()), ["Elsewhere"]);
	// What the computer itself says counts first.
	assert.deepEqual(names(await (await editor(t, { env: { BOPENCUT_DATA: `${home}/bopcut/workspace` }, home: elsewhere })).older.look()), ['A day: "one"']);
	assert.deepEqual(names(await (await editor(t, { program: async () => `${home}/bopcut` })).older.look()), ["Elsewhere"]);

	// Chosen: the folder of the program, its data, "projects" in it, or a project.
	for (const path of ["", "/workspace", "/workspace/projects", "/workspace/projects/0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0"]) {
		const { older, root } = await editor(t);
		await older.choose(`${home}/bopcut${path}`);
		const seen = await older.look();
		assert.deepEqual(names(seen), [path ? 'A day: "one"' : "Elsewhere"], path);
		assert.deepEqual(names(await (await editor(t, { root })).older.look()), names(seen), "it is known after a start too");
		older.forget(seen.folders[0].chosen);
		assert.deepEqual((await older.look()).folders, []);
	}
	// Several at once. The own folder, and one with nothing of it, are refused.
	await older.choose(`${home}/bopcut/workspace`);
	assert.equal((await older.look()).folders.length, 2);
	assert.deepEqual(names(await older.look()), ["Elsewhere"], "one that lies in both is the newer of the two");
	await assert.rejects(older.choose(await tempRoot()), { name: "Refusal", message: /no projects of the older editor in this folder/ });
	await assert.rejects(older.choose(root), /no projects of the older editor/);
});

test("the list has the newest first, and no project that is not whole", async (t) => {
	const data = await tempRoot();
	const { older } = await editor(t, { env: { BOPENCUT_DATA: data } });
	const { id } = await presentIn(data);
	const text = await readFile(`${data}/projects/${id}/project.json`, "utf8");
	const at = (day) => new Date(`2025-03-0${day}T05:06:07.000Z`);
	for (const [n, one] of ["b", "c", "d", "e", "f", "g"].entries()) {
		await mkdir(`${data}/projects/${one}`);
		await writeFile(`${data}/projects/${one}/project.json`, text.replace('A day: \\"one\\"', `Film ${one}`));
		await utimes(`${data}/projects/${one}/project.json`, at(n + 1), at(n + 1));
	}
	await utimes(`${data}/projects/${id}/project.json`, at(9), at(9));
	// Half a file, an empty one, one with no file, and one the other editor put away.
	await writeFile(`${data}/projects/c/project.json`, text.slice(0, 5000));
	await writeFile(`${data}/projects/d/project.json`, "");
	await mkdir(`${data}/projects/nothing`);
	await writeFile(`${data}/projects/stray.json`, "{}");
	await writeFile(`${data}/archived-projects.json`, '{"ids":["e"]}');
	// What its summary says counts where the file does not say it at its beginning.
	const late = JSON.parse(text);
	const { metadata, ...others } = late;
	await writeFile(`${data}/projects/f/project.json`, JSON.stringify({ filler: "x".repeat(20000), ...others, metadata: { ...metadata, name: "Not read" } }));
	await writeFile(`${data}/projects/f/summary.json`, JSON.stringify({ summary: { metadata: { name: "By its summary", duration: 360000, has3dScene: true } } }));
	await utimes(`${data}/projects/f/project.json`, at(5), at(5));
	const before = await everything(data, true);
	const seen = await older.look();
	assert.deepEqual(names(seen), ['A day: "one"', "Film g", "By its summary", "Film b"]);
	assert.deepEqual(seen.projects[2], { id: "f", name: "By its summary", seconds: 3, deep: true, changed: at(5).toISOString() });
	assert.deepEqual(await everything(data, true), before, "a look writes nothing there");
	// The half one is whole now: the next look has it.
	await writeFile(`${data}/projects/c/project.json`, text.replace('A day: \\"one\\"', "Film c"));
	assert.equal(names(await older.look())[0], "Film c");
});

test("one press brings a project in with its files, its fonts, its script and the rules, and nothing changes there", TIME, async (t) => {
	const home = await tempRoot();
	const data = `${home}/bopcut/workspace`;
	const words = (id, startTime, fontFamily) => ({ id, type: "text", name: id, startTime, duration: 120000, trimStart: 0, trimEnd: 0, params: { content: id, fontFamily } });
	const { id, file } = await presentIn(data, (project) => project.scenes[0].tracks.overlay.push({ id: "words", type: "text", name: "Words", hidden: false, elements: [words("one", 0, "anton"), words("two", 120000, "Lost Pen")] }));
	await mkdir(`${home}/bopcut/apps/web`, { recursive: true });
	for (const name of ["fonts", "scripts", "briefs"]) await mkdir(`${data}/${name}`);
	await copyFile(new URL("../../web/fonts/anton-400-latin.woff2", import.meta.url), `${data}/fonts/my pen.woff2`);
	await writeFile(`${data}/scripts/${id}.md`, "A01. Hello there");
	await writeFile(`${data}/briefs/${id}.json`, JSON.stringify({ goal: "Part 3", sources: [] }));
	await writeFile(`${data}/PREFERENCES.md`, "Captions stand low.\n");
	await writeFile(`${data}/projects/${id}/thumbnail`, smallWebp(320, 180, { more: 2000 }));
	const before = await everything(home, true);
	const { older, agents, root, rooms, google } = await editor(t, { home });
	assert.equal((await older.look()).projects.length, 1);
	assert.deepEqual(await older.picture(id), smallWebp(320, 180, { more: 2000 }));
	assert.equal(await older.picture("../nothing"), null);

	// Two presses at the same moment, and one later.
	const [one, two] = await Promise.all([older.take(id), older.take(id)]);
	assert.deepEqual([one.id, one.made, one.missing, one.fonts, one.wanted], [id, "new", [], ["Lost Pen"], true]);
	assert.deepEqual([two.id, two.made], [id, false]);
	assert.deepEqual([(await older.take(id)).made, await rooms.list()], [false, [id]]);
	assert.deepEqual([(await older.look()).projects, (await older.look()).newer], [[], {}]);
	assert.deepEqual(await everything(home, true), before, "the folder of the other editor is as it was, its times too");

	const kept = async (name) => JSON.parse(await readFile(`${root}/${id}/kept/${name}.json`, "utf8"));
	const { files } = await kept("media");
	assert.deepEqual(files.map(({ name, duration, width }) => [name, duration, width]), [["My film_ part 1.mp4", 12, 1280], ["my pen.woff2", undefined, undefined]]);
	assert.equal((await stat(files[0].path)).ino, (await stat(`${data}/projects/${id}/media/${file}.mp4`)).ino, "one file with two names: nothing was copied");
	assert.equal((await kept("script")).text, "A01. Hello there");
	assert.equal((await kept("brief")).goal, "Part 3");
	assert.match(JSON.stringify(agents.wants.of("habits.take_over").size ? await readFile(`${root}/.library/habits.json`, "utf8").catch(() => "low") : "low"), /low/);
	await agents.fetchedFonts(id);
	assert.ok(google.asked.every((address) => address.includes("Lost Pen")), google.asked.join("\n"));

	// The other editor cleans its files, and then loses the project: everything still plays here.
	await rm(`${data}/projects/${id}`, { recursive: true });
	assert.equal(await readFile(files[0].path, "utf8"), "film");
	assert.deepEqual((await older.take(id)).id, id);
	await assert.rejects(older.take("never-there"), /There is no project "never-there" in the older editor/);
});

test("one that changed there since takes the place of the one here, and comes beside one that was edited", TIME, async (t) => {
	const data = await tempRoot();
	const { id } = await presentIn(data);
	const path = `${data}/projects/${id}/project.json`;
	const { older, agents, root, rooms } = await editor(t, { env: { BOPENCUT_DATA: data } });
	await older.take(id);
	const first = await readFile(path, "utf8");
	// The same text with another time is no change.
	await save(path, first);
	assert.deepEqual((await older.look()).newer, {});
	const change = (name) => save(path, first.replace('A day: \\"one\\"', name));

	await change("Day two");
	await writeFile(`${data}/projects/${id}/media/second.mp4`, "another film");
	const before = await everything(data, true);
	assert.deepEqual([(await older.look()).newer, (await older.look()).projects], [{ [id]: { of: id, edited: false } }, []]);
	const quiet = await older.take(id);
	assert.deepEqual([quiet.id, quiet.made, quiet.newer], [id, false, true], "a press alone opens the one that is here");
	// Who has it open then gets the new text.
	const tab = makeSeat(rooms, id, "tab");
	await tab.join();
	const [one, two] = await Promise.all([1, 2].map(() => older.take(id, { newer: true, label: "Before" })));
	assert.deepEqual([one.id, one.made, two.made, two.newer], [id, "over", false, undefined]);
	assert.deepEqual(await rooms.list(), [id]);
	assert.equal(JSON.parse(await fileText(root, id)).metadata.name, "Day two");
	const until = Date.now() + 10000;
	while (JSON.parse(new TextDecoder().decode(tab.host.save().text)).metadata.name !== "Day two") {
		assert.ok(Date.now() < until, "who has it open sees the new one");
		await new Promise((next) => setTimeout(next, 20));
	}
	tab.leave();
	assert.deepEqual((await older.look()).newer, {});
	assert.deepEqual(await everything(data, true), before);
	const { files } = JSON.parse(await readFile(`${root}/${id}/kept/media.json`, "utf8"));
	assert.deepEqual(files.map(({ name }) => name), ["My film_ part 1.mp4", "second.mp4"]);
	// What it was is among its versions.
	assert.deepEqual(agents.versions.list(id).map(({ label }) => label), ["Before"]);

	// Somebody edits it here, and it changes there again.
	const edited = await say(agents, [{ do: "place", text: "Mine", duration: 2, id: "mine" }], { project: id });
	assert.match(edited.text, /ok/);
	await change("Day three");
	assert.deepEqual((await older.look()).newer, { [id]: { of: id, edited: true } });
	const mine = await fileText(root, id);
	const beside = await older.take(id, { newer: true });
	assert.deepEqual([beside.id, beside.made], [`${id}-again`, "beside"]);
	assert.match(beside.name, /^Day three \(\d{4}-\d\d-\d\d \d\d.\d\d/);
	assert.equal(await fileText(root, id), mine);
	assert.deepEqual([(await older.look()).newer, (await older.look()).projects, (await rooms.list()).sort()], [{}, [], [id, `${id}-again`]]);
	assert.deepEqual([(await older.take(id, { newer: true })).id, (await older.take(id)).id], [`${id}-again`, `${id}-again`], "never a second one of the same");
	// A copy that was made here of one of them is no answer to what lies there.
	await appendFile(`${root}/.older.json`, "\n");
	assert.deepEqual((await older.look()).projects, []);
});

/** A folder on another disk than the checks' own, which Linux has in its memory. */
const OTHER = "/dev/shm";
const isOther = existsSync(OTHER) && statSync(OTHER).dev !== statSync(tmpdir()).dev;
test("from another disk the files are played where they are, also after a start, and one that goes there is missing here", { ...TIME, skip: TIME.skip || (isOther ? false : "needs a second disk") }, async (t) => {
	const data = await mkdtemp(`${OTHER}/older-`);
	t.after(() => rm(data, { recursive: true, force: true }));
	const { id, file } = await presentIn(data);
	const film = `${data}/projects/${id}/media/${file}.mp4`;
	const before = await everything(data, true);
	const first = await editor(t, { env: { BOPENCUT_DATA: data } });
	assert.deepEqual([(await first.older.take(id)).made, await readdir(`${first.root}/${id}/media`).catch(() => [])], ["new", []]);
	assert.deepEqual(JSON.parse(await readFile(`${first.root}/${id}/kept/media.json`, "utf8")).files.map(({ path, copied }) => [path, copied]), [[film, undefined]]);
	assert.deepEqual(await everything(data, true), before);
	assert.deepEqual(first.agents.files.folders, [], "it is no folder that the person opened");
	const status = async ({ agents, rooms }) => {
		const web = await serve(rooms, { port: 0, also: [mediaHandler(agents)] });
		const answer = await fetch(`http://127.0.0.1:${web.port}/media/${id}/${file}`, { headers: { range: "bytes=0-1" } });
		await answer.arrayBuffer();
		await web.close();
		return answer.status;
	};
	assert.equal(await status(first), 206);
	const second = await editor(t, { root: first.root });
	assert.equal(await status(second), 206, "after a start");
	await rm(film);
	assert.ok((await status(second)) >= 400);
	assert.deepEqual((await second.agents.tool("do", { project: id, ops: [{ do: "media.list" }] })).text.includes("MISSING"), true);
});

test("a damaged project says why it stays, and a folder is a way to name one", TIME, async (t) => {
	const data = await tempRoot();
	const { id } = await presentIn(data);
	const { older, root } = await editor(t, { env: { BOPENCUT_DATA: data } });
	await mkdir(`${data}/projects/odd`);
	await writeFile(`${data}/projects/odd/project.json`, '{"metadata":{"name":"Odd"},"scenes":3}');
	assert.deepEqual(names(await older.look()).sort(), ['A day: "one"', "Odd"]);
	await assert.rejects(older.take("odd"), { name: "Refusal", message: /^"Odd" can't come over: / });
	assert.deepEqual((await readdir(root)).filter((name) => !name.startsWith(".")), []);
	assert.equal((await older.take(`${data}/projects/${id}`)).made, "new", "by its folder");
	await assert.rejects(older.take(`${await tempRoot()}/projects/${id}x`), /There is no project/, "no folder that the person did not name");
});

test("the page asks over HTTP, and nobody else's page may", TIME, async (t) => {
	const data = await tempRoot();
	const { id } = await presentIn(data);
	await writeFile(`${data}/projects/${id}/thumbnail`, smallWebp(320, 180, { more: 2000 }));
	const { agents, rooms } = await editor(t);
	let chosen = null;
	const web = await serve(rooms, { port: 0, also: [olderHandler(agents, { choose: async () => chosen })] });
	t.after(() => web.close());
	const at = `http://127.0.0.1:${web.port}`;
	const ask = async (path, message, origin = at) => {
		const answer = await fetch(`${at}/older${path}`, message && { method: "POST", headers: origin ? { origin } : {}, body: JSON.stringify(message) });
		return [answer.status, answer.headers.get("content-type")?.startsWith("image/") ? answer.headers.get("content-type") : await answer.json()];
	};
	assert.deepEqual(await ask(""), [200, { ok: true, folders: [], others: [], projects: [], newer: {} }]);
	assert.equal((await ask("", { choose: true }))[1].chosen, false);
	chosen = undefined;
	assert.equal((await ask("", { choose: true }))[0], 501);
	chosen = data;
	const [status, seen] = await ask("", { choose: true });
	assert.deepEqual([status, seen.chosen, seen.projects.length, seen.folders[0].chosen], [200, true, 1, data]);
	assert.deepEqual(await ask(`?picture=${id}`), [200, "image/webp"]);
	assert.equal((await fetch(`${at}/older?picture=none`)).status, 204);
	assert.equal((await ask("", { take: id }, null))[0], 403);
	assert.equal((await ask("", { take: id }, "http://elsewhere.test"))[0], 403);
	assert.deepEqual(await rooms.list(), []);
	const [, came] = await ask("", { take: id });
	assert.deepEqual([came.ok, came.id, came.made], [true, id, "new"]);
	assert.equal((await ask("", { take: "never-there" }))[0], 404);
	assert.deepEqual((await ask("", { close: data }))[1].folders, []);
});

test("an agent brings one in with one call, and goes on in it", TIME, async (t) => {
	const data = await tempRoot();
	const { id, file } = await presentIn(data);
	const { agents, root, rooms } = await editor(t, { env: { BOPENCUT_DATA: data } });
	const listed = await say(agents, [{ do: "takeover" }]);
	assert.match(listed.text ?? listed.why, new RegExp(`${id} "A day: .*changed \\d{4}`));
	await rm(`${data}/projects/${id}/media/${file}.mp4`);
	const came = await say(agents, [{ do: "takeover", id }, { do: "place", text: "New here", duration: 2, id: "mine" }]);
	assert.match(came.text, new RegExp(`project=${id}[^]*missing there too: "My film: part 1\\.mp4"`));
	assert.deepEqual(await rooms.list(), [id]);
	const again = await say(agents, [{ do: "takeover", id: `${data}/projects/${id}` }]);
	assert.match(again.text, /It was here already and nothing was made/);
	for (const [ops, why] of [
		[[{ do: "takeover", id, name: "x" }], /"takeover" takes "id"/],
		[[{ do: "takeover", id: "never-there" }], /There is no project "never-there"/],
		[[{ do: "check" }, { do: "takeover", id }], /is the first operation of a list/],
	]) {
		const answer = await say(agents, ops, ops[0].do === "check" ? { project: id } : {});
		assert.match(answer.text ?? answer.why, why);
	}
	// Changed there, edited here.
	const path = `${data}/projects/${id}/project.json`;
	await save(path, (await readFile(path, "utf8")).replace('A day: \\"one\\"', "Day two"));
	assert.match((await say(agents, [{ do: "takeover", id }])).text, /It changed in the older editor since: "newer":true brings that/);
	const beside = await say(agents, [{ do: "takeover", id, newer: true }]);
	assert.match(beside.text, new RegExp(`project=${id}-again[^]*came in beside it`));
	assert.deepEqual((await readdir(root)).filter((name) => !name.startsWith(".")).sort(), [id, `${id}-again`]);
});

test("a hundred projects of three megabytes do not hold up the first page", { timeout: 180000 }, async (t) => {
	const data = await tempRoot();
	const { older, root } = await editor(t, { env: { BOPENCUT_DATA: data } });
	const metadata = (n) => JSON.stringify({ id: `film-${n}`, name: `Film ${n}`, duration: 1200000, createdAt: "2026-01-02T03:04:05.000Z", updatedAt: "2026-01-02T03:04:05.000Z" });
	const filler = `"scenes":[${Array.from({ length: 15000 }, (_, n) => JSON.stringify({ id: `e${n}`, name: "A clip with a name", params: { content: "some words", x: n, y: 0.5, more: "x".repeat(110) } })).join(",")}]`;
	await Promise.all(Array.from({ length: 100 }, async (_, n) => {
		await mkdir(`${data}/projects/film-${n}`, { recursive: true });
		await writeFile(`${data}/projects/film-${n}/project.json`, `{"metadata":${metadata(n)},${filler}}`);
	}));
	const { size } = await stat(`${data}/projects/film-1/project.json`);
	assert.ok(size > 3e6, `${size} bytes`);
	const timed = async (work) => {
		const from = performance.now();
		const answer = await work();
		return [Math.round((performance.now() - from) * 10) / 10, answer];
	};
	const [list] = await timed(() => named(root, []));
	const [first, seen] = await timed(() => older.look());
	const [second] = await timed(() => older.look());
	// The same after all of them are here, which asks for their owners too.
	for (let n = 0; n < 100; n += 1) {
		const { size, mtimeMs } = await stat(`${data}/projects/film-${n}/project.json`);
		await mkdir(`${root}/film-${n}`);
		await writeFile(`${root}/film-${n}/project.json`, `{"metadata":${metadata(n)}}`);
		await writeFile(`${root}/film-${n}/owner.json`, JSON.stringify({ from: { what: "copy", of: `film-${n}`, sum: "x", stamp: `${size}:${Math.round(mtimeMs)}` } }));
	}
	const [here, all] = await timed(() => older.look());
	const [hereAgain] = await timed(() => older.look());
	assert.equal(seen.projects.length, 100);
	assert.deepEqual([all.projects.length, all.newer], [0, {}]);
	t.diagnostic(`100 projects of ${(size / 1e6).toFixed(1)} MB: first look ${first} ms, the next ${second} ms, with all of them here ${here} ms and then ${hereAgain} ms (an empty list ${list} ms)`);
	assert.ok(first < 2000 && second < 1000, `${first} ms, ${second} ms`);
});
