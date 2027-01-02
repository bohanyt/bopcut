// The words of a recording out of a file of subtitles that lies beside it (subtitles.js).
//   CORE_WASM=core-check.wasm node --test blood/server/tests/subtitles.test.mjs
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { Outside } from "../outside.js";
import { wordsIn, wordsOfFile } from "../subtitles.js";
import { makeHost, makeRooms, REAL, tempRoot } from "./setup.mjs";

test("the words of .srt and .vtt, each with its share of the line, without signs of style", () => {
	assert.deepEqual(wordsIn("\uFEFF1\r\n00:00:01,000 --> 00:00:02,000\r\n<i>So</i> this\r\n\r\n2\r\n00:01:02,5 --> 00:01:03,5\r\n{\\an8}- Go!\r\n"), [["So", 1, 1.4], ["this", 1.4, 2], ["Go!", 62.5, 63.5]]);
	assert.deepEqual(wordsIn("WEBVTT\n\nNOTE nothing\n\n00:01.000 --> 00:02.000 align:start\n<v Ann>Hi\n\n01:00:00.000 --> 01:00:01.000\nlate\n"), [["Hi", 1, 2], ["late", 3600, 3601]]);
	assert.deepEqual(wordsIn("no times at all"), []);
	assert.deepEqual(wordsIn("WEBVTT\n\n00:01.000 --> 00:02.000\nR&amp;B\n"), [["R&B", 1, 2]]);
});

test("captions a video site heard by itself show each line twice, and its words count once, at their own times", () => {
	const text = "WEBVTT\nKind: captions\n\n00:00:01.000 --> 00:00:03.000 align:start position:0%\n \nso<00:00:01.400><c> this</c><00:00:02.000><c> works</c>\n\n00:00:03.000 --> 00:00:03.010 align:start position:0%\nso this works\n \n\n00:00:03.010 --> 00:00:05.000 align:start position:0%\nso this works\nno<00:00:04.000><c> no</c>\n";
	assert.deepEqual(wordsIn(text), [["so", 1, 1.4], ["this", 1.4, 2], ["works", 2, 3], ["no", 3.01, 4], ["no", 4, 5]]);
	// Somebody who says the same twice in a file without such times does say it twice.
	assert.equal(wordsIn("1\n00:00:01,000 --> 00:00:02,000\nNo\n\n2\n00:00:02,000 --> 00:00:03,000\nNo\n").length, 2);
});

test("a file in the letters of Windows, or with two bytes for each, is read as the page reads it", async (t) => {
	const folder = await mkdtemp(join(tmpdir(), "letters-"));
	t.after(() => rm(folder, { recursive: true, force: true }));
	const text = "1\r\n00:00:01,000 --> 00:00:02,000\r\ncaf\u00e9\r\n";
	await writeFile(`${folder}/a.srt`, Buffer.from(text, "latin1"));
	await writeFile(`${folder}/b.srt`, Buffer.from(`\uFEFF${text}`, "utf16le"));
	for (const name of ["a.srt", "b.srt"]) assert.deepEqual(await wordsOfFile(`${folder}/${name}`, name), [["caf\u00e9", 1, 2]]);
});

test("an agent hears of subtitles beside a recording, and gives it their words with one call", { timeout: 120000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const folder = (await realpath(await mkdtemp(join(tmpdir(), "subtitles-")))).replaceAll("\\", "/");
	await writeFile(`${folder}/take 1.mp4`, "a recording");
	await writeFile(`${folder}/take 1.srt`, "1\n00:00:01,000 --> 00:00:03,000\nnobody saw it\n");
	await writeFile(`${folder}/empty.srt`, "nothing");
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const probe = async (path) => (path.endsWith(".mp4") ? { kind: "video", duration: 20, width: 1920, height: 1080, fps: 30, audio: 1 } : { kind: null });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [folder], probe }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		await rm(folder, { recursive: true, force: true });
	});
	const ask = async (...ops) => (await agents.tool("do", { ops })).text;
	const added = await ask({ do: "new", name: "Words" }, { do: "media.add", path: "take 1.mp4" });
	const sent = /"take 1\.srt" lies beside it\. For its words: (\{.*\})$/.exec(added);
	assert.ok(sent, added);
	assert.match(await ask(JSON.parse(sent[1])), /^1 media\.words: ok media=take-1 count=3\nThe file says when a line is said/);
	assert.match(await ask({ do: "media.said", media: "take-1" }), /nobody saw it/);
	assert.match(await ask({ do: "media.add", path: "take 1.srt" }), /"take 1\.srt" is subtitles\. It gives a recording its words: \{"do":"media\.words"/);
	assert.match(await ask({ do: "media.words", media: "take-1", path: "empty.srt" }), /There are no lines with times in "empty\.srt"\./);
	assert.match(await ask({ do: "media.words", media: "take-1", path: "take 1.mp4" }), /is no file of subtitles/);
	assert.match(await ask({ do: "media.words", media: "take-1", path: "/etc/hostname" }), /is outside the folders the person opened/);
});

test("text.hear takes its file as every other operation names one, and move says where a place in the picture goes", { timeout: 120000, skip: REAL ? false : "needs the real module: set CORE_WASM" }, async (t) => {
	const root = await tempRoot(t);
	const folder = (await realpath(await mkdtemp(join(tmpdir(), "hear-")))).replaceAll("\\", "/");
	await writeFile(`${folder}/take 1.mp4`, "a recording");
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const probe = async () => ({ kind: "video", duration: 20, width: 1920, height: 1080, fps: 30, audio: 1 });
	const agents = new Agents({ rooms, makeHost, idleAfter: 0, outside, files: new Files({ root, outside, folders: [folder], probe }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
		await rm(folder, { recursive: true, force: true });
	});
	const ask = async (...ops) => (await agents.tool("do", { ops })).text;
	await ask({ do: "new", name: "Hear" }, { do: "media.add", path: "take 1.mp4" });
	// Nobody can listen here, and that is what it says, not that no recording is there.
	for (const more of [{ media: "take-1" }, { media: "take 1.mp4" }, { file: "take-1" }]) assert.match(await ask({ do: "text.hear", ...more }), /nobody can listen here but the open editor/);
	await ask({ do: "place", media: "take-1", id: "take" });
	assert.match(await ask({ do: "move", clip: "take", y: -700 }), /move is for its time and its track\. Where it is in the picture and how large: \{"do":"transform","clip":"take","y":-700\}\./);
});
