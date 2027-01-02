// The agents' way in: the four calls (agents.js), over HTTP (agent-http.js), and as a server of the
// Model Context Protocol (mcp.js, run.js):
//   CORE_WASM=path/to/core-check.wasm SHIP_WASM=path/to/core.wasm node --test blood/server/tests/agents.test.mjs
// The processes that run.js starts take the module that ships (SHIP_WASM).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { agentHandler } from "../agent-http.js";
import { Agents } from "../agents.js";
import { aboutOf, Guides, loadGuides, rowsOf, topicsOf } from "../guides.js";
import { serve } from "../http.js";
import { TOOLS } from "../mcp.js";
import { fileText, makeHost, makeRooms, makeSeat, REAL, soon, tempRoot, textOf } from "./setup.mjs";

const TIME = { timeout: 300000, skip: REAL ? false : "needs the real module: set CORE_WASM" };
const SHIPPED = process.env.SHIP_WASM || "";
const RUN = fileURLToPath(new URL("../run.js", import.meta.url));

async function start(t, options = {}) {
	const root = await tempRoot(t);
	const rooms = makeRooms(root);
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, ...options });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	return { root, rooms, agents };
}

const TAKE = { do: "place", media: "recording", duration: 20, from: 95, length: 3600, id: "take" };
/** What `check` says of it: nobody brought the file. */
const unbrought = (clips) => `Worth a look before an export:\nThe file "recording" is missing: ${clips} at 0 s. Bring the file back, or take its clips away with delete.`;

test("the guides are the same in the editor that people get, which has no source files", async (t) => {
	const root = await tempRoot(t);
	const from = fileURLToPath(new URL("../../", import.meta.url));
	for (const { name } of readdirSync(from, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
		for (const file of ["guides.txt", "README.md"]) {
			if (!existsSync(`${from}/${name}/${file}`) || !existsSync(`${from}/${name}/guides.txt`)) continue;
			mkdirSync(`${root}/${name}`, { recursive: true });
			copyFileSync(`${from}/${name}/${file}`, `${root}/${name}/${file}`);
		}
	}
	const [here, there] = [loadGuides(), loadGuides(root)];
	for (const topic of here.names) if (!topic.startsWith("example.")) assert.equal(there.get(topic).text, here.get(topic).text, topic);
	for (const [topic, text] of there.topics) assert.ok(text.trim(), `the guide "${topic}" is empty`);
});

test("the guides: every operation has a topic, every sample line is an operation, and all are short", () => {
	const guides = loadGuides();
	const source = readFileSync(new URL("../../agent/messages.blood", import.meta.url), "utf8");
	const messages = [...source.matchAll(/^ {8}"(\w+)" => /gm)].map(([, name]) => name);
	assert.ok(messages.length >= 11, "the messages of agent/messages.blood were not found");
	for (const name of messages) if (name !== "read" && name !== "check") assert.ok(guides.topics.has(name), `there is no guide for "${name}"`);
	for (const topic of guides.names) {
		for (const example of guides.examples(topic)) assert.equal(typeof example.do, "string", `${topic}: a sample line is an operation`);
		// A topic made from a README's row may be longer, until its package writes a short one.
		assert.ok(guides.get(topic).text.length < (["short", "talk", "vlog", "day", "ad", "countdown", "facts", "tier", "versus", "wish", "trailer", "tale", "reply", "cast", "rating", "before", "quote", "join", "translate", "audio", "quiz", "chat", "green", "shorts", "versions", "change", "joke", "meme", "script", "photos", "beat", "velocity", "news", "steps", "screen", "reaction", "lyrics", "game", "replay", "notice", "invite", "catalog", "fix", "collage", "censor", "any", "3d"].includes(topic) ? 1350 : topic.includes(".") ? 800 : guides.packages.includes(topic) ? 900 : 600), `the guide "${topic}" is long: a model pays for every word`);
	}
	const first = guides.get();
	assert.equal(first.ok, true);
	assert.match(first.text, /^A video is clips on tracks/);
	// Each whole job is named with what it is for, and not one operation to read about: a model reads every name it sees.
	for (const list of ["script", "short", "talk", "vlog", "day", "ad", "countdown", "facts", "tier", "versus", "wish", "trailer", "tale", "reply", "cast", "rating", "before", "quote", "join", "translate", "audio", "quiz", "chat", "green", "shorts", "versions", "change", "joke", "meme", "reaction", "photos", "beat", "velocity", "news", "steps", "screen", "lyrics", "game", "replay", "notice", "invite", "catalog", "fix", "collage", "censor", "any", "3d"]) assert.match(first.text, new RegExp(`\\n${list}: .+\\n`));
	assert.doesNotMatch(first.text, /Topics:|\nmedia:|\nAlso:/);
	const topics = guides.get("topics");
	// The agent's own topics come first; other packages add theirs after them.
	assert.match(topics.text, /^Topics: new, place, split, trim, cut, delete, move, text, volume, transform, undo, view, over, more \(speed, freeze, groups\)\.\n/);
	// What is needed less often is named by "more", each of them there.
	for (const topic of guides.own.slice(guides.own.indexOf("more") + 1)) assert.match(guides.get("more").text, new RegExp(`(^|[ ,])${topic}[,:]`, "m"), `"more" does not name "${topic}"`);
	assert.equal(guides.get("angle").topic, "angle");
	// It has a line for a package of every day and a few words for one that is rarely wanted, and no
	// more with every message of one. A new package that does not fit gets the line `also: `.
	assert.ok(first.text.length < 1500, `the first guide is long: ${first.text.length} characters, 1500 at most`);
	assert.ok(topics.text.length < 1000, `the list of the topics is long: ${topics.text.length} characters`);
	assert.match(topics.text, /\nAlso: .*export \(video, check, GIF\).*\.\nguide NAME lists what one has\.$/);
	for (const pack of guides.also.keys()) assert.ok(!topics.text.includes(`\n${pack}: `), `"${pack}" stands in the list of the topics twice`);
	// The four calls have a guide too, and what is asked for under another name is the list for it.
	for (const { name } of TOOLS) assert.match(guides.get(name).text, new RegExp(`^${name} is .*call`), name);
	assert.match(guides.get("read").text, /GET \/agent\/read/);
	assert.match(guides.get("check").text, /export\.check.* is the same[^]*\{"do":"export\.check"\}/);
	assert.deepEqual(guides.get("story"), guides.get("script"));
	for (const name of ["swap", "replace"]) assert.deepEqual(guides.get(name), guides.get("place.swap"));
	assert.match(guides.get("export").text, /^export: What to check before an export/);
	for (const pack of guides.packages) assert.ok(`${pack}: ${guides.about.get(pack)}`.length <= 75, `what "${pack}" is for is long`);
	assert.deepEqual(guides.operations.slice(0, 11), ["new", "place", "split", "trim", "cut", "delete", "move", "text", "volume", "transform", "undo"]);
	assert.equal(guides.get("agent.Split").topic, "split");
	// A word that is no topic: those that have it, by name and by what they say.
	assert.equal(guides.get("color").topic, "text.style");
	assert.match(guides.get("styles").topic, /^text\.styles$/);
	assert.match(guides.get("fill").why, /^There is no guide "fill"\. Maybe one of these has it: place\.fill, .*\btransform\b.*\. guide topics names all\.$/);
	assert.ok(guides.get("seconds").why.length < 200);
	assert.equal(guides.get("fly").why, `There is no guide "fly". The topics are: ${guides.listed}`);
	// Several in one call: each under its name, the unknown ones say so, and one twice is one.
	const both = guides.get("freeze, text.mark,fly,agent.Freeze,Text.Mark");
	assert.equal(both.topic, "freeze,text.mark,fly");
	assert.equal(both.text, `== freeze\n${guides.get("freeze").text}\n== text.mark\n${guides.get("text.mark").text}\n== fly\n${guides.get("fly").why}`);
	assert.deepEqual(guides.get(["split"]), guides.get("split"));
	// The topics of another package stand under its name, and one is found by its last part too.
	// Another package is one line of the first guide: the first line of its file. Its name answers what it has.
	const other = new Guides()
		.add("== start\nStart here.\n== cut\nCuts.\n== looks\nHow a clip looks.", "a")
		.add("Files of the project.\n== media.add\nAdds.\n== media.list\nLists.\n== media\nPaths count from an opened folder.", "b", [], "media")
		.add("== looks.add\nLooks.", "c", [], "looks");
	assert.equal(other.get().text, "Start here.");
	assert.equal(other.get("topics").text, "Topics: cut, looks.\nmedia: Files of the project.\nlooks: more operations.\nguide NAME lists what one has.");
	const has = "media: Files of the project.\nmedia has: add, list. Several: guide media.add,media.list.\nPaths count from an opened folder.";
	assert.equal(other.get("media").text, has);
	assert.equal(other.get("media.fly").text, `There is no "media.fly".\n${has}`);
	assert.equal(other.get("media.add").text, "Adds.");
	assert.equal(other.get("list").topic, "media.list");
	assert.equal(other.get("add").ok, false, "two packages have one");
	// A name that is a topic of the agents and a package answers both; a point after a topic of the agents is passed over.
	assert.equal(other.get("looks").text, "How a clip looks.\nlooks has: add. Ask for one as looks.add.");
	assert.equal(other.get("cut.fly").text, "Cuts.");
	assert.equal(other.get("fly").why, 'There is no guide "fly". The topics are: cut, looks. Packages: media, looks (guide with one\'s name lists what it has).');
	assert.throws(() => new Guides().add("One line.\nAnother.\n== media.add\nAdds.", "b", [], "media"), /stands before the first topic/);
	assert.equal(aboutOf("How things look: effects, masks, blending, and the transitions between clips. Each message works."), "How things look: effects, masks, blending.");
	assert.equal(aboutOf("How things move. Each message works on one `clip`."), "How things move.");
	// A message without a topic gets one from the row of its package's README.
	const readme = [
		"| Message | Fields | Does |",
		"|---|---|---|",
		"| `text.style` | `clip` or `track`, a look | A look for one text |",
		'| `text.fix` | `fixes`: `[["their","there"]]` | Writes a word another way. |',
		"| `text.fix` | `clip`, `text` | Other words for one text |",
		"| `media.add` | `path` | Not of this package |",
		"",
		"**A look** is any of `font`, `size`. A color is `\"#ffd60a\"`.",
	].join("\n");
	assert.deepEqual(rowsOf(readme, "text"), [
		["text.style", 'A look for one text. Fields: "clip" or "track", a look.\nA look is any of "font", "size".'],
		["text.fix", 'Writes a word another way. Fields: "fixes": [["their","there"]].\nOther words for one text. Fields: "clip", "text".'],
	]);
	// A table of two columns, and a row for two messages.
	assert.deepEqual(rowsOf("| Message | Fields |\n|---|---|\n| `looks.cut`, `looks.join` | `at` in seconds |\n| `looks.read` | What the clips have |", "looks"), [
		["looks.cut", '"at" in seconds.'],
		["looks.join", '"at" in seconds.'],
		["looks.read", "What the clips have."],
	]);
	if (guides.packages.includes("animation")) assert.match(guides.get("animation.set").text, /^"set", "value"; "at" when the setting has keys\.$/);
	// No message of a package is without a guide, but those the server asks for itself, and the hands of the page.
	const asked = ["media.of", "media.name", "media.lost", "media.plan", "media.full", "text.when", "model.drag"];
	// Those of a panel are for the page (contracts/features.md, "A panel").
	const page = ["panel", "press", "typed", "moved", "drop"];
	for (const pack of guides.packages) {
		const source = readFileSync(new URL(`../../${pack}/messages.blood`, import.meta.url), "utf8");
		for (const [, name] of source.matchAll(/^ {8}"(\w+)" => /gm)) if (!page.includes(name) && !asked.includes(`${pack}.${name}`)) assert.equal(guides.get(`${pack}.${name}`).topic, `${pack}.${name}`, `there is no guide for "${pack}.${name}"`);
	}
	// What another package will do is said in one line until that package is there.
	const waits = (text, packages) => new Map(topicsOf(text, "sample", packages).map(([topic, body]) => [topic, body])).get("zoom");
	const sample = "== zoom\nGrows.\n[motion] Over time: guide motion.\n[no motion] Over time has no operation yet.\n#{\"do\":\"new\"}";
	assert.equal(waits(sample, []), "Grows.\nOver time has no operation yet.");
	assert.equal(waits(sample, ["motion"]), "Grows.\nOver time: guide motion.");
	// What a model reads on every call.
	assert.deepEqual(
		TOOLS.map((tool) => tool.name),
		["read", "do", "check", "guide"],
	);
	assert.ok(JSON.stringify(TOOLS).length < 1500, `the list of tools is ${JSON.stringify(TOOLS).length} bytes`);
	// What is rarely wanted shares one line, in a few words; its own line is read under its name.
	other.add("Turns a clip into a film.\nalso: GIF, film\n== export.make\nMakes.", "d", [], "export");
	assert.equal(other.get("topics").text, "Topics: cut, looks.\nmedia: Files of the project.\nlooks: more operations.\nAlso: export (GIF, film).\nguide NAME lists what one has.");
	assert.equal(other.get("export").text, "export: Turns a clip into a film.\nexport has: make. Ask for one as export.make.");
	assert.throws(() => new Guides().add("A.\nalso: more words than fit in it\n== e.f\nG.", "e", [], "e"), /longer than 24/);
});

test("an operation that finds everything as it asks for stops nothing", TIME, async (t) => {
	const { agents } = await start(t);
	let got = await agents.tool("do", { ops: [{ do: "new", name: "Same" }, TAKE, { do: "split", clip: "take", at: 3 }, { do: "volume", clip: "take", db: -6 }] });
	assert.equal(got.ok, true);
	// What is so already stops nothing, also in a list that is one step.
	for (const one of [false, true]) {
		const db = one ? -5 : -4;
		got = await agents.tool("do", { one, ops: [{ do: "volume", clip: "take", db: one ? -4 : -6 }, { do: "volume", clip: "a1", db }, { do: "volume", clip: "take", db }] });
		assert.equal(got.text, "1 volume: ok, nothing changed: it was so already\n2 volume: ok clip=a1\n3 volume: ok clip=take");
		assert.deepEqual([got.ok, got.done, got.results[0].got], [true, 3, { unchanged: true }]);
	}
	// Nothing but such steps: nothing is stored, and there is no step to take back.
	got = await agents.tool("do", { one: true, ops: [{ do: "volume", clip: "take", db: -5 }] });
	assert.deepEqual([got.ok, got.text], [true, "1 volume: ok, nothing changed: it was so already"]);
	got = await agents.tool("do", { ops: [{ do: "split", at: 2 }] });
	assert.equal(got.text, '1 split: "clip" is missing. Send the id of a clip, as {"clip":"a1"}: read lists them.');
});

test("an agent's four calls: a project, a list that stops at its first refusal, read, check and guide", TIME, async (t) => {
	const { agents, root, rooms } = await start(t);
	let got = await agents.tool("read");
	assert.deepEqual(got, { ok: false, why: 'There is no project yet. Send do with {"ops":[{"do":"new","name":"My short","shape":"tall"}]}.' });
	got = await agents.tool("do", {
		ops: [{ do: "new", name: "My short", shape: "tall" }, TAKE, { do: "split", clip: "take", at: 3 }, { do: "split", clip: "take", at: 30 }, { do: "volume", clip: "take", db: -6 }],
	});
	assert.equal(got.ok, false);
	assert.equal(got.project, "my-short");
	assert.equal(got.done, 3);
	assert.equal(
		got.text,
		[
			"1 new: ok project=my-short",
			"2 place: ok clip=take",
			"3 split: ok left=take right=a1",
			'4 split: The clip "take" plays from 0 to 3 s. Send "at" between them, in seconds.',
			"Stopped at 4 of 5. 1 to 3 are done. 1 after it was not run.",
		].join("\n"),
	);
	assert.deepEqual(got.results[2], { ok: true, do: "split", got: { left: "take", right: "a1" } });

	got = await agents.tool("read");
	assert.equal(got.ok, true);
	assert.equal(got.clips, 2);
	assert.equal(
		got.text,
		"project my-short\nscene s: 1080 x 1920, 20 s, gaps on main close\ntrack main (main), clips: take video 0-3 of recording from 95 | a1 video 3-20 of recording from 98",
	);
	got = await agents.tool("check", { project: "my-short" });
	assert.deepEqual({ ok: got.ok, problems: got.problems, text: got.text }, { ok: true, problems: 0, text: unbrought('2 clips play it, the first is "take"') });

	// What a small model sends instead of the plain form.
	got = await agents.tool("do", { do: "volume", clip: "take", db: "-6" });
	assert.equal(got.text, "1 volume: ok clip=take");
	// Three or more that did the same are one line.
	const long = await agents.tool("do", { ops: [-1, -2, -3, -6].map((db) => ({ do: "volume", clip: "take", db })) });
	assert.equal(long.text, "1 to 4 volume: ok clip=take", long.text);
	const many = await agents.tool("do", { ops: [...[-1, -6].map((db) => ({ do: "volume", clip: "take", db })), { do: "volume", clip: "a1", db: -6 }] });
	assert.equal(many.text, "1 to 3 volume: ok clip=take, take, a1", many.text);
	await agents.tool("do", { ops: [{ do: "volume", clip: "a1", db: 0 }] });
	got = await agents.tool("do", { ops: '[{"do":"transform","clip":"take","scale":1.2}]' });
	assert.equal(got.text, "1 transform: ok clip=take");
	got = await agents.tool("do", { ops: [{ do: "delete", clip: "a1", ripple: 0 }] });
	assert.equal(got.text, '1 delete: "ripple" is true or false, as "ripple":true.');
	got = await agents.tool("do", { ops: [{ do: "fly", clip: "take" }] });
	assert.match(got.text, /^1 fly: There is no operation "fly"\. The operations are: new, place, split, trim, cut, delete, move, text, volume, transform, undo[.,]/);
	got = await agents.tool("do", { ops: [{ do: "check" }, { do: "new", name: "Late" }] });
	assert.match(got.text, /^1 check: ok problems=0 duration=20 findings=1\n.*\n.* is missing: .*\n2 new: "new" is the first operation of a list, and there is one\.\nStopped at 2 of 2\. 1 is done\.$/);
	got = await agents.tool("do", {});
	assert.match(got.why, /^Send "ops": a list of operations, as /);
	got = await agents.tool("read", { project: "none" });
	assert.equal(got.why, 'There is no project "none". Send "project" with one of: my-short.');
	got = await agents.tool("read", { scene: "none" });
	assert.equal(got.why, 'There is no such scene. Leave "scene" out for the one that is open.');
	got = await agents.tool("fly");
	assert.equal(got.why, 'There is no "fly". There are read, do, check and guide.');

	// Its own steps back and forth, and nothing more than it made.
	got = await agents.tool("do", { ops: [{ do: "undo" }, { do: "undo" }, { do: "redo" }] });
	assert.match(got.text, /^1 undo: ok\nTook back \d+ ".+": .+\.\nThe next undo takes \d+ ".+\.\n2 undo: ok\nTook back .+\n.+\n3 redo: ok\nDid again \d+ ".+\.\nThe next redo does \d+ ".+\.$/);
	got = await agents.tool("read");
	// What is set on a clip and is not as usual shows on its part of the line.
	assert.match(got.text, /track main \(main\), clips: take video 0-3 of recording from 95 volume -6 dB \| a1 video 3-20 of recording from 98$/);
	const room = await rooms.open("my-short");
	assert.equal((await room.flush()).ok, true);
	const stored = JSON.parse(await fileText(root, "my-short"));
	assert.equal(stored.metadata.name, "My short");
	assert.deepEqual(
		stored.scenes[0].tracks.main.elements.map((clip) => clip.id),
		["take", "a1"],
	);

	// A second project: now the agent has to say which.
	got = await agents.tool("do", { ops: [{ do: "new", name: "My short" }] });
	assert.equal(got.text, "1 new: ok project=my-short-2");
	got = await agents.tool("read");
	assert.equal(got.why, 'There are 2 projects. Send "project" with one of: my-short, my-short-2.');
	got = await agents.tool("read", { project: "my-short-2" });
	assert.equal(got.text, "project my-short-2\nscene s: 1920 x 1080, 0 s, gaps on main close\ntrack main (main): empty");
});

test("every sample line of the guides runs, in the order of the topics", TIME, async (t) => {
	const { agents } = await start(t);
	const guides = loadGuides();
	// The agents' own topics, which tell one story. Another package holds its samples by a test of its own.
	for (const topic of guides.names.filter((name) => !name.includes("."))) {
		// What a topic's operations need is made first: an agent never reads these lines.
		for (const example of [...guides.before(topic), ...guides.examples(topic)]) {
			// Nobody draws the film or listens here: films.test.mjs and check/subjects do.
			if ((example.do === "view" && "at" in example) || example.do === "text.hear") continue;
			// There are no files here to take a picture from.
			const got = await agents.tool("do", { ops: [example.do === "freeze" ? { ...example, image: "still" } : example] });
			assert.equal(got.ok, true, `${topic}: ${JSON.stringify(example)} -> ${got.text ?? got.why}\n${(await agents.tool("read")).text}`);
		}
	}
	const read = await agents.tool("read");
	t.diagnostic(read.text);
	assert.match(read.text, /hook text 0\.5-2\.5 "WAIT FOR IT"/);
	assert.match(read.text, / angle 2 of 2/, "the last piece of the multicam clip shows the second camera");
});

test("the operations of another feature package run by their full name, and its topics are in the list", TIME, async (t) => {
	const { agents } = await start(t);
	const guides = loadGuides();
	if (!guides.topics.has("animation.keys")) return t.skip("there is no package animation with a guide");
	const first = await agents.tool("guide", { topic: "topics" });
	assert.match(first.text, /\nanimation: .+\n/);
	assert.match((await agents.tool("guide", { topic: "animation" })).text, /(^|\n)animation has: [a-z, ]*keys[.,]/);
	assert.equal((await agents.tool("guide", { topic: "keys" })).topic, "animation.keys");
	assert.equal((await agents.tool("guide", { topic: "animation.keys" })).ok, true);
	// A name with a dash is the one with a line below, and a package's operation goes by its full name.
	let got = await agents.tool("do", { ops: [{ do: "new", name: "Moves" }, TAKE, { do: "animation.set", clip: "take", set: "opacity", value: 0.5 }] });
	assert.equal(got.ok, true, got.text);
	got = await agents.tool("do", { ops: [{ do: "note", text: "Too dark?", start: 2 }, { do: "resolve-note", note: "n1" }] });
	assert.equal(got.text, "1 note: ok note=n1\n2 resolve_note: ok note=n1");
	// A wrong kind of value in a field of that package is refused by the field's name.
	got = await agents.tool("do", { ops: [{ do: "animation.set", clip: "take", set: "opacity", value: 0.25, over: "maybe" }] });
	assert.equal(got.text, '1 animation.set: "over" is true or false, as "over":true.');
	const read = await agents.tool("read");
	assert.match(read.text, /take video 0-20 of recording from 95 opacity 0\.5/);
});

test("undo says what it took, takes several, or one out of the middle", TIME, async (t) => {
	const { agents, rooms } = await start(t);
	const ask = (...ops) => agents.tool("do", { ops }).then((got) => got.text);
	await ask({ do: "new", name: "Back" });
	const texts = [["hook", "WAIT FOR IT, it is worth waiting for"], ["end", "Bye"]].map(([id, text], i) => ({ do: "place", text, id, start: i * 3, duration: 2 }));
	await ask(...texts, { do: "transform", clip: "hook", y: -100 }, { do: "transform", clip: "end", y: -200 }, { do: "transform", clip: "hook", y: -300 });
	const room = await rooms.open("back");
	// A field that went and came back can stand at another place of its record.
	const whole = () => JSON.parse(textOf(room.host));
	const start_ = whole();
	const y = (id) => {
		const { tracks } = JSON.parse(textOf(room.host)).scenes[0];
		return [tracks.main, ...tracks.overlay].flatMap((track) => track.elements).find((clip) => clip.id === id).params["transform.positionY"];
	};
	assert.match(await ask({ do: "undo", list: true }), /^1 undo: ok\n5 ".+": hook "WAIT FOR IT, it is worth\.\.\."\n4 ".+": end "Bye"\n3 .+\n2 .+\n1 .+$/);
	// The fourth of five: the others stay.
	assert.match(await ask({ do: "undo", step: 4 }), /^1 undo: ok\nTook back 4 ".+": end "Bye"\.\nThe next undo takes 5 ".+\.$/);
	assert.deepEqual([y("hook"), y("end") ?? 0], [-300, 0]);
	assert.match(await ask({ do: "redo" }), /^1 redo: ok\nDid again 4 ".+\.\nNothing is left to redo\.$/);
	assert.deepEqual(whole(), start_);
	// What a later step changed too is refused, and that step is named.
	assert.match(await ask({ do: "undo", step: 3 }), /^1 undo: Step 3 ".+" can't be taken back: your step 5 ".+": hook ".+" changed the same later\. Take that one back first, or leave this one\.$/);
	assert.deepEqual(whole(), start_);
	// Several at once, the newest first, and forward again.
	assert.match(await ask({ do: "undo", steps: 3 }), /^1 undo: ok\nTook back 4 ".+; 5 ".+; 3 ".+\.\nThe next undo takes 2 ".+\.$/);
	assert.match(await ask({ do: "redo", steps: 3 }), /^1 redo: ok\nDid again 3 ".+; 5 ".+; 4 ".+\.\nNothing is left to redo\.$/);
	assert.deepEqual(whole(), start_);
	assert.match(await ask({ do: "undo", steps: 9 }), /^1 undo: There are only 5 steps to undo\.$/);
	assert.match(await ask({ do: "undo", step: 12 }), /^1 undo: You have no step 12 to take back\. You have: 4 ".+\.$/);
	assert.match(await ask({ do: "undo", clip: "hook" }), /^1 undo: "clip" means nothing here\. undo takes "step":4/);
	assert.match(await ask({ do: "undo", steps: 0 }), /"steps" is how many steps to undo/);
	// Another writer changed it: nobody's step of this agent is to blame, and none of the three goes.
	const other = await agents.tool("do", { ops: [{ do: "transform", clip: "end", y: 50 }] }, "someone");
	assert.equal(other.ok, true, other.text);
	const now = whole();
	assert.match(await ask({ do: "undo", steps: 3 }), /^1 undo: Step 4 ".+" can't be taken back: .+somebody changed it since\. Leave it as it is\.\nSince your last call another program changed this:\nend \(text "Bye"\): transform\.positionY -200 -> 50$/);
	assert.match(await ask({ do: "undo", step: 5 }), /^1 undo: ok/);
	assert.match(await ask({ do: "redo" }), /^1 redo: ok/);
	assert.deepEqual(whole(), now);
});

test('a list with "one" is one step: one undo takes all of it back', TIME, async (t) => {
	const { agents, rooms } = await start(t);
	await agents.tool("do", { ops: [{ do: "new", name: "One" }] });
	const room = await rooms.open("one");
	const before = textOf(room.host);
	const list = [TAKE, { do: "split", clip: "take", at: 3 }, { do: "volume", clip: "a1", db: -6 }, { do: "place", text: "WAIT FOR IT", duration: 2, id: "hook" }];
	let got = await agents.tool("do", { one: true, label: "A short", ops: list });
	assert.equal(got.text, "1 place: ok clip=take\n2 split: ok left=take right=a1\n3 volume: ok clip=a1\n4 place: ok clip=hook");
	assert.equal(room.delivered, 1, "the list is one step of the log");
	assert.notEqual(textOf(room.host), before);
	got = await agents.tool("do", { ops: [{ do: "undo" }] });
	assert.equal(got.ok, true);
	assert.equal(textOf(room.host), before);

	// It stops at a refusal too, and what was done before it is the step.
	got = await agents.tool("do", { one: true, ops: [TAKE, { do: "split", clip: "take", at: 99 }, { do: "volume", clip: "take", db: -6 }] });
	assert.equal(got.ok, false);
	assert.equal(got.done, 1);
	assert.match(got.text, /\nStopped at 2 of 3\. 1 is done\. 1 after it was not run\.$/);
	assert.equal(room.delivered, 3);
	got = await agents.tool("do", { one: true, ops: [{ do: "undo" }, { do: "split", clip: "take", at: 3 }] });
	assert.match(got.text, /^1 undo: "undo" can't be in a list with "one"\. Send it alone\.\n/);
	// The same list, each operation a step of its own.
	got = await agents.tool("do", { ops: [{ do: "undo" }, ...list] });
	assert.equal(got.ok, true, got.text);
	assert.equal(room.delivered, 8);
	// Alone it goes, also with "one".
	for (const name of ["undo", "redo"]) {
		got = await agents.tool("do", { one: true, ops: [{ do: name }] });
		assert.equal(got.ok, true, got.text);
	}
});

test("a person's undo takes back what an agent did in one call, and only then their own step", TIME, async (t) => {
	const { agents, rooms } = await start(t);
	agents.nameOf = () => "Helper";
	await agents.tool("do", { ops: [{ do: "new", name: "Both" }, TAKE] });
	const room = await rooms.open("both");
	const seat = makeSeat(rooms, "both", "tab-1");
	t.after(() => seat.leave());
	await seat.join();
	const [first] = JSON.parse(textOf(seat.host)).scenes;
	const named = (name) => [{ do: "setClip", scene: first.id, id: "take", set: "name", to: name }];
	assert.equal(seat.run("Rename", named("mine")).ok, true);
	await seat.settled();
	const mine = textOf(room.host);
	const got = await agents.tool("do", { ops: [{ do: "split", clip: "take", at: 3 }, { do: "volume", clip: "a1", db: -6 }] });
	assert.equal(got.ok, true, got.text);
	const theirs = textOf(room.host);
	await soon(new Promise((done) => setTimeout(function look() { textOf(seat.host) === theirs ? done() : setTimeout(look, 10); }, 10)), "the page to have it", 5000);
	assert.deepEqual(seat.host.past().done.map(({ by }) => by), ["Helper", undefined]);
	assert.equal(seat.undo().ok, true);
	await seat.settled();
	assert.equal(textOf(room.host), mine, "both steps of the call went with one undo");
	// The agent has nothing to take back any more.
	assert.match((await agents.tool("do", { ops: [{ do: "undo", list: true }] })).text, /place|Place/);
	assert.equal(seat.redo().ok, true);
	await seat.settled();
	assert.equal(textOf(room.host), theirs);
	assert.equal(seat.undo().ok && seat.undo().ok, true);
	await seat.settled();
	assert.notEqual(textOf(room.host), mine);
});

test("two agents at once never end with one id: the second one is made again", TIME, async (t) => {
	const { agents, rooms } = await start(t);
	await agents.tool("do", { ops: [{ do: "new", name: "Both" }] }, "one");
	// Both have a seat, and the same project.
	await agents.tool("read", {}, "two");
	const ROUNDS = 20;
	const ids = new Set();
	for (let i = 0; i < ROUNDS; i += 1) {
		const [a, b] = await soon(
			Promise.all([
				agents.tool("do", { ops: [{ do: "place", text: `One ${i}`, duration: 1, start: 4 * i }] }, "one"),
				agents.tool("do", { ops: [{ do: "place", text: `Two ${i}`, duration: 1, start: 4 * i + 2 }] }, "two"),
			]),
			"both agents to be answered",
		);
		assert.equal(a.ok, true, a.text);
		assert.equal(b.ok, true, b.text);
		ids.add(a.results[0].got.clip);
		ids.add(b.results[0].got.clip);
	}
	assert.equal(ids.size, ROUNDS * 2, "two clips got one id");
	t.diagnostic(`made again: ${agents.again} of ${ROUNDS * 2} operations`);
	assert.ok(agents.again >= 1, "no operation met another one: the check checked nothing");
	// Both the same id on purpose, in one list each: the later one is told so, and nothing of its list is done.
	const later = (id) => agents.tool("do", { one: true, ops: [{ do: "place", media: "song", kind: "audio", duration: 3, start: 10, id }] }, "two");
	const [x, y] = await Promise.all([
		agents.tool("do", { one: true, ops: [{ do: "place", media: "song", kind: "audio", duration: 3, id: "song" }, { do: "volume", clip: "song", db: -12 }] }, "one"),
		later("song"),
	]);
	const refused = [x, y].filter((said) => !said.ok);
	assert.equal(refused.length, 1, `${x.text}\n${y.text}`);
	assert.match(refused[0].text, /There is a clip "song" already, from /);
	assert.equal((await later("song-again")).ok, true);
	const room = await rooms.open("both");
	const stored = JSON.parse(textOf(room.host));
	const all = [...stored.scenes[0].tracks.overlay, stored.scenes[0].tracks.main, ...stored.scenes[0].tracks.audio].flatMap((track) => track.elements.map((clip) => clip.id));
	assert.equal(all.length, ROUNDS * 2 + 2);
	assert.equal(new Set(all).size, all.length);
	const read = await agents.tool("read", {}, "one");
	assert.equal(read.clips, ROUNDS * 2 + 2);
	assert.equal((await agents.tool("check", {}, "two")).ok, true);
});

test("a step the log refuses each time is told, with what to send", TIME, async (t) => {
	const { agents, rooms } = await start(t);
	await agents.tool("do", { ops: [{ do: "new", name: "Gap" }, TAKE, { do: "split", clip: "take", at: 3 }, { do: "split", clip: "a1", at: 6 }] });
	const room = await rooms.open("gap");
	const before = textOf(room.host);
	// Each step arrives as one of a writer who saw another clip there.
	const propose = room.host.propose.bind(room.host);
	room.host.propose = (bytes) => {
		const step = JSON.parse(new TextDecoder().decode(bytes));
		for (const one of step.back) if (one.value) one.value.name = "another";
		return propose(new TextEncoder().encode(JSON.stringify(step)));
	};
	const got = await agents.tool("do", { ops: [{ do: "delete", clip: "a1", ripple: false }, { do: "volume", clip: "a2", db: -6 }] });
	assert.equal(got.ok, false);
	assert.match(got.text, /^1 delete: The editor refused this \(clip "a1" in "s" changed in the meantime\)\. Nothing changed\. Call read, then send it again\.\nStopped at 1 of 2\. 1 after it was not run\.$/);
	assert.equal(agents.again, 2);
	assert.equal(textOf(room.host), before);
	const read = await agents.tool("read");
	assert.match(read.text, /track main \(main\), clips: take video 0-3 of recording from 95 \| a1 video 3-6 of recording from 98 \| a2 video 6-20 of recording from 101$/);
	room.host.propose = propose;
	// An agent that asks for the gap gets it.
	assert.equal((await agents.tool("do", { ops: [{ do: "delete", clip: "a1", ripple: false }] })).text, "1 delete: ok deleted=a1");
	assert.match((await agents.tool("read")).text, /track main \(main\), clips: take video 0-3 of recording from 95 \| a2 video 6-20 of recording from 101$/);
	assert.equal((await agents.tool("do", { ops: [{ do: "undo" }] })).ok, true);
	// Without the field the gap closes, as it does for a person here.
	const closed = await agents.tool("do", { ops: [{ do: "delete", clip: "a1" }] });
	assert.equal(closed.text, "1 delete: ok deleted=a1");
	assert.match((await agents.tool("read")).text, /track main \(main\), clips: take video 0-3 of recording from 95 \| a2 video 3-17 of recording from 101$/);
});

// Over HTTP

function ask(url, { method = "GET", headers = {}, body } = {}) {
	return new Promise((resolve, reject) => {
		const sent = request(url, { method, headers }, (response) => {
			const parts = [];
			response.on("data", (part) => parts.push(part));
			response.on("end", () => {
				const text = Buffer.concat(parts).toString("utf8");
				resolve({ status: response.statusCode, headers: response.headers, json: text ? JSON.parse(text) : null });
			});
		});
		sent.on("error", reject);
		sent.end(body);
	});
}

const post = (url, value, headers = {}) => ask(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(value) });

test("the four calls over HTTP, for this computer only and for no other site", TIME, async (t) => {
	const { agents, rooms } = await start(t);
	const web = await serve(rooms, { also: [agentHandler(agents)] });
	t.after(() => web.close());
	const at = `${web.at}/agent`;

	let got = await ask(at);
	assert.equal(got.status, 200);
	assert.match(got.json.text, /^A video is clips on tracks/);
	assert.match(got.json.text, /\nThere is no project yet: every list begins with \{"do":"new","name":"My short","shape":"tall"\}\.\n/);
	// Over HTTP the first guide says where the four calls are; a guide on a topic does not.
	assert.match(got.json.text, /\nOver HTTP: GET \/agent\/read, POST \/agent\/do with \{"ops":\[\.\.\.\]\}, GET \/agent\/check, GET \/agent\/guide\/TOPIC\.$/);
	assert.doesNotMatch((await agents.tool("guide")).text, /HTTP/);
	got = await ask(`${at}/guide?topic=cut`);
	assert.match(got.json.text, /\{"do":"cut","from":6,"to":8\.5\}/);
	assert.doesNotMatch(got.json.text, /HTTP/);
	got = await ask(`${at}/guide/cut`);
	assert.equal(got.json.topic, "cut");
	// Operations posted to the first address are done, not answered with the guide.
	got = await post(at, { ops: [{ do: "new", name: "Web" }, { ...TAKE, duration: 8 }] });
	assert.deepEqual({ status: got.status, ok: got.json.ok, project: got.json.project, done: got.json.done }, { status: 200, ok: true, project: "web", done: 2 });
	const checked = `1 check: ok problems=0 duration=8 findings=1\n${unbrought('the clip "take" plays it')}`;
	got = await post(at, [{ do: "check" }]);
	assert.equal(got.json.text, checked);
	got = await post(`${at}/do`, { ops: [{ do: "check" }] });
	assert.equal(got.json.text, checked);
	assert.doesNotMatch((await ask(at)).json.text, /no project yet/);
	got = await ask(`${at}/read`);
	assert.equal(got.json.text, "project web\nscene s: 1920 x 1080, 8 s, gaps on main close\ntrack main (main), clips: take video 0-8 of recording from 95");
	got = await post(`${at}/read`, { project: "web", scene: "s" });
	assert.equal(got.json.clips, 1);
	got = await ask(`${at}/check?project=web`);
	assert.equal(got.json.text, unbrought('the clip "take" plays it'));
	// A bare list, from a program with a name of its own: it has its own undo.
	got = await post(`${at}/do?agent=other`, [{ do: "place", text: "Hi", duration: 1, id: "hi" }]);
	assert.equal(got.json.text, "1 place: ok clip=hi");
	got = await post(`${at}/do`, { ops: [{ do: "undo" }, { do: "undo" }, { do: "undo" }] });
	assert.match(got.json.text, /^1 undo: ok\nTook back 1 ".+\.\nNothing is left to undo\.\n2 undo: There is nothing to undo\.\nStopped at 2 of 3\. 1 is done\. 1 after it was not run\.\nSince your last call another program changed this:\n\+ hi \(text "Hi"\) on "Text track", 0-1 s$/);
	got = await ask(`${at}/read`);
	assert.match(got.json.text, /hi text 0-1 "Hi"\ntrack main \(main\): empty$/);

	// What is no call.
	got = await ask(`${at}/fly`);
	assert.deepEqual({ status: got.status, ok: got.json.ok, why: got.json.why }, { status: 404, ok: false, why: 'There is no "fly" here. There are read, do, check and guide.' });
	// An operation or a topic as an address: the answer is the call.
	got = await ask(`${at}/media/list`);
	assert.equal(got.json.why, '"media.list" is an operation. POST /agent/do with {"ops":[{"do":"media.list","folders":true}]}.');
	got = await post(`${at}/split`, { clip: "hi", at: 1 });
	assert.deepEqual({ status: got.status, why: got.json.why }, { status: 404, why: '"split" is an operation. POST /agent/do with {"ops":[{"clip":"hi","at":1,"do":"split"}]}.' });
	assert.equal((await ask(`${at}/script`)).json.why, '"script" is a topic of the guide. GET /agent/guide/script.');
	assert.equal((await ask(`${at}/media`)).json.why, '"media" is a topic of the guide. GET /agent/guide/media.');
	assert.equal((await agents.tool("cut")).why, '"cut" is an operation. Send do with {"ops":[{"do":"cut","from":6,"to":8.5}]}.');
	got = await ask(`${at}/do`, { method: "POST", body: "{" });
	assert.equal(got.status, 400);
	assert.match(got.json.why, /^The body is not JSON\./);
	got = await ask(`${at}/do`, { method: "PUT", body: "{}" });
	assert.equal(got.status, 405);
	got = await post(`${at}/do`, { ops: [{ do: "text", clip: "x", text: "y".repeat(1100000) }] });
	assert.equal(got.status, 413);
	assert.equal(got.json.why, "This is too large for an agent's call.");
	got = await post(`${at}/do?agent=a%20b`, { ops: [{ do: "undo" }] });
	assert.equal(got.json.why, "The name of an agent is letters, digits and dashes, 32 at most.");

	// A page of another site, and a name that points to this computer.
	for (const headers of [{ origin: "https://example.com" }, { "sec-fetch-site": "cross-site" }, { host: "example.com" }, { host: `example.com:${web.port}`, origin: `http://example.com:${web.port}` }]) {
		for (const path of ["/read", "/guide", "/mcp", ""]) {
			got = path === "/mcp" ? await post(`${at}${path}`, { jsonrpc: "2.0", id: 1, method: "tools/list" }, headers) : await ask(`${at}${path}`, { headers });
			assert.equal(got.status, 403, `${JSON.stringify(headers)} ${path}`);
			assert.equal(got.json.ok, false);
		}
		got = await post(`${at}/do`, { ops: [TAKE] }, headers);
		assert.equal(got.status, 403);
	}
	got = await ask(`${at}/read`, { headers: { host: `localhost:${web.port}`, origin: `http://localhost:${web.port}`, "sec-fetch-site": "same-origin" } });
	assert.equal(got.status, 200);
	assert.match(got.json.text, /track main \(main\): empty$/, "a refused call changed the project");
});

test("the protocol over HTTP: four tools, each program an agent of its own", TIME, async (t) => {
	const { agents, rooms } = await start(t);
	const web = await serve(rooms, { also: [agentHandler(agents)] });
	t.after(() => web.close());
	const at = `${web.at}/agent/mcp`;
	const hello = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "check", version: "1" } } };
	const call = (id, name, args) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });

	let got = await post(at, hello);
	assert.equal(got.status, 200);
	assert.equal(got.json.result.protocolVersion, "2025-06-18");
	assert.deepEqual(got.json.result.capabilities, { tools: {} });
	assert.equal(got.json.result.serverInfo.name, "bopcut");
	const first = { "mcp-session-id": got.headers["mcp-session-id"] };
	assert.match(first["mcp-session-id"], /^[0-9a-f-]{36}$/);
	got = await post(at, { jsonrpc: "2.0", method: "notifications/initialized" }, first);
	assert.deepEqual({ status: got.status, json: got.json }, { status: 202, json: null });
	got = await post(at, { jsonrpc: "2.0", id: 2, method: "tools/list" }, first);
	assert.deepEqual(got.json.result.tools, TOOLS);
	got = await post(at, { jsonrpc: "2.0", id: 3, method: "ping" }, first);
	assert.deepEqual(got.json, { jsonrpc: "2.0", id: 3, result: {} });

	got = await post(at, call(4, "guide", { topic: "split" }), first);
	assert.equal(got.json.result.isError, false);
	assert.match(got.json.result.content[0].text, /\{"do":"split","clip":"take","at":3\}/);
	got = await post(at, call(5, "do", { ops: [{ do: "new", name: "Chat", shape: "square" }, TAKE, { do: "split", clip: "take", at: 3 }] }), first);
	assert.deepEqual(got.json, {
		jsonrpc: "2.0",
		id: 5,
		result: { content: [{ type: "text", text: "1 new: ok project=chat\n2 place: ok clip=take\n3 split: ok left=take right=a1" }], isError: false },
	});
	got = await post(at, call(6, "do", { ops: [{ do: "split", clip: "a1", at: 1 }] }), first);
	assert.deepEqual(got.json.result, {
		content: [{ type: "text", text: '1 split: The clip "a1" plays from 3 to 20 s. Send "at" between them, in seconds. At 1 s it is "take", from 0 to 3 s.' }],
		isError: true,
	});
	got = await post(at, call(7, "read", {}), first);
	assert.match(got.json.result.content[0].text, /^project chat\nscene s: 1080 x 1080, 20 s/);
	got = await post(at, call(8, "check", {}), first);
	assert.equal(got.json.result.content[0].text, unbrought('2 clips play it, the first is "take"'));

	// Another program: its undo is not the first one's.
	got = await post(at, { ...hello, params: { ...hello.params, protocolVersion: "1999-01-01" } });
	assert.equal(got.json.result.protocolVersion, "2025-06-18");
	const second = { "mcp-session-id": got.headers["mcp-session-id"] };
	assert.notEqual(second["mcp-session-id"], first["mcp-session-id"]);
	got = await post(at, call(9, "do", { ops: [{ do: "undo" }] }), second);
	assert.equal(got.json.result.content[0].text, "1 undo: There is nothing to undo.");
	// Many others come: only those that say nothing are forgotten.
	for (let i = 0; i < 70; i++) {
		await post(at, hello);
		if (i % 30 === 0) await post(at, { jsonrpc: "2.0", id: 3, method: "ping" }, first);
	}
	got = await post(at, call(10, "do", { ops: [{ do: "undo" }] }), first);
	assert.match(got.json.result.content[0].text, /^1 undo: ok\nTook back /);

	// What the protocol has and this server does not.
	got = await post(at, { jsonrpc: "2.0", id: 11, method: "resources/list" }, first);
	assert.equal(got.json.error.code, -32601);
	got = await post(at, call(12, "export", {}), first);
	assert.equal(got.json.error.code, -32602);
	got = await post(at, { id: 13, method: "tools/list" }, first);
	assert.equal(got.json.error.code, -32600);
	got = await post(at, [{ jsonrpc: "2.0", id: 14, method: "ping" }, { jsonrpc: "2.0", method: "notifications/cancelled" }], first);
	assert.deepEqual(got.json, [{ jsonrpc: "2.0", id: 14, result: {} }]);
	got = await ask(at, { method: "POST", headers: first, body: "{" });
	assert.deepEqual({ status: got.status, code: got.json.error.code }, { status: 400, code: -32700 });
	got = await ask(at, { headers: first });
	assert.equal(got.status, 405);
	got = await ask(at, { method: "DELETE", headers: first });
	assert.equal(got.status, 200);
});

// A process of its own

/** Starts run.js and speaks lines with it. */
function started(t, args) {
	const child = spawn(process.execPath, [RUN, ...args], { stdio: ["pipe", "pipe", "pipe"] });
	const waiting = new Map();
	const lines = [];
	const listeners = [];
	let rest = "";
	let errors = "";
	child.stdout.setEncoding("utf8");
	child.stdout.on("data", (chunk) => {
		rest += chunk;
		for (let end = rest.indexOf("\n"); end >= 0; end = rest.indexOf("\n")) {
			const line = rest.slice(0, end);
			rest = rest.slice(end + 1);
			lines.push(line);
			for (const listener of listeners.splice(0)) listener(line);
			let message = null;
			try {
				message = JSON.parse(line);
			} catch {
				// A line of the server, not of the protocol.
			}
			const id = message && !Array.isArray(message) ? message.id : undefined;
			if (waiting.has(id)) {
				waiting.get(id)(message);
				waiting.delete(id);
			}
		}
	});
	child.stderr.setEncoding("utf8");
	child.stderr.on("data", (chunk) => {
		errors += chunk;
	});
	const exited = new Promise((resolve) => child.on("exit", (code) => resolve(code)));
	t.after(() => child.kill());
	let count = 0;
	return {
		child,
		lines,
		exited,
		get errors() {
			return errors;
		},
		/** The next line it prints that `test` holds for. */
		line(test) {
			const found = lines.find(test);
			if (found) return Promise.resolve(found);
			return soon(
				new Promise((resolve) => {
					const look = (line) => (test(line) ? resolve(line) : listeners.push(look));
					listeners.push(look);
				}),
				`a line of the process (it said: ${errors})`,
			);
		},
		write(text) {
			child.stdin.write(text);
		},
		/** Sends a request and answers its reply. */
		ask(method, params) {
			count += 1;
			const id = count;
			const reply = new Promise((resolve) => waiting.set(id, resolve));
			child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params && { params }) })}\n`);
			return soon(reply, `the answer to ${method} (the process said: ${errors})`, 60000);
		},
		async tool(name, args = {}) {
			const reply = await this.ask("tools/call", { name, arguments: args });
			return reply.result;
		},
		async end() {
			child.stdin.end();
			return soon(exited, "the process to end", 60000);
		},
	};
}

const OWN = { timeout: 300000, skip: REAL && SHIPPED ? false : "needs the module that ships: set SHIP_WASM" };

test("the protocol over a process's input and output, with the projects in that process", OWN, async (t) => {
	const root = await tempRoot(t);
	const chat = started(t, ["mcp", "--root", root, "--wasm", SHIPPED]);
	const hello = await chat.ask("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "check", version: "1" } });
	assert.equal(hello.result.protocolVersion, "2024-11-05");
	assert.equal(hello.result.serverInfo.name, "bopcut");
	assert.equal(typeof hello.result.instructions, "string");
	chat.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
	assert.deepEqual((await chat.ask("tools/list")).result.tools, TOOLS);
	assert.match((await chat.tool("guide")).content[0].text, /^A video is clips on tracks/);
	let got = await chat.tool("do", { ops: [{ do: "new", name: "My short", shape: "tall" }, TAKE, { do: "cut", from: 6, to: 8.5 }, { do: "place", text: "WAIT FOR IT", duration: 2, id: "hook" }] });
	assert.deepEqual(got, { content: [{ type: "text", text: "1 new: ok project=my-short\n2 place: ok clip=take\n3 cut: ok shorter=2.5\n4 place: ok clip=hook" }], isError: false });
	got = await chat.tool("read");
	assert.match(got.content[0].text, /^project my-short\nscene s: 1080 x 1920, 17\.5 s, gaps on main close\n/);
	assert.match(got.content[0].text, /hook text 0-2 "WAIT FOR IT"/);
	got = await chat.tool("check");
	assert.deepEqual(got, { content: [{ type: "text", text: unbrought('2 clips play it, the first is "take"') }], isError: false });
	// A line that is no message is told, and the next one is answered.
	chat.write("this is no JSON\n");
	const bad = JSON.parse(await chat.line((line) => line.includes("-32700")));
	assert.deepEqual(bad, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "This line is not JSON." } });
	assert.deepEqual((await chat.ask("ping")).result, {});
	assert.equal(await chat.end(), 0, chat.errors);
	// It stored the project and let go of the folder.
	const stored = JSON.parse(await fileText(root, "my-short"));
	assert.equal(stored.scenes[0].tracks.main.elements.length, 2);
	assert.equal(chat.lines.every((line) => line.startsWith("{")), true, "something that is no message was printed");
});

test("the server as run.js starts it, and the protocol passed on to it by another process", OWN, async (t) => {
	const root = await tempRoot(t);
	const server = started(t, ["--root", root, "--wasm", SHIPPED, "--port", "0"]);
	const said = await server.line((line) => line.startsWith("agents "));
	const at = said.slice("agents ".length).trim();
	assert.match(at, /^http:\/\/127\.0\.0\.1:\d+\/agent$/);
	assert.match(await server.line((line) => line.startsWith("steps ")), /^steps +http:\/\/127\.0\.0\.1:\d+\/steps$/);
	let got = await post(`${at}/do`, { ops: [{ do: "new", name: "Served" }, TAKE] });
	assert.equal(got.json.text, "1 new: ok project=served\n2 place: ok clip=take");

	const chat = started(t, ["mcp", "--url", at.slice(0, -"/agent".length), "--agent", "chat"]);
	await chat.ask("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "check", version: "1" } });
	assert.deepEqual((await chat.ask("tools/list")).result.tools, TOOLS);
	let told = await chat.tool("read");
	assert.equal(told.content[0].text, "project served\nscene s: 1920 x 1080, 20 s, gaps on main close\ntrack main (main), clips: take video 0-20 of recording from 95");
	told = await chat.tool("do", { ops: [{ do: "split", clip: "take", at: 3 }, { do: "undo" }] });
	assert.equal(told.isError, false);
	assert.match(told.content[0].text, /^1 split: ok left=take right=a1\n2 undo: ok\nTook back \d+ ".+": a1, take\./);
	// The other program's step is not this one's to undo.
	told = await chat.tool("do", { ops: [{ do: "undo" }] });
	assert.equal(told.content[0].text, "1 undo: There is nothing to undo.");
	got = await ask(`${at}/read`);
	assert.match(got.json.text, /track main \(main\), clips: take video 0-20 of recording from 95$/);

	// The server stops: the project is stored, and the chat program is told what to do.
	server.child.kill("SIGTERM");
	await soon(server.exited, "the server to stop", 60000);
	told = await chat.tool("read");
	assert.equal(told.isError, true);
	assert.match(told.content[0].text, /^The editor does not answer at http:\/\/127\.0\.0\.1:\d+\. Ask the person to start it, then call again\.$/);
	assert.equal(await chat.end(), 0, chat.errors);
	// Windows ends a program at once: the steps are in its log then, and not in the text yet.
	if (process.platform === "win32") return;
	const stored = JSON.parse(await fileText(root, "served"));
	assert.deepEqual(
		stored.scenes[0].tracks.main.elements.map((clip) => clip.id),
		["take"],
	);
});

test("an edit that waits is taken back for the person who rejects it, also when its agent is long gone", TIME, async (t) => {
	const { agents, rooms } = await start(t);
	const make = async (ops, more) => {
		const got = await agents.tool("do", { project: "wait", ops, ...more });
		assert.ok(got.ok, got.text);
	};
	await agents.tool("do", { ops: [{ do: "new", name: "Wait" }] });
	await make([{ do: "place", text: "Old", duration: 4, id: "title" }, { do: "place", text: "Other", start: 4, duration: 4, id: "other" }]);
	const person = makeSeat(rooms, "wait", "person");
	t.after(() => person.leave());
	person.join();
	const words = async () => {
		await person.settled();
		const { overlay } = JSON.parse(textOf(person.host)).scenes[0].tracks;
		return Object.fromEntries(overlay.flatMap(({ elements }) => elements.map(({ id, params }) => [id, params.content])));
	};
	/** What is there once the person rejected it in one step, which they then undo. */
	const without = async (note, who = agents) => {
		await person.settled();
		const { stays, edits } = await who.takenBack("wait", note);
		assert.equal(stays, undefined);
		person.begin("Reject edit");
		assert.ok(person.again(edits).ok);
		assert.ok(person.message("review.reject", { note, person: true, undone: true }).ok);
		person.end();
		const left = await words();
		assert.ok(person.undo().ok);
		return left;
	};

	// Only its own call: what an earlier one did stays.
	await make([{ do: "text", clip: "other", text: "Earlier" }]);
	await make([{ do: "text", clip: "title", text: "Better" }, { do: "review.note", text: "Better?", clip: "title", review: true }]);
	assert.deepEqual(await words(), { title: "Better", other: "Earlier" });
	assert.deepEqual(await without("n1"), { title: "Old", other: "Earlier" });
	assert.deepEqual(await words(), { title: "Better", other: "Earlier" }, "one undo has it again");

	// All of a call as one step, and a clip that was made goes again.
	await make([{ do: "place", text: "Made", start: 8, duration: 2, id: "made" }, { do: "review.note", text: "An end", clip: "made", review: true }], { one: true });
	assert.deepEqual(await without("n2"), { title: "Better", other: "Earlier" });

	// The agent is gone, and its steps are known all the same.
	const later = new Agents({ rooms, makeHost, idleAfter: 0 });
	t.after(() => later.close());
	assert.deepEqual(await without("n1", later), { title: "Old", other: "Earlier", made: "Made" });
	assert.deepEqual(await later.takenBack("wait", "n9"), { stays: "unknown" });

	// Somebody changed the same since.
	const mine = person.message("agent.text", { clip: "title", text: "Mine" });
	assert.ok(mine.ok, mine.why);
	await person.settled();
	assert.deepEqual(await later.takenBack("wait", "n1"), { stays: "changed" });
});

test("a time can be a word that is said", TIME, async (t) => {
	const { agents } = await start(t);
	const list = [
		{ do: "new", name: "Words", shape: "tall" },
		{ do: "place", media: "rec", length: 60, parts: [[4, 6], [30, 32]], id: "s" },
		{ do: "text.caption", timeline: true, words: [["so", 0.2, 0.5], ["easy", 1, 1.4], ["game", 2.5, 2.8], ["over", 2.8, 3.2]] },
	];
	assert.equal((await agents.tool("do", { ops: list }, "agent")).ok, true);
	const place = { do: "place", text: "BOOM", duration: 0.5 };
	const said = await agents.tool("do", { ops: [{ ...place, id: "a", start: "easy" }, { ...place, id: "b", start: { after: "game over" } }] }, "agent");
	assert.equal(said.ok, true, said.text);
	const { text } = await agents.tool("read", {}, "agent");
	assert.match(text, /a text 1-1\.5 "BOOM"/);
	assert.match(text, /b text 3\.2-3\.7 "BOOM"/);
	// From one clip on until another is over, and a clip in place of a word.
	const label = await agents.tool("do", { ops: [
		{ do: "text.title", text: "HERE", start: { clip: "s-1" }, end: { endOf: "s-2" }, id: "here" },
		{ do: "text.title", text: "THERE", start: { clip: "s-2" }, end: 3.5, id: "there" },
	] }, "agent");
	assert.equal(label.ok, true, label.text);
	const both = (await agents.tool("read", {}, "agent")).text;
	assert.match(both, /here text 0-4 "HERE"/);
	assert.match(both, /there text 2-3\.5 "THERE"/);
	const later = await agents.tool("do", { ops: [{ do: "text.title", text: "LATER", start: { clip: "s-2", plus: 0.8 }, end: { endOf: "s-2", plus: -0.2 }, id: "later" }] }, "agent");
	assert.equal(later.ok, true, later.text);
	assert.match((await agents.tool("read", {}, "agent")).text, /later text 2\.8-3\.8 "LATER"/);
	// What every clip can do is found under the name of a package too.
	const under = await agents.tool("do", { ops: [{ do: "text.trim", clip: "later", end: { endOf: "s-2" } }] }, "agent");
	assert.equal(under.ok, true, under.text);
	assert.match((await agents.tool("read", {}, "agent")).text, /later text 2\.8-4 "LATER"/);
	assert.match((await agents.tool("do", { ops: [{ do: "text.jump", clip: "later" }] }, "agent")).text, /There is no operation "text\.jump"/);
	const no = async (more) => (await agents.tool("do", { ops: [{ do: "text.title", text: "NO", start: 2, ...more }] }, "agent")).text;
	assert.match(await no({ end: 1 }), /"end" is when it is over on the timeline, after its "start" at 2 s: 1 is not/);
	assert.match(await no({ end: 3, duration: 1 }), /Send "duration" or "end", one of them/);
	// In one step, with captions that the same list makes.
	const one = await agents.tool("do", { one: true, ops: [{ do: "new", name: "One", shape: "tall" }, ...list.slice(1), { do: "split", clip: "s-1", at: "easy" }] }, "agent");
	assert.equal(one.ok, true, one.text);
	const { project } = one;
	assert.match((await agents.tool("read", { project }, "agent")).text, /s-1 video 0-1 of rec from 4/);
	assert.match((await agents.tool("do", { project, ops: [{ do: "split", clip: "s-1", at: "dragon" }] }, "agent")).text, /^1 split: "at": Nobody says "dragon"\. What is said: so easy game over/);
});

test("a field that nobody reads stops an operation, which says what it reads", TIME, async (t) => {
	const { agents } = await start(t);
	const sent = await agents.tool("do", { ops: [{ do: "new", name: "Trip", shape: "tall" }, TAKE, { do: "animation.zoom", clip: "take", at: 3, seconds: 0.3, scale: 1.6 }] });
	assert.equal(sent.ok, false);
	assert.match(sent.text, /3 animation\.zoom: "at", "scale" mean nothing to animation\.zoom\. It reads: amount, clip, clips, ease, from, off, scene, seconds, slow, x, y\. guide animation\.zoom tells what they do\./);
	const right = await agents.tool("do", { ops: [{ do: "animation.zoom", clip: "take", from: 3, seconds: 0.3, amount: 160 }, { do: "animation.animate", clip: "take", in: "fade", inSeconds: 0.5 }] });
	assert.equal(right.ok, true, right.text);
	assert.match((await agents.tool("do", { ops: [{ do: "split", clip: "take", time: 3 }] })).text, /"time" means nothing to split\. It reads: at, clip, ripple, scene\. guide split tells what they do\./);
});
