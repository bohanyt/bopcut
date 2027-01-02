// Clips that are copied in one project and pasted in another, with the files they play (carry.js):
//   CORE_WASM=core.wasm node --test blood/server/tests/carry.test.mjs

import assert from "node:assert/strict";
import { copyFile, readdir, rm, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Agents } from "../agents.js";
import { carry } from "../carry.js";
import { Files } from "../files.js";
import { Outside } from "../outside.js";
import { makeHost, makeRooms, REAL, tempRoot } from "./setup.mjs";

const TIME = { timeout: 120000, skip: REAL ? false : "needs the real module: set CORE_WASM" };
const probe = async (path) => (path.endsWith(".png") ? { kind: "image", width: 512, height: 256 } : { kind: "audio", duration: 4, audio: 1 });

/** Two projects: "one" with a picture and three takes of a voice, and "two" with another picture of the same name. */
async function start(t) {
	const [root, footage, other] = (await Promise.all([tempRoot(t), tempRoot(t), tempRoot(t)])).map((path) => path.replaceAll("\\", "/"));
	for (const name of ["logo.png", "take-1.wav", "take-2.wav", "take-3.wav"]) await writeFile(`${footage}/${name}`, `this is ${name}`);
	await writeFile(`${other}/logo.png`, "another picture");
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const files = new Files({ root, outside, folders: [footage, other], probe });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	for (const name of ["One", "Two"]) await agents.tool("do", { ops: [{ do: "new", name }] });
	for (const name of ["logo.png", "take-1.wav", "take-2.wav", "take-3.wav"]) await agents.tool("do", { project: "one", ops: [{ do: "media.add", path: `${footage}/${name}` }] });
	await agents.tool("do", { project: "two", ops: [{ do: "media.add", path: `${other}/logo.png` }] });
	const bin = (project) => (outside.kept(project, "media")?.files ?? []).map(({ id, name }) => `${id} ${name}`);
	return { agents, outside, footage, bin };
}

const clips = (...elements) => JSON.stringify({ scenes: [{ tracks: { main: { elements } } }] });
const played = (text) => JSON.parse(text).scenes[0].tracks.main.elements;

test("the files of pasted clips come along, and no other file is taken for one", TIME, async (t) => {
	const { agents, outside, bin } = await start(t);
	assert.deepEqual(bin("one"), ["logo logo.png", "take-1 take-1.wav", "take-2 take-2.wav", "take-3 take-3.wav"]);
	assert.deepEqual(bin("two"), ["logo logo.png"]);
	outside.setWords("one", "take-1", [{ text: "so", start: 0.5, end: 0.8 }]);
	const text = clips({ id: "logo", mediaId: "logo", params: { content: "logo" } }, { id: "v", mediaId: "take-1", params: { "voice.takes": [{ media: "take-1", length: 4 }, { media: "take-2", length: 4 }] } });
	const first = await carry(agents, "two", { from: "one", text });
	const [logo, voice] = played(first.text);
	assert.notEqual(logo.mediaId, "logo", "the picture of the same name that was there");
	assert.equal(logo.id, "logo");
	assert.equal(logo.params.content, "logo");
	assert.equal(voice.params["voice.takes"][0].media, voice.mediaId);
	assert.equal(first.brought, 3);
	assert.equal(bin("two").length, 4);
	assert.ok(bin("two").includes(`${logo.mediaId} ${outside.kept("two", "media").files.find(({ id }) => id === logo.mediaId).name}`));
	assert.equal(outside.words("two", voice.mediaId)[0].text, "so");
	// Once more: what is there is used.
	assert.equal((await carry(agents, "two", { from: "one", text })).text, first.text);
	assert.equal(bin("two").length, 4);
	// In the same project nothing has to come.
	assert.deepEqual(await carry(agents, "one", { from: "one", text }), { text, brought: 0 });
});

test("a font of one's own comes along with the text that is written in it, once", TIME, async (t) => {
	const { agents, footage, bin } = await start(t);
	await copyFile(fileURLToPath(new URL("../../web/fonts/anton-400-latin.woff2", import.meta.url)), `${footage}/anton.woff2`);
	await agents.tool("do", { project: "one", ops: [{ do: "media.add", path: `${footage}/anton.woff2` }] });
	const text = clips({ id: "t", type: "text", params: { fontFamily: "Anton", content: "Hi" } });
	for (const _ of [1, 2]) await carry(agents, "two", { from: "one", text });
	assert.deepEqual(bin("two"), ["logo logo.png", "anton anton.woff2"]);
	await carry(agents, "two", { from: "one", text: clips({ id: "t", type: "text", params: { fontFamily: "Arial" } }) });
	assert.equal(bin("two").length, 2);
});

test("a clip whose file is gone is refused, and another take that is gone is left out", TIME, async (t) => {
	const { agents, footage, bin } = await start(t);
	await rm(`${footage}/take-3.wav`);
	const takes = [{ media: "take-1", length: 4 }, { media: "take-3", length: 4 }];
	const { text } = await carry(agents, "two", { from: "one", text: clips({ id: "v", mediaId: "take-1", params: { "voice.takes": takes } }) });
	assert.equal(played(text)[0].params["voice.takes"].length, 1);
	await assert.rejects(carry(agents, "two", { from: "one", text: clips({ id: "v", mediaId: "take-3", params: { "voice.takes": takes } }) }), /The file "take-3.wav" is not where it was/);
	assert.equal(bin("two").length, 2);
	await assert.rejects(carry(agents, "two", { from: "one", text: "[" }), { name: "Refusal" });
	await assert.rejects(carry(agents, "two", { text: "{}" }), { name: "Refusal" });
});

test("a file that the other project does not know is never taken for one of the same id here", TIME, async (t) => {
	const { agents, bin } = await start(t);
	const text = clips({ id: "v", mediaId: "logo", params: {} });
	// The project they were copied in was deleted meanwhile.
	await assert.rejects(carry(agents, "two", { from: "gone", text }), /not where it was/);
	assert.deepEqual(bin("two"), ["logo logo.png"]);
	// A picture of the library is no file of any project.
	const library = clips({ id: "v", mediaId: "character:cap", params: {} });
	assert.equal((await carry(agents, "two", { from: "one", text: library })).text, library);
});

test("a recording in a folder of the person is named where it lies, and not copied", TIME, async (t) => {
	const { agents, outside, footage } = await start(t);
	const text = clips({ id: "v", mediaId: "take-1", params: {} });
	const first = await carry(agents, "two", { from: "one", text });
	const [{ mediaId }] = played(first.text);
	assert.equal(outside.kept("two", "media").files.find(({ id }) => id === mediaId).path, `${footage}/take-1.wav`);
	assert.deepEqual(await readdir(outside.copies("two")).catch(() => []), []);
	assert.equal((await carry(agents, "two", { from: "one", text })).text, first.text);
});

test("a file that lies in the other project is not written once more for the next paste", TIME, async (t) => {
	const { agents, outside } = await start(t);
	const part = await agents.files.place("one");
	await writeFile(part, "a take of the microphone");
	const { got } = await agents.received("one", part, "said.wav", { duration: 2 });
	const text = clips({ id: "v", mediaId: got.media, params: {} });
	const first = await carry(agents, "two", { from: "one", text });
	const place = agents.files.place;
	let written = 0;
	agents.files.place = function (...given) {
		written++;
		return place.apply(this, given);
	};
	assert.equal((await carry(agents, "two", { from: "one", text })).text, first.text);
	assert.equal(written, 0);
	assert.equal((await readdir(outside.copies("two"))).length, 1);
});
