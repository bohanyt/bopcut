// The projects of the editor before this one: found, listed, and brought in with one press or one call (older.js), on
// made-up folders:
//   CORE_WASM=path/to/core-check.wasm node --test blood/server/tests/older.test.mjs
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { appendFile, copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { Readable } from "node:stream";
import { test } from "node:test";
import { named, unpacked } from "../bundle.js";
import { serve } from "../http.js";
import { mediaHandler } from "../media-http.js";
import { olderHandler } from "../older-http.js";
import { lyingIn, runningOn } from "../older-near.js";
import { isFileId } from "../outside.js";
import { savedBefore } from "./old-file.mjs";
import { editor } from "./older-editor.mjs";
import { everything, keepVersions, presentIn } from "./older-kit.mjs";
import { smallWebp } from "./pictures.mjs";
import { fileText, makeHost, makeSeat, REAL, tempRoot } from "./setup.mjs";

const TIME = { timeout: 120000, skip: REAL ? false : "needs the real module: set CORE_WASM" };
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
	assert.deepEqual(await older.look(), { folders: [], others: [], gone: [], projects: [], newer: {} });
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
	assert.deepEqual(names(await older.look()).sort(), ['A day: "one"', "Elsewhere"], "two of one name are two");
	// One that is gone is named, so that it can be taken out.
	await rename(`${home}/bopcut/workspace/projects`, `${home}/bopcut/workspace/away`);
	assert.deepEqual([(await older.look()).gone, names(await older.look())], [[`${home}/bopcut/workspace`], ["Elsewhere"]]);
	older.forget(`${home}/bopcut/workspace`);
	assert.deepEqual((await older.look()).gone, []);
	// The program and its own folder of projects are one place, and neither is gone.
	await rename(`${home}/bopcut/workspace/away`, `${home}/bopcut/workspace/projects`);
	await rm(`${home}/bopcut/apps/web/.env.local`);
	await rm(`${home}/bopcut/apps/web/.env`);
	for (const path of ["", "/workspace"]) await older.choose(`${home}/bopcut${path}`);
	assert.deepEqual([(await older.look()).folders.length, (await older.look()).gone], [1, []]);
	await assert.rejects(older.choose(await tempRoot()), { name: "Refusal", message: /no projects of the older editor in this folder/ });
	await assert.rejects(older.choose(root), /no projects of the older editor/);
});

/** Something that answers on this computer as `says(path)`, now or later, or not at all. Answers its port. */
async function program(t, says) {
	const server = createServer(async ({ url }, response) => {
		const said = await says(url);
		if (said !== undefined) response.end(typeof said === "string" ? said : JSON.stringify(said));
	});
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	t.after(() => {
		server.closeAllConnections();
		server.close();
	});
	return server.address().port;
}

test("one that runs says where it is, and no other program is believed", async (t) => {
	const its = (dir) => (url) => (url === "/api/health" ? { app: "bopcut", build: null } : url === "/api/agent/cli/packs" ? { dir, packs: [], problems: [] } : undefined);
	// One that was started just now loads that part only when it is asked.
	const slow = (url) => (url === "/api/health" ? its("")(url) : new Promise((done) => setTimeout(done, 4500, its("/slow/workspace/packs")(url))));
	const other = [];
	const ports = await Promise.all([its("/clips/workspace/packs"), slow, its("//elsewhere/share/packs"), its("packs"), its(7), (url) => void other.push(url), (url) => (other.push(url), "OK"), () => "<html>"].map((says) => program(t, says)));
	const began = Date.now();
	assert.deepEqual(await runningOn([...ports, 1]), ["/clips/workspace", "/slow/workspace"]);
	assert.ok(Date.now() - began < 8000, "one that does not answer is left");
	assert.deepEqual(other, ["/api/health", "/api/health"], "another program is asked nothing else");
});

test("a clone of the older editor is found by itself, no look waits for that, and what the person takes away stays away", async (t) => {
	const home = await tempRoot();
	const clone = `${home}/work/films/the editor`;
	await mkdir(`${clone}/apps/web`, { recursive: true });
	await presentIn(`${clone}/workspace`);
	// Without projects, in a folder that nobody looks into, and too deep.
	for (const at of ["empty", "Downloads/one", ".hidden/one", "a/b/c/one"]) await mkdir(`${home}/${at}/apps/web`, { recursive: true });
	assert.deepEqual((await lyingIn([{ folder: home, deep: 3 }])).sort(), [`${home}/empty`, clone].sort());
	assert.deepEqual(await lyingIn([{ folder: home, deep: 3 }], 2), (await lyingIn([{ folder: home, deep: 1 }], 2)), "it ends after so many");

	const asked = [];
	let go;
	const near = (how) => {
		asked.push(how.isLost);
		return how.isLost ? new Promise((done) => (go = () => done(lyingIn([{ folder: home, deep: 3 }])))) : Promise.resolve([]);
	};
	const { older, root } = await editor(t, { near });
	const first = await older.look();
	assert.deepEqual([first.folders, first.seeking], [[], true]);
	const last = older.look({ waits: true });
	go();
	const seen = await last;
	assert.deepEqual([names(seen), seen.folders, seen.seeking], [['A day: "one"'], [{ path: `${clone}/workspace`, chosen: clone, projects: 1 }], undefined]);
	assert.equal((await older.look()).seeking, undefined);
	assert.deepEqual(asked, [true]);
	// After a start it is known at once.
	const again = await editor(t, { root, near });
	assert.deepEqual([names(await again.older.look()), asked], [['A day: "one"'], [true, false]]);

	again.older.forget(clone);
	assert.deepEqual([(await again.older.look()).folders, (await again.older.look()).seeking], [[], true]);
	go();
	assert.deepEqual((await again.older.look({ waits: true })).folders, [], "it is not found again");
	await again.older.choose(clone);
	assert.equal((await again.older.look()).folders.length, 1);
});

test("one that runs names the folder of its agents, and its settings say where its data is", async (t) => {
	const home = await tempRoot();
	const clone = `${home}/clone`;
	await mkdir(`${clone}/apps/web`, { recursive: true });
	await mkdir(`${clone}/workspace`);
	await writeFile(`${clone}/apps/web/.env.local`, "BOPENCUT_DATA=../../../films\n");
	await presentIn(`${home}/films`);
	const { older, agents } = await editor(t, { near: async () => [`${clone}/workspace`] });
	// An agent that asks gets the answer after that.
	const listed = await say(agents, [{ do: "takeover" }]);
	assert.match(listed.text ?? listed.why, /A day/);
	assert.deepEqual((await older.look()).folders, [{ path: `${home}/films`, chosen: clone, projects: 1 }]);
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
	assert.deepEqual(seen.projects[2], { id: "f", folder: `${data}/projects/f`, name: "By its summary", seconds: 3, deep: true, changed: at(5).toISOString() });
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
	assert.deepEqual(await older.picture(`${data}/projects/${id}`), smallWebp(320, 180, { more: 2000 }));
	assert.equal(await older.picture(`${data}/projects/../projects/${id}`), null);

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
	assert.deepEqual([(await older.look()).newer, (await older.look()).projects], [{ [id]: { of: `${data}/projects/${id}`, edited: false } }, []]);
	const quiet = await older.take(id);
	assert.deepEqual([quiet.id, quiet.made, quiet.newer], [id, false, true], "a press alone opens the one that is here");
	// Who has it open then gets the new text.
	const tab = makeSeat(rooms, id, "tab");
	await tab.join();
	let why = "";
	const listened = rooms.open.bind(rooms);
	rooms.open = async (...given) => {
		const room = await listened(...given);
		why ||= room.notes.map((note) => note.why).join();
		return room;
	};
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
	assert.match(why, /took the place of this project/, "and why");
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
	assert.deepEqual((await older.look()).newer, { [id]: { of: `${data}/projects/${id}`, edited: true } });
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
	// An agent reaches the files of this project, and no others there.
	await mkdir(`${data}/projects/other/media`, { recursive: true });
	await writeFile(`${data}/projects/other/media/secret.mp4`, "film");
	assert.equal(await first.agents.files.find(id, film), film);
	await assert.rejects(first.agents.files.find(id, `${data}/projects/other/media/secret.mp4`));
	assert.deepEqual(first.agents.files.folders, [], "it is no folder that the person opened");
	// A whole folder of projects, as it was remembered once: another project here has nothing of this one.
	first.agents.files.use(`${data}/projects`);
	await assert.rejects(first.agents.files.find(id, `${data}/projects/other/media/secret.mp4`));
	await assert.rejects(first.agents.files.find("another", film));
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
	// One that nobody opened there for long: that editor writes it anew when it does.
	await writeFile(`${data}/projects/odd/project.json`, '{"metadata":{"name":"Odd"},"version":30,"scenes":[]}');
	await assert.rejects(older.take("odd"), { name: "Refusal", message: /^"Odd" can't come over: it was last opened long ago\. Open it once in the older editor/ });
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
	assert.deepEqual(await ask(""), [200, { ok: true, folders: [], others: [], gone: [], projects: [], newer: {} }]);
	assert.equal((await ask("", { choose: true }))[1].chosen, false);
	chosen = undefined;
	assert.equal((await ask("", { choose: true }))[0], 501);
	chosen = data;
	const [status, seen] = await ask("", { choose: true });
	assert.deepEqual([status, seen.chosen, seen.projects.length, seen.folders[0].chosen], [200, true, 1, data]);
	assert.deepEqual(await ask(`?picture=${encodeURIComponent(seen.projects[0].folder)}`), [200, "image/webp"]);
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

test("what somebody did with the files here is an edit: the newer one comes beside it", TIME, async (t) => {
	const data = await tempRoot();
	const { id, file } = await presentIn(data);
	const path = `${data}/projects/${id}/project.json`;
	const text = await readFile(path, "utf8");
	const { older, root, agents } = await editor(t, { env: { BOPENCUT_DATA: data } });
	const bin = `${root}/${id}/kept/media.json`;
	await older.take(id);
	const kept = JSON.parse(await readFile(bin, "utf8"));
	const edited = async () => (await older.look()).newer[id]?.edited;
	await save(path, text.replace('A day: \\"one\\"', "Day two"));
	// To look at it is none.
	await agents.tool("do", { project: id, ops: [{ do: "media.list" }] });
	assert.equal(await edited(), false);
	for (const [what, change] of [["another name", { name: "mine.mp4" }], ["another place", { path: `${root}/elsewhere.mp4` }], ["a newer render", { bytes: 5 }], ["its words", { words: 7 }]]) {
		await writeFile(bin, JSON.stringify({ files: kept.files.map((one) => (one.id === file ? { ...one, ...change } : one)) }));
		assert.equal(await edited(), true, what);
	}
	await writeFile(bin, JSON.stringify(kept));
	assert.equal(await edited(), false);
	// Steps that were put aside are work too.
	await writeFile(`${root}/${id}/steps.aside-1.log`, "steps");
	assert.equal(await edited(), true);
	assert.equal((await older.take(id, { newer: true })).made, "beside");
});

test("a word that was corrected here is an edit, and so is a script that is saved while the newer one comes", TIME, async (t) => {
	const data = await tempRoot();
	const { id, file } = await presentIn(data);
	const path = `${data}/projects/${id}/project.json`;
	const text = await readFile(path, "utf8");
	const { older, root, agents } = await editor(t, { env: { BOPENCUT_DATA: data } });
	await older.take(id);
	const words = `${root}/${id}/words/${file}.json`;
	const first = await readFile(words, "utf8");
	await save(path, text.replace('A day: \\"one\\"', "Day two"));
	assert.equal((await older.look()).newer[id].edited, false);
	// As many words as before.
	await writeFile(words, first.replace("evening", "morning"));
	assert.equal((await older.look()).newer[id].edited, true);
	await writeFile(words, first);
	assert.equal((await older.look()).newer[id].edited, false);

	// The script is saved after the first look at what was edited, and before anything is put in its place.
	const mine = await fileText(root, id);
	const facts = agents.files.facts.bind(agents.files);
	agents.files.facts = async (path) => {
		agents.outside.setKept(id, "script", { text: "Typed just now" });
		return facts(path);
	};
	const came = await older.take(id, { newer: true });
	assert.deepEqual([came.id, came.made], [`${id}-again`, "beside"]);
	assert.equal(agents.outside.kept(id, "script").text, "Typed just now");
	assert.equal(await fileText(root, id), mine);
	assert.deepEqual(await readdir(`${root}/${id}/media`), ["My film_ part 1.mp4"]);
});

test("a file that another program holds is said to be changed there, and trouble in the own folder is not", TIME, async (t) => {
	const data = await tempRoot();
	const { id, file } = await presentIn(data);
	const { older, root, agents } = await editor(t, { env: { BOPENCUT_DATA: data } });
	const facts = agents.files.facts.bind(agents.files);
	const held = (code, path) => {
		agents.files.facts = () => Promise.reject(Object.assign(Error(code), { code, path }));
	};
	// As Windows says it.
	for (const code of ["EBUSY", "EPERM", "EACCES"]) {
		held(code, `${data}/projects/${id}/media/${file}.mp4`.replaceAll("/", "\\"));
		await assert.rejects(older.take(id), { name: "Refusal", kind: "again", message: /is being changed in the older editor right now/ });
	}
	held("EPERM", `${root}/${id}/media/film.mp4`);
	await assert.rejects(older.take(id), { code: "EPERM" });
	assert.deepEqual((await readdir(root)).filter((name) => !name.startsWith(".") || name.startsWith(".opened")), [], "nothing half is left");
	agents.files.facts = facts;
	assert.equal((await older.take(id)).made, "new");
});

test("a log of steps that can't be read is not one without steps", TIME, async (t) => {
	const data = await tempRoot();
	const { id } = await presentIn(data);
	const path = `${data}/projects/${id}/project.json`;
	const { older, root } = await editor(t, { env: { BOPENCUT_DATA: data } });
	await older.take(id);
	await save(path, (await readFile(path, "utf8")).replace('A day: \\"one\\"', "Day two"));
	// A folder is a file that can't be read, on every system.
	await rm(`${root}/${id}/steps.log`, { force: true });
	await mkdir(`${root}/${id}/steps.log`);
	assert.equal((await older.look()).newer[id].edited, true);
	await assert.rejects(older.take(id, { newer: true }));
	assert.notEqual(JSON.parse(await readFile(`${root}/${id}/project.json`, "utf8")).metadata.name, "Day two");
});

test("a project that was edited here stays edited when its log was damaged or lost and a new one began", TIME, async (t) => {
	const spoils = { damaged: (log) => writeFile(log, Buffer.alloc(600, 1)), lost: (log) => rm(log) };
	for (const [how, spoil] of Object.entries(spoils)) {
		const data = await tempRoot();
		const { id } = await presentIn(data);
		const { older, agents, rooms, root } = await editor(t, { env: { BOPENCUT_DATA: data } });
		await older.take(id);
		await agents.rename(id, "Mine");
		await (await rooms.open(id)).close();
		await spoil(`${root}/${id}/steps.log`);
		// It opens with a log that begins anew, and with all that was saved.
		await (await rooms.open(id)).close();
		const path = `${data}/projects/${id}/project.json`;
		await save(path, (await readFile(path, "utf8")).replace('A day: \\"one\\"', "Day two"));
		assert.equal((await older.look()).newer[id].edited, true, how);
		assert.equal((await older.take(id, { newer: true })).made, "beside", how);
		assert.equal(JSON.parse(await readFile(`${root}/${id}/project.json`, "utf8")).metadata.name, "Mine", how);
	}
});

/** What the owner.json of a project here says of its original becomes `change(from)`, and its time `when`. */
async function ownerOf(root, id, change, when) {
	const path = `${root}/${id}/owner.json`;
	const owner = JSON.parse(await readFile(path, "utf8"));
	owner.from = change(owner.from);
	await writeFile(path, JSON.stringify(owner));
	if (when) await utimes(path, when, when);
}

test("projects that were copied by hand before this page knew of them are known, and never replaced by another", TIME, async (t) => {
	const [one, other] = [await tempRoot(), await tempRoot()];
	const made = (createdAt, name) => (project) => Object.assign(project.metadata, { name, createdAt });
	await presentIn(one, made("2026-02-01T00:00:00.000Z", "Cats"), "film");
	await presentIn(one, made("2026-02-02T00:00:00.000Z", "Birds"), "birds");
	const at = (data, id) => `${data}/projects/${id}`;
	const { older, root, rooms } = await editor(t);
	await older.choose(one);
	// The two forms there were: one with a sum of the text, one without. The bin had a time of its own before that of the owner.
	for (const [id, olds] of [["film", ({ what, of }) => ({ what, of })], ["birds", ({ what, of, sum }) => ({ what, of, sum })]]) {
		await older.take(id);
		await ownerOf(root, id, olds);
	}
	assert.deepEqual([(await older.look()).projects, (await older.look()).newer], [[], {}]);
	assert.deepEqual([(await older.take("film")).made, (await older.take("birds", { newer: true })).made], [false, false]);

	// Another film of that name in a second folder is one of its own, however new it is.
	await presentIn(other, made("2026-03-01T00:00:00.000Z", "Dogs"), "film");
	const later = new Date(Date.now() + 60000);
	await utimes(`${at(other, "film")}/project.json`, later, later);
	await older.choose(other);
	const seen = await older.look();
	assert.deepEqual([names(seen), seen.newer], [["Dogs"], {}]);
	const dogs = await older.take(at(other, "film"), { newer: true });
	assert.deepEqual([dogs.id, dogs.made], ["film-2", "new"]);

	// The same one goes on there. A look and a press without "newer" change nothing here.
	const go = async (data, id, name) => {
		await save(`${at(data, id)}/project.json`, (await readFile(`${at(data, id)}/project.json`, "utf8")).replace(/"name":"(Cats|Birds)[^"]*"/, `"name":"${name}"`));
		await utimes(`${at(data, id)}/project.json`, later, later);
	};
	await go(one, "birds", "Birds two");
	assert.deepEqual((await older.look()).newer, { birds: { of: at(one, "birds"), edited: false } });
	assert.deepEqual([(await older.take("birds")).made, JSON.parse(await fileText(root, "birds")).metadata.name], [false, "Birds"]);
	assert.equal((await older.take("birds", { newer: true })).made, "over");
	assert.equal(JSON.parse(await fileText(root, "birds")).metadata.name, "Birds two");

	// With a copy of it in both folders nobody knows which one it is from: the newer one comes beside it.
	await rm(at(other, "film"), { recursive: true });
	await presentIn(other, made("2026-02-01T00:00:00.000Z", "Cats, a copy"), "film");
	await go(one, "film", "Cats two");
	assert.deepEqual((await older.look()).newer.film, { of: at(one, "film"), edited: true });
	assert.deepEqual([(await older.take(at(one, "film"), { newer: true })).made, JSON.parse(await fileText(root, "film")).metadata.name], ["beside", "Cats"]);
	assert.equal((await rooms.list()).length, 4);
});

test("what was written down of the files before words counted says nothing: then the times do", TIME, async (t) => {
	const data = await tempRoot();
	const { id, file } = await presentIn(data);
	const path = `${data}/projects/${id}/project.json`;
	const { older, root } = await editor(t, { env: { BOPENCUT_DATA: data } });
	await older.take(id);
	await ownerOf(root, id, (from) => ({ ...from, kept: "0123456789abcdef" }), new Date(Date.now() + 1000));
	await save(path, (await readFile(path, "utf8")).replace('A day: \\"one\\"', "Day two"));
	assert.equal((await older.look()).newer[id].edited, false);
	const late = new Date(Date.now() + 5000);
	await utimes(`${root}/${id}/words/${file}.json`, late, late);
	assert.equal((await older.look()).newer[id].edited, true);
});

test("one that can't be opened here under its name is not here", TIME, async (t) => {
	const data = await tempRoot();
	const long = "film-".repeat(20);
	await presentIn(data, () => {}, long);
	const { older, root, rooms } = await editor(t, { env: { BOPENCUT_DATA: data } });
	const { id } = await older.take(long);
	await rename(`${root}/${id}`, `${root}/${long}`);
	assert.deepEqual([(await older.look()).projects.map(({ id }) => id), await rooms.list()], [[long], []]);
	assert.deepEqual([(await older.take(long)).made, await rooms.list()], ["new", [id]]);
});

test("an original that is dated in the future hides nothing that is done there later", TIME, async (t) => {
	const data = await tempRoot();
	const { id } = await presentIn(data);
	const path = `${data}/projects/${id}/project.json`;
	const ahead = new Date(Date.now() + 3e10);
	await utimes(path, ahead, ahead);
	const { older } = await editor(t, { env: { BOPENCUT_DATA: data } });
	await older.take(id);
	assert.deepEqual((await older.look()).newer, {});
	const { mtimeMs } = await stat(path);
	await save(path, (await readFile(path, "utf8")).replace('A day: \\"one\\"', "Day two"));
	assert.ok((await stat(path)).mtimeMs < mtimeMs);
	assert.deepEqual(Object.keys((await older.look()).newer), [id]);
});

test("a file that is gone there and lies here still is not missing after the newer one came", TIME, async (t) => {
	const data = await tempRoot();
	const { id, file } = await presentIn(data);
	const path = `${data}/projects/${id}/project.json`;
	const { older, root } = await editor(t, { env: { BOPENCUT_DATA: data } });
	await older.take(id);
	const bin = async () => JSON.parse(await readFile(`${root}/${id}/kept/media.json`, "utf8")).files;
	const [before] = await bin();
	await rm(`${data}/projects/${id}/media/${file}.mp4`);
	await save(path, (await readFile(path, "utf8")).replace('A day: \\"one\\"', "Day two"));
	const came = await older.take(id, { newer: true });
	assert.deepEqual([came.made, came.missing], ["over", []]);
	assert.deepEqual(await bin(), [before]);
	assert.equal(await readFile(before.path, "utf8"), "film");
	assert.equal(JSON.parse(await fileText(root, id)).metadata.name, "Day two");
	assert.deepEqual((await older.look()).newer, {});
});

test("only a later one is newer, and two projects of one name are two", TIME, async (t) => {
	const [one, other] = [await tempRoot(), await tempRoot()];
	const { id } = await presentIn(one, (project) => (project.metadata.name = "The newer copy"));
	await presentIn(other, (project) => (project.metadata.name = "The older copy"));
	// Another film of the same name: an agent names them so.
	const odd = (made, name) => (project) => Object.assign(project.metadata, { name, createdAt: made });
	await presentIn(one, odd("2026-02-01T00:00:00.000Z", "Cats"), "film");
	await presentIn(other, odd("2026-03-01T00:00:00.000Z", "Dogs"), "film");
	const day = (n) => new Date(Date.UTC(2026, 4, n));
	for (const [data, name, n] of [[one, id, 9], [other, id, 2], [one, "film", 3], [other, "film", 4]]) await utimes(`${data}/projects/${name}/project.json`, day(n), day(n));
	const { older, root, rooms, agents } = await editor(t);
	await older.choose(one);
	await older.choose(other);
	const at = (data, name) => `${data}/projects/${name}`;
	assert.deepEqual(names(await older.look()), ["The newer copy", "Dogs", "Cats", "The older copy"]);
	await assert.rejects(older.take("film"), /There are 2 projects "film".*Name one by its folder/);
	const listed = await say(agents, [{ do: "takeover" }]);
	assert.ok((listed.text ?? listed.why).includes(JSON.stringify(at(one, "film"))), listed.why);
	assert.equal((await older.take(at(one, id))).id, id);
	const cats = await older.take(at(one, "film"));
	const dogs = await older.take(at(other, "film"));
	assert.deepEqual([cats.id, cats.made, dogs.id, dogs.made], ["film", "new", "film-2", "new"]);
	assert.deepEqual([JSON.parse(await fileText(root, "film")).metadata.name, JSON.parse(await fileText(root, "film-2")).metadata.name], ["Cats", "Dogs"]);
	assert.deepEqual([(await older.take(at(one, "film"))).id, (await older.take(at(other, "film"))).id, (await rooms.list()).length], ["film", "film-2", 3]);
	// The folder with the newer copy is not there now: what the other one has is no news.
	await rename(`${one}/projects`, `${one}/away`);
	const seen = await older.look();
	assert.deepEqual([names(seen), seen.newer], [[], {}]);
	const quiet = await older.take(at(other, id), { newer: true });
	assert.deepEqual([quiet.id, quiet.made, quiet.newer], [id, false, undefined]);
	assert.equal(JSON.parse(await fileText(root, id)).metadata.name, "The newer copy");
	// It goes on in the other folder: then it is.
	await utimes(`${other}/projects/${id}/project.json`, day(20), day(20));
	assert.deepEqual(Object.keys((await older.look()).newer), [id]);
});

test("one of a file that was opened here is known there, by when it was written and not by when it was opened", TIME, async (t) => {
	const data = await tempRoot();
	const { id } = await presentIn(data);
	const path = `${data}/projects/${id}/project.json`;
	const { older, root } = await editor(t, { env: { BOPENCUT_DATA: data } });
	const facts = async () => ({ kind: "video", duration: 12 });
	assert.equal((await unpacked(Readable.from([await savedBefore(`${data}/projects/${id}`, id)]), { root, makeHost, facts })).id, id);
	assert.deepEqual([(await older.look()).projects, (await older.look()).newer], [[], {}]);
	// It went on there after the file was made, and before that file was opened here.
	const text = JSON.parse(await readFile(path, "utf8"));
	await save(path, JSON.stringify({ ...text, metadata: { ...text.metadata, name: "Day two" } }));
	const then = new Date(Date.parse(text.metadata.updatedAt) + 60000);
	await utimes(path, then, then);
	assert.deepEqual(Object.keys((await older.look()).newer), [id]);
	assert.equal((await older.take(id, { newer: true })).made, "over");
	assert.deepEqual((await older.look()).newer, {});
});

test("a long id is a shorter one here, and the project opens", TIME, async (t) => {
	const data = await tempRoot();
	const long = ["a", "b"].map((end) => `${"film-".repeat(24)}${end}`);
	for (const id of long) await presentIn(data, (project) => (project.metadata.name = id.slice(-1)), id);
	const { older, rooms, agents, root } = await editor(t, { env: { BOPENCUT_DATA: data } });
	const came = [await older.take(long[0]), await older.take(long[1])];
	assert.ok(came.every(({ id, made }) => made === "new" && id.length <= 80), JSON.stringify(came));
	assert.deepEqual((await rooms.list()).sort(), came.map(({ id }) => id).sort());
	for (const { id } of came) assert.match((await agents.tool("read", { project: id })).text, /./);
	assert.deepEqual([(await older.look()).projects, (await older.take(long[1])).id], [[], came[1].id]);
	// The same out of a file.
	const facts = async () => ({ kind: "video", duration: 12 });
	const opened = await unpacked(Readable.from([await savedBefore(`${data}/projects/${long[0]}`, long[0])]), { root, makeHost, facts });
	assert.ok(opened.id.length <= 80 && (await rooms.list()).includes(opened.id));
});

test("its script, its brief and its words count too", TIME, async (t) => {
	const data = await tempRoot();
	const { id, file } = await presentIn(data);
	const { older, root } = await editor(t, { env: { BOPENCUT_DATA: data } });
	await older.take(id);
	const newer = async () => Object.keys((await older.look()).newer);
	const about = `${data}/projects/${id}/media/_metadata/${file}.json`;
	// The same words with another time are no news.
	await save(about, await readFile(about, "utf8"));
	assert.deepEqual(await newer(), []);
	await mkdir(`${data}/workspace/scripts`, { recursive: true });
	await writeFile(`${data}/workspace/scripts/${id}.md`, "A01. Hello there");
	assert.deepEqual(await newer(), [id]);
	assert.equal((await older.take(id, { newer: true })).made, "over");
	assert.equal(JSON.parse(await readFile(`${root}/${id}/kept/script.json`, "utf8")).text, "A01. Hello there");
	assert.deepEqual(await newer(), []);
	await save(about, (await readFile(about, "utf8")).replace("Good evening", "Good morning"));
	assert.deepEqual(await newer(), [id]);
	assert.equal((await older.take(id, { newer: true })).made, "over");
	assert.match(await readFile(`${root}/${id}/words/${file}.json`, "utf8"), /Good morning/);
	assert.deepEqual(await newer(), []);
});

test("what the bin says of its project stays when a file comes, and after the newer one came its copy is no old one", TIME, async (t) => {
	const data = await tempRoot();
	const { id } = await presentIn(data);
	const { older, agents, root } = await editor(t, { env: { BOPENCUT_DATA: data } });
	const { outside } = agents;
	await older.take(id);
	// As it has it when its texts use weights that do not come with the editor.
	outside.setKept(id, "media", { ...outside.kept(id, "media"), weights: true });
	const there = `${data}/projects/${id}`;
	await writeFile(`${there}/media/more.mp4`, "one more");
	await save(`${there}/project.json`, (await readFile(`${there}/project.json`, "utf8")).replace("A day", "Day two"));
	assert.equal((await older.take(id, { newer: true })).made, "over");
	assert.equal(outside.kept(id, "media").files.length, 2);
	await writeFile(`${root}/${id}/kept/media.json`, '{"files":[');
	assert.equal(outside.kept(id, "media")?.files.length, 2, "what is known when the file is spoilt then");

	outside.setKept(id, "media", { ...outside.kept(id, "media"), weights: true });
	const footage = await agents.files.open(await tempRoot());
	await writeFile(`${footage}/mine.mp4`, "mine");
	const added = await say(agents, [{ do: "media.add", path: `${footage}/mine.mp4` }], { project: id });
	assert.ok(added.ok, added.text ?? added.why);
	assert.deepEqual([outside.kept(id, "media").files.length, outside.kept(id, "media").weights], [3, true], "its texts are drawn as before");
});

test("an id that leads into another folder writes nothing there", TIME, async (t) => {
	const data = await tempRoot();
	const bad = "../../victim/project";
	const { id } = await presentIn(data, (project, files) => {
		project.scenes[0].tracks.main.elements[0].mediaId = bad;
		for (const key of Object.keys(files).slice(1)) delete files[key];
	});
	const about = { id: bad, name: "film.mp4", diskFile: "film.mp4", type: "video", duration: 12, words: [{ text: "Gone", start: 0, end: 1 }] };
	await writeFile(`${data}/projects/${id}/media/_metadata/bad.json`, JSON.stringify(about));
	const { older, root } = await editor(t, { env: { BOPENCUT_DATA: data } });
	await mkdir(`${root}/victim`);
	for (const name of ["project.json", "owner.json"]) await writeFile(`${root}/victim/${name}`, "{}");
	const before = await everything(`${root}/victim`, true);
	const came = await older.take(id);
	assert.deepEqual([came.made, came.missing.includes("film.mp4")], ["new", true], JSON.stringify(came));
	const facts = async () => ({ kind: "video", duration: 12 });
	const opened = await unpacked(Readable.from([await savedBefore(`${data}/projects/${id}`, id)]), { root, makeHost, facts });
	assert.ok(opened.missing.includes("film.mp4"));
	assert.deepEqual(await everything(`${root}/victim`, true), before);
	assert.deepEqual((await readdir(root)).filter((name) => !name.startsWith(".")).sort(), [id, `${id}-2`, "victim"].sort());
	// Nor is a file called as a device of Windows.
	await writeFile(`${data}/projects/${id}/media/con.mp4`, "film");
	await assert.rejects(async () => unpacked(Readable.from([await savedBefore(`${data}/projects/${id}`, id)]), { root, makeHost, facts }), /has no place in it/);
	assert.deepEqual([isFileId(bad), isFileId("con"), isFileId("a b"), isFileId(id)], [false, false, false, true]);
});

/** An hour ago: whoever wrote a file then is done with it. */
const before = () => new Date(Date.now() - 3600000);

test("a project whose file is damaged there stands in the list, and its latest whole version comes", TIME, async (t) => {
	const data = await tempRoot();
	const { id } = await presentIn(data);
	const folder = `${data}/projects/${id}`;
	const { older, agents, root } = await editor(t, { env: { BOPENCUT_DATA: data } });
	const at = (day) => Date.UTC(2026, 1, day);
	await keepVersions(folder, [{ name: "First", at: at(1) }, { name: "Second", at: at(2), label: "With music" }, { at: at(3), text: "{ half" }]);
	const whole = await readFile(`${folder}/project.json`, "utf8");
	const damage = async (text, when = before()) => {
		await writeFile(`${folder}/project.json`, text);
		await utimes(`${folder}/project.json`, when, when);
	};
	// One that is written right now is whole in a moment.
	await damage(whole.slice(0, 3000), new Date());
	assert.deepEqual((await older.look()).projects, []);
	await damage(`${whole.slice(0, 3000)} }`, new Date());
	await assert.rejects(older.take(id), { kind: "again", message: /is being changed in the older editor right now/ });
	for (const text of [whole.slice(0, 3000), "", "\0".repeat(4000)]) {
		await damage(text);
		const [one] = (await older.look()).projects;
		assert.deepEqual([one.name, one.damaged, one.changed], ["Second", new Date(at(2)).toISOString(), new Date(at(2)).toISOString()]);
	}
	const seen = await everything(data, true);
	assert.match((await say(agents, [{ do: "takeover" }])).text, /"Second", changed 2026-02-02, damaged there: its latest version comes/);
	const came = await say(agents, [{ do: "takeover", id }]);
	assert.match(came.text, /damaged in the older editor: this is its latest version, of 2026-02-02/);
	assert.equal(JSON.parse(await fileText(root, id)).metadata.name, "Second");
	assert.deepEqual(agents.versions.list(id).map(({ label }) => label), ["With music", undefined], "one that is damaged too stays there");
	// Nothing of it is newer than what is here, and a press opens the one that is here.
	assert.deepEqual([(await older.look()).projects, (await older.look()).newer, (await older.take(id, { newer: true })).made], [[], {}, false]);
	await damage(whole.slice(0, 2000), new Date(Date.now() - 1800000));
	assert.deepEqual([(await older.look()).projects, (await older.look()).newer], [[], {}]);
	assert.deepEqual(Object.keys(await everything(data, true)), Object.keys(seen));

	// Without any version nothing can come, and the list says so.
	const other = `${data}/projects/nothing-left`;
	await mkdir(other);
	await writeFile(`${other}/project.json`, "");
	await utimes(`${other}/project.json`, before(), before());
	await writeFile(`${other}/summary.json`, JSON.stringify({ summary: { metadata: { name: "Birthday", duration: 120000 } } }));
	const [lost] = (await older.look()).projects;
	assert.deepEqual([lost.name, lost.damaged], ["Birthday", ""]);
	await assert.rejects(older.take("nothing-left"), /damaged in the older editor, and there is no earlier version/);
});

test("damage inside a file that looks whole is told before anything comes, and nothing here gives way to it", TIME, async (t) => {
	const data = await tempRoot();
	const { id } = await presentIn(data);
	const folder = `${data}/projects/${id}`;
	const whole = await readFile(`${folder}/project.json`, "utf8");
	const put = async (text, minutes) => {
		await writeFile(`${folder}/project.json`, text);
		const when = new Date(Date.now() - minutes * 60000);
		await utimes(`${folder}/project.json`, when, when);
	};
	const hurt = whole.replace('"scenes":', '"scenes" ');
	await put(whole, 60);
	await keepVersions(folder, [{ name: "First", at: Date.UTC(2026, 1, 1) }]);
	const { older, agents, root } = await editor(t, { env: { BOPENCUT_DATA: data } });
	await older.take(id);
	const before = [await fileText(root, id), agents.versions.list(id).length];
	await put(hurt, 30);
	assert.deepEqual(Object.keys((await older.look()).newer), [id], "it looks like a newer one");
	await assert.rejects(older.take(id, { newer: true }), { message: /^The newer one is damaged .* The one here stays as it is\.$/ });
	assert.deepEqual([await fileText(root, id), agents.versions.list(id).length], before);
	assert.deepEqual([(await older.look()).projects, (await older.look()).newer], [[], {}]);

	// One that is not here: the press after that brings its version.
	const { older: other, root: there } = await editor(t, { env: { BOPENCUT_DATA: data } });
	assert.equal((await other.look()).projects[0].damaged, undefined);
	await assert.rejects(other.take(id), /is damaged in the older editor\. Try again, and its version of 2026-02-01 \d\d:\d\d comes\./);
	assert.equal((await other.look()).projects[0].damaged, new Date(Date.UTC(2026, 1, 1)).toISOString());
	assert.equal((await other.take(id)).made, "new");
	assert.equal(JSON.parse(await fileText(there, id)).metadata.name, "First");
	assert.deepEqual((await other.look()).newer, {});
	// Somebody puts the file back out of a backup, with the time it had: what was lost can come.
	await put(whole, 90);
	assert.deepEqual(Object.keys((await other.look()).newer), [id]);
	assert.equal((await other.take(id, { newer: true })).made, "over");
	assert.equal(JSON.parse(await fileText(there, id)).metadata.name, 'A day: "one"');
	assert.deepEqual([(await other.look()).projects, (await other.look()).newer], [[], {}]);
});

test("a project that two folders lead to, by a link in one of them, is one and can come", TIME, async (t) => {
	const [data, old] = [await tempRoot(), await tempRoot()];
	const { id } = await presentIn(data);
	await mkdir(`${old}/projects`);
	await symlink(`${data}/projects/${id}`, `${old}/projects/${id}`, "junction");
	const { older } = await editor(t);
	for (const folder of [data, old]) await older.choose(folder);
	const { projects } = await older.look();
	assert.equal(projects.length, 1);
	assert.equal((await older.take(projects[0].folder)).made, "new");
	for (const folder of [data, old]) assert.deepEqual(await older.take(`${folder}/projects/${id}`), { id, made: false });
	assert.deepEqual([(await older.look()).projects, (await older.look()).newer], [[], {}]);
});

test("the chosen sound of a recording, beats, whom to name and a small copy come along, and what was taken out does not", TIME, async (t) => {
	const data = await tempRoot();
	const { id, file } = await presentIn(data, (project, files) => {
		const sound = { ...project.scenes[0].tracks.main.elements[0], id: "sound", type: "audio", name: "sound", startTime: 0, mediaId: files.film ?? Object.values(files)[0], params: {} };
		project.scenes[0].tracks.audio.push({ id: "sounds", type: "audio", name: "Sounds", muted: false, elements: [sound] });
	});
	const media = `${data}/projects/${id}/media`;
	const about = JSON.parse(await readFile(`${media}/_metadata/${file}.json`, "utf8"));
	const add = async (name, folder, more) => {
		await writeFile(`${media}/${name}.mp4`, name);
		await mkdir(`${media}/${folder}`, { recursive: true });
		await writeFile(`${media}/${folder}/${name}.json`, JSON.stringify({ ...about, id: name, diskFile: `${name}.mp4`, name, words: [], ...more }));
	};
	await writeFile(`${media}/_metadata/${file}.json`, JSON.stringify({ ...about, audioTrack: 1, audioTracks: 2, beats: { at: [0.5, 1, 1.5], bar: 1, hidden: true } }));
	await add("song", "_metadata", { credit: { license: "CC BY 4.0", licenseUrl: "https://example.org/by", creator: "A player", title: "Song", pageUrl: "https://example.org/song", attributionRequired: true, shareAlike: false, credit: "Song by A player" } });
	await add("trip", "_metadata", { light: { url: "https://example.org/trip", larger: { width: 1080, height: 1920, fps: 30 } } });
	await add("taken-out", "_removed");
	await add("put-back", "_removed");
	await add("put-back", "_metadata");
	await add("refused-draft", "_metadata", { staged: true });
	await writeFile(`${media}/_metadata/nothing.json`, "null");
	const { older, root } = await editor(t, { env: { BOPENCUT_DATA: data } });
	await older.take(id);
	const project = JSON.parse(await fileText(root, id));
	const { main, audio } = project.scenes[0].tracks;
	const beats = { at: [0.5, 1, 1.5], bar: 1, hidden: true };
	assert.equal(main.elements[0].params["sound.track"], 1);
	assert.deepEqual([audio.at(-1).elements[0].params["sound.track"], audio.at(-1).elements[0].params["sound.beats"]], [1, beats]);
	assert.deepEqual(project.settings.audioTracks, { [file]: 1 }, "a new clip of it plays that one too");
	const { files } = JSON.parse(await readFile(`${root}/${id}/kept/media.json`, "utf8"));
	assert.deepEqual(files.map(({ id }) => id).sort(), [file, "put-back", "song", "trip"].sort());
	const of = (id) => files.find((one) => one.id === id);
	assert.deepEqual(of("song").credit, { licence: "CC BY 4.0", licenceUrl: "https://example.org/by", by: "A player", title: "Song", page: "https://example.org/song" });
	assert.deepEqual([of("trip").link, of("trip").light, of("trip").width, of("trip").height], ["https://example.org/trip", { height: 1080, stopped: true }, 1080, 1920]);
});

test("its earlier versions come along, each once, also with a newer one", TIME, async (t) => {
	const data = await tempRoot();
	const { id } = await presentIn(data);
	const folder = `${data}/projects/${id}`;
	const { older, agents, root } = await editor(t, { env: { BOPENCUT_DATA: data } });
	const one = { name: "First", at: Date.UTC(2026, 1, 1), label: "Before the music" };
	const old = JSON.stringify({ ...JSON.parse(await readFile(`${folder}/project.json`, "utf8")), version: 30 });
	await keepVersions(folder, [{ at: Date.UTC(2026, 0, 1), text: old }, one]);
	const seen = await everything(data, true);
	await older.take(id);
	assert.deepEqual(await everything(data, true), seen);
	const list = () => agents.versions.list(id).map(({ kind, label, at }) => [kind, label, at.slice(0, 10)]);
	assert.deepEqual(list(), [["saved", "Before the music", "2026-02-01"]], "one of a format that can't be opened stays there");
	assert.equal(agents.versions.list(id)[0].seconds, 2);
	const text = JSON.parse(new TextDecoder().decode(agents.versions.text(id, agents.versions.list(id)[0].id)));
	assert.deepEqual([text.metadata.name, text.scenes[0].tracks.main.elements[0].name], ["First", "My film: part 1"]);
	await keepVersions(folder, [one, { name: "Second", at: Date.UTC(2026, 1, 5), kind: "export", label: "day.mp4" }]);
	await save(`${folder}/project.json`, (await readFile(`${folder}/project.json`, "utf8")).replace('A day: \\"one\\"', "Day two"));
	assert.equal((await older.take(id, { newer: true, label: "Before the newer one" })).made, "over");
	assert.deepEqual(list().map(([kind, label]) => [kind, label]), [["export", "day.mp4"], ["saved", "Before the music"]], "what it was is the version with that name already");
	await say(agents, [{ do: "place", text: "Mine", duration: 1, id: "mine" }], { project: id });
	for (const { id: version } of agents.versions.list(id)) assert.ok(JSON.parse(new TextDecoder().decode(agents.versions.text(id, version))).scenes);
	assert.equal((await readdir(`${root}/${id}/versions`)).filter((name) => /^v\d+\.json$/.test(name)).length, agents.versions.list(id).length);
	assert.deepEqual(new Set(agents.versions.list(id).map(({ id }) => id)).size, agents.versions.list(id).length);
});

test("versions that can't be opened or are very long stop neither the project nor the versions made here", TIME, async (t) => {
	const data = await tempRoot();
	const { id } = await presentIn(data);
	const folder = `${data}/projects/${id}`;
	const project = await readFile(`${folder}/project.json`, "utf8");
	const long = (name) => project.replace('A day: \\"one\\"', name) + " ".repeat(140 << 20);
	await keepVersions(folder, [{ text: long("Long one"), at: Date.UTC(2026, 1, 1) }, { text: long("Long two"), at: Date.UTC(2026, 1, 2) }, { name: "Short", at: Date.UTC(2026, 1, 3) }, { text: JSON.stringify({ ...JSON.parse(project), scenes: [7] }), at: Date.UTC(2026, 1, 4) }]);
	const { older, agents } = await editor(t, { env: { BOPENCUT_DATA: data } });
	assert.equal((await older.take(id)).made, "new");
	assert.deepEqual(agents.versions.list(id).map(({ at }) => at.slice(0, 10)), ["2026-02-03", "2026-02-02"], "they are 256 MB together at most");
	await say(agents, [{ do: "place", text: "Mine", duration: 1, id: "mine" }], { project: id });
	assert.equal((await agents.keepVersion(id, { label: "Mine" })).made, true);
});

test("a folder that lies elsewhere by a link, a text with a mark in front, one that was put away there, and names of any length", TIME, async (t) => {
	const data = await tempRoot();
	const { id, file } = await presentIn(data);
	const folder = `${data}/projects/${id}`;
	const about = JSON.parse(await readFile(`${folder}/media/_metadata/${file}.json`, "utf8"));
	const long = [["long", "名".repeat(300)], ["longer", "名".repeat(301)]];
	for (const [one, name] of long) {
		await writeFile(`${folder}/media/${one}.mp4`, one);
		await writeFile(`${folder}/media/_metadata/${one}.json`, JSON.stringify({ ...about, id: one, diskFile: `${one}.mp4`, name }));
	}
	await writeFile(`${folder}/project.json`, `\uFEFF${await readFile(`${folder}/project.json`, "utf8")}`);
	await mkdir(`${data}/other disk`);
	await rename(folder, `${data}/other disk/${id}`);
	// On Windows a junction, which needs no special rights.
	await symlink(`${data}/other disk/${id}`, folder, "junction");
	await writeFile(`${data}/archived-projects.json`, JSON.stringify({ ids: [id] }));
	const { older, agents, root } = await editor(t, { env: { BOPENCUT_DATA: data } });
	const look = await older.look();
	assert.deepEqual([look.projects, names({ projects: look.archived })], [[], ['A day: "one"']]);
	assert.match((await say(agents, [{ do: "takeover" }])).text, /"A day: \\"one\\"", changed [\d-]+, archived there/);
	await older.take(look.archived[0].folder);
	const { files } = JSON.parse(await readFile(`${root}/${id}/kept/media.json`, "utf8"));
	assert.deepEqual(files.map(({ id }) => id).sort(), [file, "long", "longer"].sort());
	for (const { id, name, path } of files.filter(({ id }) => id !== file)) {
		assert.ok(Buffer.byteLength(name) < 220 && name.endsWith(".mp4"), name);
		assert.equal(await readFile(path, "utf8"), id);
	}
	assert.equal((await older.look()).archived, undefined);
});

test("the person's text styles, templates and packs come along once, and nothing that is here is replaced", TIME, async (t) => {
	const data = await tempRoot();
	const desk = `${data}/workspace`;
	const [{ id }] = [await presentIn(data), await presentIn(data, () => {}, "second")];
	const json = async (path, value) => {
		await mkdir(`${desk}/${path}`.replace(/\/[^/]*$/, ""), { recursive: true });
		await writeFile(`${desk}/${path}`, JSON.stringify(value));
	};
	await json("presets/Loud-1.json", { name: "Loud", style: { color: "#ff0000", fontSize: 9 }, animation: { in: { type: "pop", duration: 0.3 } } });
	await json("presets/Mine-2.json", { name: "Mine", style: { color: "#00ff00" } });
	await json("presets/broken.json", { name: "Nothing" });
	await writeFile(`${desk}/presets/half.json`, '{"name":');
	await writeFile(`${desk}/presets/default-text-preset.txt`, "Mine\n");
	const words = (id, content) => ({ id, type: "text", name: id, startTime: 0, duration: 240000, trimStart: 0, trimEnd: 0, params: { content } });
	const template = (name, content) => ({
		format: "bopcut-template", v: 1, project: 31, id: name.toLowerCase(), name, group: "titles", frame: { width: 1080, height: 1920 }, duration: 2, in: 0.3, out: 0.3, fonts: [],
		fields: [{ id: "title", name: "Title", set: [{ element: "words", param: "content" }] }],
		tracks: { overlay: [{ id: "t", type: "text", name: "Words", hidden: false, elements: [words("words", content)] }], main: { id: "m", type: "video", name: "Main", hidden: false, muted: false, elements: [] }, audio: [] },
	});
	await json("templates/price.bopcut-template.json", template("Price", "9 euro"));
	await json("packs/short-form/pack.json", { name: "Short form" });
	await json("packs/short-form/presets/quiet.json", { name: "Quiet", style: { color: "#cccccc" } });
	await json("packs/short-form/templates/opener.bopcut-template.json", template("Opener", "It begins here"));
	await json("packs/short-form/skills/hook/SKILL.md", "Begin with the end");
	await json("packs/taken/pack.json", { name: "Theirs" });
	const before = await everything(data, true);
	const { older, agents, outside = agents.outside, root } = await editor(t, { env: { BOPENCUT_DATA: data } });
	outside.setLibrary("text", { styles: { mine: { color: "#0000ff" } } });
	await mkdir(`${root}/packs/taken`, { recursive: true });
	await writeFile(`${root}/packs/taken/pack.json`, '{"name":"Here"}');
	const said = await say(agents, [{ do: "takeover", id }]);
	assert.match(said.text, /For every project came along: 2 text styles \("Loud", "Mine 2"\), 1 template \("Price"\), 1 pack \("short-form"\)\./);
	assert.deepEqual(outside.library("text"), { styles: { mine: { color: "#0000ff" }, Loud: { color: "#ff0000", fontSize: 9, "animation.in": "pop", "animation.inDuration": 0.3 }, "Mine 2": { color: "#00ff00" } }, default: "Mine 2" });
	assert.deepEqual(outside.templates().map(({ name, group }) => [name, group]), [["Price", "titles"]]);
	assert.match((await say(agents, [{ do: "agent.packs" }], { project: id })).text, /short-form:opener/);
	assert.equal(await readFile(`${root}/packs/taken/pack.json`, "utf8"), '{"name":"Here"}');
	assert.deepEqual(await everything(data, true), before, "nothing changes there");
	// What is taken away here stays away.
	outside.setLibrary("text", { styles: {} });
	outside.setTemplate(outside.templates()[0].id, null);
	await rm(`${root}/packs/short-form`, { recursive: true });
	assert.equal((await older.take("second")).desk, undefined);
	assert.deepEqual([outside.library("text").styles, outside.templates(), existsSync(`${root}/packs/short-form`)], [{}, [], false]);
});

test("new texts stay as they are for who has projects here, and a style there was no room for comes later", TIME, async (t) => {
	const data = await tempRoot();
	const all = [(await presentIn(data)).id, (await presentIn(data, () => {}, "second")).id, (await presentIn(data, () => {}, "third")).id];
	const { older, agents } = await editor(t, { env: { BOPENCUT_DATA: data } });
	await older.take(all[0]);
	await mkdir(`${data}/workspace/presets`, { recursive: true });
	for (const name of ["A", "B"]) await writeFile(`${data}/workspace/presets/${name}.json`, JSON.stringify({ name, style: { color: "#00ff00" } }));
	await writeFile(`${data}/workspace/presets/default-text-preset.txt`, "A");
	const full = Object.fromEntries(Array.from({ length: 59 }, (_, n) => [`Own ${n}`, { color: "#0000ff" }]));
	agents.outside.setLibrary("text", { styles: full });
	assert.deepEqual((await older.take(all[1])).desk.styles, ["A"]);
	assert.equal(agents.outside.library("text").default, undefined);
	agents.outside.setLibrary("text", { styles: {} });
	assert.deepEqual((await older.take(all[2])).desk.styles, ["B"]);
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
