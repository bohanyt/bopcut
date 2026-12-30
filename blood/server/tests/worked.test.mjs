// What an operation asks for before it can be done, here with a stand-in for needs.js.

import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { test } from "node:test";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { givenHandler } from "../given-http.js";
import { serve } from "../http.js";
import { Outside } from "../outside.js";
import { Refusal } from "../refusal.js";
import { glb, makeRooms, REAL, tempRoot } from "./setup.mjs";

const NEEDS = { timeout: 30000, skip: REAL ? false : "needs the real module: set CORE_WASM" };
const decoder = new TextDecoder();
const WAVE = { "part.ArmR.rotationX": [[0, 0], [0.4, -80], [1, 0]] };
const wave = (scene) => ({ do: "model.act", scene, actions: [{ who: "hero", do: "wave", when: 0.5 }] });

async function start(t, needs, more = {}) {
	const [root, footage] = [await tempRoot(t), await tempRoot(t)];
	await writeFile(`${footage}/hero.glb`, glb({ scenes: [{ nodes: [0, 1] }], nodes: [{ name: "ArmR" }, { name: "Head" }] }));
	const rooms = makeRooms(`${root}/projects`);
	const outside = new Outside({ root: `${root}/projects` });
	const agents = new Agents({ rooms, outside, files: new Files({ root: `${root}/projects`, outside, folders: [footage] }), needs, ...more });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	await agents.tool("do", { ops: [{ do: "new", name: "Stage" }, { do: "media.add", path: "hero.glb" }] });
	return { agents, rooms, footage };
}
const STAGE = [{ do: "model.scene", start: 0, duration: 4, id: "yard" }, { do: "model.add", media: "hero", scene: "yard", start: 0, duration: 4, id: "hero" }];

test("what an operation lacks is worked out, and it is sent once more", NEEDS, async (t) => {
	const asked = [];
	const { agents, footage } = await start(t, async (got, { text, message, files }) => {
		asked.push({ got, message, files, text: decoder.decode(text) });
		return { fields: { acted: { hero: WAVE } }, notes: ["The wave is small."] };
	});
	const got = await agents.tool("do", { ops: [...STAGE, wave("yard")] });
	assert.equal(got.ok, true, got.text);
	assert.equal(got.results.at(-1).got.needs, undefined);
	assert.match(got.text, /The wave is small\./);
	assert.equal(asked.length, 1);
	assert.deepEqual([asked[0].got.needs, asked[0].message.do, asked[0].files], [["acted"], "model.act", { hero: `${footage}/hero.glb` }]);
	assert.match(asked[0].text, /"yard"/);
	assert.doesNotMatch(asked[0].text, /part\.ArmR/);
	// The keyframes are in the project now: the next one is worked out on them.
	assert.equal((await agents.tool("do", { ops: [wave("yard")] })).ok, true);
	assert.match(asked[1].text, /part\.ArmR\.rotationX/);
});

test("a message that names several clips gets what is in every 3D file of the project", NEEDS, async (t) => {
	const { agents, rooms, footage } = await start(t, null);
	agents.wants.add("agent", "say: models", "a check");
	await writeFile(`${footage}/half.glb`, "glTF and no more");
	await agents.tool("do", { ops: [{ do: "media.add", path: "half.glb" }] });
	const { fields } = await agents.givenTo((await rooms.list())[0], "agent.say", {});
	assert.deepEqual(Object.keys(fields.models), ["hero"]);
	assert.deepEqual(fields.models.hero.parts, ["ArmR", "Head"]);
	assert.deepEqual(fields.models.hero.animations, []);
});

test("in one step: it is worked out on what the operations before it did, and undo takes all of it", NEEDS, async (t) => {
	const texts = [];
	const { agents } = await start(t, async (_, { text }) => {
		texts.push(decoder.decode(text));
		return { fields: { acted: { hero: WAVE } }, notes: [] };
	});
	const got = await agents.tool("do", { one: true, ops: [...STAGE, wave("yard")] });
	assert.equal(got.ok, true, got.text);
	assert.equal(got.done, 3);
	assert.equal(texts.length, 1);
	assert.match(texts[0], /"hero"/, "the model placed just before is there");
	const back = await agents.tool("do", { ops: [{ do: "undo" }] });
	assert.equal(back.ok, true, back.text);
	assert.doesNotMatch((await agents.tool("read")).text, /hero|yard/);
});

test("what can't be worked out, takes long, or never ends is told, and what stands before it stays", NEEDS, async (t) => {
	let answer = async () => {
		throw new Refusal("call", '"hero" has no arm.');
	};
	const { agents } = await start(t, (...all) => answer(...all), { patience: 300 });
	const empty = (await agents.tool("read")).text;
	const one = { one: true, ops: [...STAGE, wave("yard")] };
	const refused = await agents.tool("do", one);
	assert.match(refused.text, /^3 model\.act: "hero" has no arm\.\nStopped at 3 of 3\. 1 to 2 are done\.$/m);
	// As with any other refusal: the two before it are done, in one step.
	assert.match((await agents.tool("read")).text, /yard/);
	assert.equal((await agents.tool("do", { ops: [{ do: "undo" }] })).ok, true);
	assert.equal((await agents.tool("read")).text, empty);
	answer = async () => ({ fields: {}, notes: [] });
	assert.match((await agents.tool("do", { one: true, ops: [...STAGE, { ...wave("yard"), alive: false }] })).text, /asks for more each time/);
	assert.equal((await agents.tool("do", { ops: [{ do: "undo" }] })).ok, true);
	assert.equal((await agents.tool("read")).text, empty);
	// It goes on while nobody waits, and is done once.
	assert.equal((await agents.tool("do", { ops: STAGE })).ok, true);
	let [runs, done] = [0, null];
	answer = () => {
		runs += 1;
		return new Promise((resolve) => (done = () => resolve({ fields: { acted: { hero: WAVE } }, notes: [] })));
	};
	const late = await agents.tool("do", { ops: [wave("yard")] });
	assert.match(late.text, /It is still being worked out\. Send this again/);
	assert.ok(late.results[0].fetching);
	done();
	assert.equal((await agents.tool("do", { ops: [wave("yard")] })).ok, true);
	assert.equal(runs, 1);
	agents.needs = null;
	assert.match((await agents.tool("do", { ops: [{ ...wave("yard"), alive: true }] })).text, /needs acted, which can't be worked out here/);
});

test("a cutout is a person's to press: the pages are told, and the agent hears what happens now", NEEDS, async (t) => {
	const { agents, rooms, footage } = await start(t, async () => assert.fail("nothing here makes a mask"));
	await writeFile(`${footage}/pic.png`, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
	const told = [];
	const { tell } = rooms;
	rooms.tell = (project, head) => (told.push([project, head]), tell.call(rooms, project, head));
	const got = await agents.tool("do", { ops: [{ do: "media.add", path: "pic.png" }, { do: "place", media: "pic", duration: 3, id: "one" }, { do: "cutout.make", clip: "one" }] });
	assert.match(got.text, /^3 cutout\.make: Not done yet: a person looks at one picture of "one" in the open editor/m);
	const asks = told.map(([, head]) => head).filter(({ e }) => e === "asks");
	assert.equal(asks.length, 1);
	assert.deepEqual([asks[0].got.needs, asks[0].got.clip, asks[0].got.media, asks[0].got.send.do], [["mask"], "one", "pic", "cutout.make"]);
});

test("a page gets the fields its own message lacks", NEEDS, async (t) => {
	const { agents, rooms } = await start(t, async (got, { message }) => ({ fields: { of: [got.needs[0], message.do, message.asked] }, notes: ["So."] }));
	await agents.tool("do", { ops: STAGE });
	const [project] = await rooms.list();
	const web = await serve(rooms, { also: [givenHandler(agents)] });
	t.after(() => web.close());
	const got = await fetch(`${web.at}/given/${project}`, { method: "POST", body: JSON.stringify({ ...wave("yard"), asked: { needs: ["acted"], scene: "yard" } }) });
	assert.deepEqual([got.status, await got.json()], [200, { ok: true, fields: { of: ["acted", "model.act", null] }, notes: ["So."] }]);
});

test("a free character comes with its file, which the project keeps once", NEEDS, async (t) => {
	const { agents, rooms } = await start(t, null);
	const got = await agents.tool("do", { ops: [{ do: "model.add", character: "suit", start: 0, duration: 4 }, { do: "model.add", character: "boss", start: 5, duration: 2 }, { do: "model.pose", clip: "suit", pose: "wave" }] });
	assert.equal(got.ok, true, got.text);
	assert.deepEqual(got.results.slice(0, 2).map((one) => one.got.clip), ["suit", "suit-1"]);
	const [project] = await rooms.list();
	const files = agents.outside.kept(project, "media").files.filter(({ name }) => name === "suit.glb");
	assert.equal(files.length, 1, JSON.stringify(files));
	// In one step it is the same, and what is refused brings nothing.
	const one = await agents.tool("do", { one: true, ops: [{ do: "model.scene", start: 8, duration: 3, id: "yard" }, { do: "model.add", character: "streamer", scene: "yard" }, { do: "model.add", character: "plain", scene: "yard" }] });
	assert.equal(one.ok, true, one.text);
	const no = await agents.tool("do", { ops: [{ do: "model.add", character: "robot" }] });
	assert.match(no.text, /"character" is one of: streamer/);
	const taken = await agents.tool("do", { ops: [{ do: "model.add", character: "cap", id: "suit" }] });
	assert.match(taken.text, /There is a clip "suit" already/);
	assert.deepEqual(agents.outside.kept(project, "media").files.map(({ name }) => name).sort(), ["hero.glb", "plain.glb", "streamer.glb", "suit.glb"]);
});
