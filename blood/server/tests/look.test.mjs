// A look at files before they are placed (look.js), with real pictures that FFmpeg makes:
//   node --test blood/server/tests/look.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { agentHandler } from "../agent-http.js";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { serve } from "../http.js";
import { groundFor, isThrough, linesOf, lookAt, roomOf, wantedIn } from "../look.js";
import { mcp } from "../mcp.js";
import { Outside } from "../outside.js";
import { FFMPEG } from "./numbered.mjs";
import { makeHost, makeRooms, REAL, tempRoot } from "./setup.mjs";

const ffmpeg = (...args) => execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", ...args], { windowsHide: true });
const made = (to, picture, filter = "null") => ffmpeg("-f", "lavfi", "-i", picture, "-vf", filter, "-frames:v", "1", to);
/** The size of a PNG, by its head. */
const sizeOf = (png) => [png.readUInt32BE(16), png.readUInt32BE(20)];

test("the room on a sheet, the lines on a picture, and the ground under one that is see-through", () => {
	assert.deepEqual([roomOf([[100, 100]], 960).columns, roomOf([[1080, 1920], [1080, 1920], [1080, 1920]], 1200).columns, roomOf([[1920, 1080], [1920, 1080]], 1200).columns], [1, 3, 1]);
	assert.deepEqual(linesOf(500, 0, 1).map((one) => one.says), ["0", null, "0.2", null, "0.4", null, "0.6", null, "0.8", null, "1"]);
	// Fewer on a small picture, and finer in a part.
	assert.deepEqual(linesOf(100, 0, 1).map((one) => one.at), [0, 50, 99]);
	assert.deepEqual(linesOf(500, 0.5, 0.75).map((one) => one.says).filter(Boolean), ["0.5", "0.6", "0.7"]);
	assert.deepEqual(linesOf(20, 0, 1), []);
	const picture = (colour) => ({ width: 4, height: 2, data: Buffer.from([0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => (i === 5 || i === 6 ? [...colour, 255] : [0, 0, 0, 0]))) });
	assert.equal(isThrough(picture([255, 255, 255])), true);
	assert.equal(groundFor(picture([255, 255, 255])), "dark");
	assert.equal(groundFor(picture([0, 0, 0])), "light");
});

test("files side by side: each as large as fits, where it is drawn, and a damaged one is left out", FFMPEG, async (t) => {
	const root = (await tempRoot(t)).replaceAll("\\", "/");
	made(`${root}/box.png`, "color=white:s=200x100", "format=rgba,geq=r=255:g=255:b=255:a='if(between(X,50,149)*between(Y,25,74),255,0)'");
	made(`${root}/photo.jpg`, "testsrc=s=400x300");
	ffmpeg("-f", "lavfi", "-i", "testsrc=s=160x90:d=2:r=10", "-pix_fmt", "yuv420p", `${root}/film.mp4`);
	const whole = await readFile(`${root}/photo.jpg`);
	await writeFile(`${root}/half.jpg`, whole.subarray(0, 100));
	await writeFile(`${root}/words.png`, "no picture at all");
	const item = (name, more = {}) => ({ name, path: `${root}/${name}`, ...more });
	const { image, shown, skipped } = await lookAt([item("box.png"), item("half.jpg"), item("photo.jpg", { area: [0.5, 0, 0.5, 0.5] }), item("words.png"), item("film.mp4", { at: 1 }), item("film.mp4", { at: 9 })], { grid: true });
	assert.deepEqual(shown, [
		{ number: 1, name: "box.png", width: 200, height: 100, ground: "dark", drawn: [0.25, 0.25, 0.5, 0.5] },
		{ number: 2, name: "photo.jpg", width: 400, height: 300 },
		{ number: 3, name: "film.mp4", width: 160, height: 90, at: 1 },
	]);
	assert.deepEqual(skipped.map((one) => one.name).sort(), ["film.mp4", "half.jpg", "words.png"]);
	assert.match(skipped.find((one) => one.name === "film.mp4").why, /It is 2 s long/);
	assert.match(skipped.find((one) => one.name === "half.jpg").why, /may be damaged/);
	const [width, height] = sizeOf(Buffer.from(image.data, "base64"));
	assert.ok(Math.max(width, height) <= 1200 && Math.max(width, height) > 800, `${width}x${height}`);
	// Nothing hangs on a file that never ends, and what comes after it is told so.
	const slow = await lookAt([item("photo.jpg"), item("box.png")], { patience: { one: 1, all: 1 } });
	assert.equal(slow.image, null);
	assert.equal(slow.skipped.length, 2);
	assert.equal(await lookAt([item("photo.jpg")], { ffmpeg: "no-such-program", ffprobe: "no-such-program" }), null);
	if (process.env.SHEET) await writeFile(process.env.SHEET, Buffer.from(image.data, "base64"));
});

test("what is asked of a look is checked before anything is opened", async () => {
	const find = async (one) => ({ name: one.media ?? one.path, path: "/x" });
	for (const wrong of [undefined, [], Array(13).fill("a"), [3], [{ at: 3 }]]) await assert.rejects(wantedIn(wrong, find), /Send "of" with 1 to 12 files/);
	await assert.rejects(wantedIn([{ media: "a", at: -1 }], find), /"at" is a moment/);
	await assert.rejects(wantedIn([{ media: "a", area: [0.5, 0, 0.6, 1] }], find), /"area" is the part to see/);
	assert.deepEqual((await wantedIn("a", find)).items, [{ name: "a", path: "/x" }]);
	// Without "of", the file and its moments beside it.
	assert.deepEqual((await wantedIn(undefined, find, { media: "a", at: [3, 5] })).items.map((one) => one.at), [3, 5]);
	assert.deepEqual((await wantedIn(undefined, find, { path: "b.jpg" })).items, [{ name: "b.jpg", path: "/x" }]);
});

test("an agent sees files of the project and of opened folders, and a folder is left out", { ...FFMPEG, skip: FFMPEG.skip || (REAL ? false : "needs the real module: set CORE_WASM") }, async (t) => {
	const root = await tempRoot(t);
	const footage = await tempRoot(t);
	made(`${footage}/red.png`, "color=red:s=80x40");
	await mkdir(`${footage}/art`);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, makeHost, outside, files: new Files({ root, outside, folders: [footage] }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	// A file can be looked at in the list that brings it in, by its name or the id it gets.
	const first = await agents.tool("do", { ops: [{ do: "new", name: "Looks" }, { do: "media.add", path: "red.png" }, { do: "media.look", of: ["red.png", "red"] }] });
	assert.match(first.text, /3 media\.look: ok shown=2/);
	const { result } = await mcp(agents)({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "do", arguments: { ops: [{ do: "media.look", of: ["red", { path: "art" }, { path: "red.png", area: [0, 0, 0.5, 1] }, "nothing"] }] } } });
	const [words, picture] = result.content;
	assert.equal(result.isError, false, words.text);
	assert.match(words.text, /^1 media\.look: ok shown=2\n1 "red\.png" 80x40\n2 "red\.png" 80x40\nnot shown: "art"\. "art" is a folder\. .*\nnot shown: "nothing"\. There is no such file in the project/);
	assert.equal(picture.type, "image");
	assert.equal(Buffer.from(picture.data, "base64").toString("latin1", 1, 4), "PNG");
	// Over HTTP the picture has an address, and only who asks for it so has it in the answer.
	const web = await serve(rooms, { also: [agentHandler(agents)] });
	t.after(() => web.close());
	const asked = (more = "") => fetch(`${web.at}/agent/do${more}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ops: [{ do: "media.look", media: "red" }] }) }).then((one) => one.json());
	const plain = await asked();
	assert.equal(plain.results, undefined);
	assert.match(plain.text, /The picture to look at: http:\S+\/agent\/look\/1\.png /);
	const told = await asked("?results=1");
	assert.equal(told.results[0].image, undefined);
	assert.ok(told.text.includes(told.results[0].picture) && JSON.stringify(told).length < 1000, JSON.stringify(told).slice(0, 1000));
	const drawn = await fetch(told.results[0].picture);
	assert.deepEqual([drawn.status, drawn.headers.get("content-type")], [200, "image/png"]);
	assert.equal(Buffer.from(await drawn.arrayBuffer()).toString("latin1", 1, 4), "PNG");
	assert.equal((await fetch(`${web.at}/agent/look/99.png`)).status, 404);
	assert.equal((await asked("?inline=1")).results[0].image.type, "image/png");
	const none = await agents.tool("do", { ops: [{ do: "media.look", of: ["nothing"] }] });
	assert.equal(none.ok, false);
	assert.equal(none.results[0].image, undefined);
});
