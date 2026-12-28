// What a server hears for an agent (hear.js, mix.js): loudness, sounds that nobody hears, the clicks of a text.
//   CORE_WASM=core-check.wasm REEL_WASM=reel.wasm node --test blood/server/tests/hear.test.mjs

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { beatsOf, clicksOf, coveredIn, loudOf } from "../hear.js";
import { Outside } from "../outside.js";
import { makeRooms, REAL, tempRoot } from "./setup.mjs";

function has(program) {
	try {
		execFileSync(program, ["-version"], { stdio: "ignore", windowsHide: true });
		return true;
	} catch {
		return false;
	}
}
const TOOLS = has("ffmpeg") && has("ffprobe") ? false : "needs FFmpeg";
const REEL = process.env.REEL_WASM || "";
const TIME = { timeout: 120000, skip: TOOLS || (REEL ? false : "needs the module of sounds: set REEL_WASM") };
const WIRED = { timeout: 120000, skip: TIME.skip || (REAL ? false : "needs the real module: set CORE_WASM") };

/** A beat every half second, the first of four the loudest: 120 a minute. */
const SONG = "aevalsrc='0.6*sin(2*PI*180*t)*exp(-18*mod(t,0.5))*(1+0.6*lt(mod(t,2),0.1))':s=48000:d=16";

/** Writes a sound: `what` is a source of FFmpeg's, `more` are its filters. */
function sound(path, what, more = "anull") {
	execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", "-f", "lavfi", "-i", what, "-af", more, "-ar", "48000", "-ac", "1", path], { windowsHide: true });
	return path;
}

/** The song, a soft sound of its own pitch, and one of another. */
function sounds(folder, soft = 0.05) {
	return {
		song: sound(`${folder}/song.wav`, "sine=1000:d=12", "volume=0.8"),
		boom: sound(`${folder}/boom.wav`, "sine=1000:d=1", `volume=${soft}`),
		ping: sound(`${folder}/ping.wav`, "sine=5000:d=1", "volume=0.8"),
	};
}

test("how loud a recording is, and where it is silent", { timeout: 60000, skip: TOOLS }, async (t) => {
	const folder = await tempRoot(t);
	const path = sound(`${folder}/said.wav`, "sine=440:d=6", "volume='if(between(t,2,3),0,1)':eval=frame");
	const { step, levels, quiet } = await loudOf(path);
	assert.deepEqual([step, levels.length], [0.5, 12]);
	assert.ok(levels[0] > -30 && levels[5] === -90 && levels[6] > -30, String(levels));
	assert.equal(quiet.length, 1);
	assert.ok(Math.abs(quiet[0][0] - 2) < 0.05 && Math.abs(quiet[0][1] - 3) < 0.05, String(quiet));
	await assert.rejects(loudOf(path, { ffmpeg: "no-such-program" }), /FFmpeg is not installed/);
	// A picture has no sound to measure.
	assert.deepEqual((await loudOf(`${folder}/none.wav`)).levels, []);
});

test("the beats of a song, on any audio track of a file", { timeout: 60000, skip: TOOLS }, async (t) => {
	const folder = await tempRoot(t);
	const song = sound(`${folder}/song.wav`, SONG);
	const { at, bpm, strength } = await beatsOf(song);
	assert.ok(Math.abs(bpm - 120) < 1 && strength > 0.5, `${bpm} ${strength}`);
	assert.ok(at.length > 20 && at.every((time) => Math.abs(time * 2 - Math.round(time * 2)) < 0.1), String(at));
	execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-f", "lavfi", "-i", "sine=300:d=16", "-i", song, "-map", "0", "-map", "1", `${folder}/two.mka`], { windowsHide: true });
	assert.deepEqual([await beatsOf(`${folder}/two.mka`), (await beatsOf(`${folder}/two.mka`, { track: 1 })).at.length], [null, at.length]);
	await assert.rejects(beatsOf(song, { ffmpeg: "no-such-program" }), /FFmpeg is not installed/);
});

test("the clicks of a text are a sound file, the same each time", () => {
	const keys = [[0, "letter"], [0.1, "space"], [0.5, "back"]];
	const file = clicksOf(keys);
	assert.deepEqual([file.toString("latin1", 0, 4), file.readUInt32LE(24), file.length], ["RIFF", 48000, 44 + Math.round(0.63 * 48000) * 2]);
	assert.deepEqual(clicksOf(keys), file);
	const loudest = Math.max(...Array.from({ length: (file.length - 44) / 2 }, (_, i) => Math.abs(file.readInt16LE(44 + i * 2))));
	assert.ok(Math.abs(20 * Math.log10(loudest / 32767) + 10) < 0.1, "the loudest key is at -10 dB");
});

/** A project with these sounds, `[id, file, start, duration, params]`, each on a track of its own. */
function timeline(clips, inside = []) {
	const second = 120000;
	const clip = ([id, file, start, duration, params = {}, more = {}]) => ({ id, type: "audio", sourceType: "upload", mediaId: file, name: id, startTime: start * second, duration: duration * second, trimStart: 0, trimEnd: 0, sourceDuration: 12 * second, params: { volume: 0, ...params }, ...more });
	const tracks = (list, name) => list.map((one, i) => ({ id: `${name}${i}`, name: `${name}${i}`, type: "audio", muted: false, elements: [clip(one)] }));
	const main = (id) => ({ id, name: "Main", type: "video", elements: [], hidden: false, muted: false });
	const scenes = [{ id: "s", name: "Main scene", isMain: true, tracks: { overlay: [], main: main("m"), audio: tracks(clips, "a") }, bookmarks: [] }];
	if (inside.length) {
		scenes[0].tracks.overlay = [{ id: "over", name: "Over", type: "video", hidden: false, muted: false, elements: [{ id: "comp", type: "compound", sceneId: "in", name: "comp", startTime: 0, duration: 12 * second, trimStart: 0, trimEnd: 0, sourceDuration: 12 * second, params: {} }] }];
		scenes.push({ id: "in", name: "In", isMain: false, kind: "compound", tracks: { overlay: [], main: main("n"), audio: tracks(inside, "b") }, bookmarks: [] });
	}
	return JSON.stringify({ version: 31, metadata: { id: "p", name: "P" }, scenes, currentSceneId: "s", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 640, height: 360 }, background: { type: "color", color: "#000000" } } });
}

test("a soft sound under a song is not heard, and as many decibels as it lacks bring it out", TIME, async (t) => {
	const files = sounds(await tempRoot(t));
	const ask = (clips, wanted, inside) => coveredIn({ text: timeline(clips, inside), scene: "s", sounds: wanted, files, core: REEL });
	const song = ["song", "song", 0, 12];
	const both = await ask([song, ["boom", "boom", 2, 1], ["ping", "ping", 5, 1]], [{ key: "boom", from: 2, to: 3 }, { key: "ping", from: 5, to: 6 }]);
	assert.equal(both.ping, null, "another pitch is heard");
	// 0.8 to 0.05 are 24 dB.
	assert.ok(both.boom >= 23 && both.boom <= 26, String(both.boom));
	// Raised by that it is heard, and a song turned down leaves room as well: volumes count.
	const raised = await ask([song, ["boom", "boom", 2, 1, { volume: 18 }]], [{ key: "boom", from: 2, to: 3 }]);
	assert.ok(raised.boom === null || raised.boom <= 7, String(raised.boom));
	assert.equal((await ask([["song", "song", 0, 12, { volume: -40 }], ["boom", "boom", 2, 1]], [{ key: "boom", from: 2, to: 3 }])).boom, null);
	// The pitch counts too: an octave higher the song is out of the way.
	assert.equal((await ask([["song", "song", 0, 12, { pitch: 12 }], ["boom", "boom", 2, 1]], [{ key: "boom", from: 2, to: 3 }])).boom, null);
	// In a compound clip, by its way there; one whose file is gone is left out.
	const inside = await ask([song], [{ key: "comp/boom", from: 2, to: 3 }, { key: "gone", from: 1, to: 2 }], [["boom", "boom", 2, 1]]);
	assert.deepEqual(Object.keys(inside), ["comp/boom"]);
	assert.ok(inside["comp/boom"] >= 23 && inside["comp/boom"] <= 26, String(inside["comp/boom"]));
});

test("an agent asks for the beats of a song and cuts to them", WIRED, async (t) => {
	const [root, footage] = [await tempRoot(t), await tempRoot(t)];
	sound(`${footage}/song.wav`, SONG);
	sound(`${footage}/hum.wav`, "sine=300:d=16");
	execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-f", "lavfi", "-i", "color=red:s=64x64", "-frames:v", "1", `${footage}/photo.png`], { windowsHide: true });
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, outside, files: new Files({ root, outside, folders: [footage] }), reel: REEL });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const ask = async (...ops) => {
		const got = await agents.tool("do", { ops });
		return got.text ?? got.why;
	};
	await ask({ do: "new", name: "Film" });
	await ask(...["song.wav", "hum.wav", "photo.png"].map((path) => ({ do: "media.add", path })));
	const photos = [0, 1, 2].map((i) => ({ do: "place", media: "photo", start: i * 3, duration: 3, id: `p${i}` }));
	assert.match(await ask({ do: "place", media: "song", start: 0, duration: 16, id: "song" }, { do: "place", media: "hum", start: 0, duration: 16, id: "hum" }, ...photos), /5 place: ok/);
	const found = await ask({ do: "sound.beats", clip: "song" });
	assert.match(found, /^1 sound\.beats: ok clip=song beats=\d+ bars=/, found);
	assert.match(await ask({ do: "sound.beats", clip: "song" }), /beats: .*\nbars: /s);
	const cut = await ask({ do: "sound.cut_to_beats", every: 4 });
	assert.match(cut, /^1 sound\.cut_to_beats: ok on=3/, cut);
	assert.match(await ask({ do: "sound.beats", clip: "hum" }), /There is no steady beat in "hum"/);
});

test("an agent asks, and what is listened to comes by itself", WIRED, async (t) => {
	const [root, footage] = [await tempRoot(t), await tempRoot(t)];
	sounds(footage, 0.2);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const files = new Files({ root, outside, folders: [footage] });
	let measured = 0;
	const loud = (...given) => {
		measured += 1;
		return loudOf(...given);
	};
	const agents = new Agents({ rooms, outside, files, reel: REEL, loud });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const ask = async (...ops) => {
		const got = await agents.tool("do", { ops });
		return got.text ?? got.why;
	};
	await ask({ do: "new", name: "Film" });
	await ask(...["song", "boom", "ping"].map((name) => ({ do: "media.add", path: `${name}.wav` })));
	assert.match(await ask({ do: "place", media: "song", start: 0, duration: 12, id: "song" }, { do: "place", media: "boom", start: 2, duration: 1, id: "boom" }, { do: "place", media: "ping", start: 5, duration: 1, id: "ping" }), /3 place: ok/);
	const unheard = await ask({ do: "sound.unheard" });
	assert.match(unheard, /^1 sound\.unheard: ok covered=1\n"boom" at 2 s is not heard: other sounds cover it\. Send \{"do":"sound\.set","clip":"boom","louder":1\d\}\.$/m, unheard);
	// A text that types itself.
	assert.match(await ask({ do: "place", text: "So this", start: 7, duration: 2, id: "title" }, { do: "animation.animate", clip: "title", in: "typewriter" }), /2 animation\.animate: ok/);
	const typed = await ask({ do: "sound.typing", clip: "title" });
	assert.match(typed, /^1 sound\.typing: ok/, typed);
	const made = outside.kept("film", "media").files.at(-1);
	assert.deepEqual([made.kind, made.copied, made.heard.length], ["audio", true, 1]);
	assert.equal((await readFile(made.path)).toString("latin1", 0, 4), "RIFF");
	const count = (await readdir(`${root}/film/media`)).length;
	assert.match(await ask({ do: "sound.typing", clip: "title" }), /^1 sound\.typing: ok/);
	assert.equal((await readdir(`${root}/film/media`)).length, count, "the same keys are one file");
	// How loud a file is, is measured once and goes with it.
	await ask({ do: "moments.sounds", media: "song" });
	assert.equal(measured, 1);
	assert.equal(outside.loud("film", "song").levels.length, 24);
	await ask({ do: "moments.sounds", media: "song" });
	assert.equal(measured, 1);
	await ask({ do: "delete", clip: "ping" }, { do: "media.remove", media: "ping" });
	assert.equal(outside.loud("film", "ping"), null);
});
