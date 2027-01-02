// What a server hears for an agent (hear.js, mix.js): loudness, sounds that nobody hears, the clicks of a text.
//   CORE_WASM=core-check.wasm REEL_WASM=reel.wasm node --test blood/server/tests/hear.test.mjs

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { beatsOf, clicksOf, clipsLoud, coveredIn, floorOf, loudOf, waveOf } from "../hear.js";
import { only, RATE, SECOND, soundsOf } from "../mix.js";
import { Outside } from "../outside.js";
import { openFilm } from "../../web/sources/film.js";
import { fileText, makeRooms, REAL, tempRoot } from "./setup.mjs";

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

/** Half a second of a tone, half a second of nothing, and a hiss under all of it. */
const HISSING = "aevalsrc='0.3*sin(2*PI*300*t)*lt(mod(t,1),0.5)+0.01*(random(0)-0.5)':s=48000:d=12";

test("the noise under a voice, on any audio track of a file", { timeout: 60000, skip: TOOLS }, async (t) => {
	const folder = await tempRoot(t);
	const path = sound(`${folder}/said.wav`, HISSING);
	const floor = await floorOf(path, { parts: [[0, 6], [6, 30]] });
	const levels = floor.split(" ").map(Number);
	// 0.01 wide from end to end is -50.8 dB, over 48000 hertz on both sides of zero.
	assert.ok(levels.length === 66 && levels.slice(45, 60).every((level) => Math.abs(level + 97.6) < 3), floor);
	execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-f", "lavfi", "-i", "anullsrc=d=12", "-i", path, "-map", "0", "-map", "1", `${folder}/two.mka`], { windowsHide: true });
	assert.equal(await floorOf(`${folder}/two.mka`, { parts: [[0, 12]] }), null);
	assert.equal((await floorOf(`${folder}/two.mka`, { track: 1, parts: [[0, 12]] })).split(" ").length, 66);
	await assert.rejects(floorOf(path, { parts: [[0, 12]], ffmpeg: "no-such-program" }), /FFmpeg is not installed/);
});

test("the beats of a song, on any audio track of a file", { timeout: 60000, skip: TOOLS }, async (t) => {
	const folder = await tempRoot(t);
	const song = sound(`${folder}/song.wav`, SONG);
	const { at, bpm, strength } = await beatsOf(song);
	assert.ok(Math.abs(bpm - 120) < 1 && strength > 0.5, `${bpm} ${strength}`);
	assert.ok(at.length > 20 && at.every((time) => Math.abs(time * 2 - Math.round(time * 2)) < 0.1), String(at));
	execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-f", "lavfi", "-i", "sine=300:d=16", "-i", song, "-map", "0", "-map", "1", `${folder}/two.mka`], { windowsHide: true });
	assert.deepEqual([await beatsOf(`${folder}/two.mka`), (await beatsOf(`${folder}/two.mka`, { track: 1 })).at.length], [null, at.length]);
	assert.equal((await beatsOf(song)).drop, null);
	const loud = await beatsOf(sound(`${folder}/drop.wav`, SONG, "volume='if(lt(t,6),0.25,1)':eval=frame"));
	assert.ok(Math.abs(loud.drop - 6) < 0.05, String(loud.drop));
	const crash = await beatsOf(sound(`${folder}/crash.wav`, SONG, "volume='if(lt(t,6),0.15,if(lt(t,15.4),0.6,1))':eval=frame"));
	assert.ok(Math.abs(crash.drop - 6) < 0.05, String(crash.drop));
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

test("how loud a clip is by itself, with its volume and its effects", TIME, async (t) => {
	const files = sounds(await tempRoot(t));
	const ask = (clips, wanted, more = {}, inside) => clipsLoud({ text: timeline(clips, inside), scene: "s", clips: wanted, files, core: REEL, ...more });
	const both = await ask([["song", "song", 0, 12], ["boom", "boom", 2, 1], ["low", "song", 3, 6, { volume: -12 }], ["gone", "nothing", 0, 2]], ["song", "boom", "low", "gone", "nobody"]);
	assert.deepEqual([both.gone, both.nobody], [null, null]);
	const apart = both.song.lufs - both.boom.lufs;
	assert.ok(Math.abs(apart - 24) < 1 && Math.abs(both.song.lufs - both.low.lufs - 12) < 0.2 && both.song.peak > both.low.peak, JSON.stringify(both));
	// Its volume moved first, and a limiter that holds that back.
	const raised = await ask([["low", "song", 3, 6, { volume: -12 }]], ["low"], { louder: { low: 6 } });
	assert.ok(Math.abs(raised.low.lufs - both.low.lufs - 6) < 0.2, JSON.stringify(raised));
	const held = await ask([["low", "song", 3, 6, { volume: -12, audioChain: "limit", limitOn: true, limitCeiling: -20 }]], ["low"], { louder: { low: 24 } });
	assert.ok(held.low.lufs < both.song.lufs + 6, JSON.stringify(held));
	const inside = await ask([], ["comp"], {}, [["boom", "boom", 2, 1]]);
	// One beside it with the same id is another one.
	const twice = await ask([["boom", "song", 6, 2]], ["boom", "comp"], {}, [["boom", "boom", 2, 1]]);
	assert.ok(Math.abs(twice.boom.lufs - both.song.lufs) < 0.5 && Math.abs(twice.comp.lufs - inside.comp.lufs) < 0.1, JSON.stringify(twice));
	assert.ok(Math.abs(inside.comp.lufs - both.boom.lufs) < 1, JSON.stringify(inside));
});

test("a clip is heard up to six times as fast, a faster one is silent, and a ramp only where it is too fast", TIME, async (t) => {
	const folder = await tempRoot(t);
	const files = { ...sounds(folder), long: sound(`${folder}/long.wav`, "sine=1000:d=30", "volume=0.8") };
	for (const maintainPitch of [true, false]) {
		const fast = (id, start, rate) => [id, "song", start, 12 / rate, {}, { retime: { rate, maintainPitch } }];
		const how = JSON.stringify({ maintainPitch });
		const { five, six, over, twenty, hundred } = await clipsLoud({ text: timeline([fast("five", 0, 5), fast("six", 0, 6), fast("over", 0, 6.4), fast("twenty", 0, 20), fast("hundred", 0, 100)]), scene: "s", clips: ["five", "six", "over", "twenty", "hundred"], files, core: REEL });
		assert.ok(five && six && Math.abs(five.lufs - six.lufs) < 2, `${how} ${JSON.stringify([five, six])}`);
		assert.deepEqual([over, twenty, hundred], [null, null, null], how);
	}
	// Two seconds as recorded, twenty of the file in two, four as recorded. A soft sound under it is lost but where it is silent.
	const points = [[0, 1], [2, 10], [22, 1]].map(([at, rate]) => ({ time: at * 120000, rate, easing: "hold" }));
	const ramp = ["ramp", "long", 0, 8, {}, { sourceDuration: 30 * 120000, trimEnd: 4 * 120000, retime: { rate: 1, maintainPitch: true, points } }];
	const soft = [["one", 0.5], ["two", 2.5], ["three", 5]];
	const lost = await coveredIn({ text: timeline([ramp, ...soft.map(([id, at]) => [id, "boom", at, 1])]), scene: "s", sounds: soft.map(([key, at]) => ({ key, from: at, to: at + 1 })), files, core: REEL });
	assert.ok(lost.one > 20 && lost.two === null && lost.three > 20, JSON.stringify(lost));
});

test("the silent middle of a curved ramp is not read, a piece at a time as in the preview or all at once", TIME, async () => {
	const { instance } = await WebAssembly.instantiate(await readFile(REEL), {});
	instance.exports._initialize?.();
	// As recorded for 2 s, to a hundred times and back in 200 s of the file, and 2 s as recorded.
	const [way, whole] = [(2 * 100) / 50.5, 4 + (2 * 100) / 50.5];
	for (const easing of ["linear", "smooth"])
		for (const maintainPitch of [true, false]) {
			const points = [[2, 1], [102, 100], [202, 1]].map(([at, rate]) => ({ time: at * SECOND, rate, easing }));
			const ramp = ["ramp", "long", 0, whole, {}, { sourceDuration: 600 * SECOND, trimEnd: 396 * SECOND, retime: { rate: 1, maintainPitch, points } }];
			const heard = soundsOf(openFilm(instance.exports, timeline([ramp]), { scene: "s", files: [{ id: "long" }] }));
			for (const piece of [0.25, 1, whole]) {
				const reads = [];
				const read = async (_, from, to) => {
					reads.push([from, to]);
					const first = Math.max(0, Math.floor(from * RATE));
					const tone = Float32Array.from({ length: Math.max(1, Math.ceil(to * RATE) - first) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 500 * (first + i)) / RATE));
					return { first, left: tone, right: tone };
				};
				const how = JSON.stringify({ easing, maintainPitch, piece });
				const out = new Float32Array(Math.ceil(whole * RATE) + 1);
				for (let from = 0; from < whole - 1e-6; from += piece) {
					const part = await only(heard, "ramp", from, Math.min(whole, from + piece), read);
					if (part) out.set(part[0], Math.round(from * RATE));
				}
				const top = (from, to) => out.subarray(Math.round(from * RATE), Math.round(to * RATE)).reduce((most, x) => Math.max(most, Math.abs(x)), 0);
				assert.ok(reads.length && reads.every(([from, to]) => to < 14 || from > 190), `${how} ${JSON.stringify(reads.filter(([from, to]) => !(to < 14 || from > 190)))}`);
				assert.ok(top(0.5, 1.5) > 0.4 && top(2.8, 1.2 + way) === 0 && top(whole - 1.5, whole - 0.5) > 0.4, `${how} ${[top(0.5, 1.5), top(2.8, 1.2 + way), top(whole - 1.5, whole - 0.5)]}`);
			}
		}
});

test("an agent cuts a talk of two people at each turn, shows who speaks, and makes them equally loud", WIRED, async (t) => {
	const [root, footage] = [await tempRoot(t), await tempRoot(t)];
	// Ana is loud and on the left, Ben soft and on the right; he begins at second 4.
	execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-f", "lavfi", "-i", "color=red:s=320x180:r=10:d=8", "-f", "lavfi", "-i", "aevalsrc='(0.4*lt(t,3.8)+0.05*gt(t,4))*sin(2*PI*600*t)':s=48000:d=8", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", `${footage}/talk.mp4`], { windowsHide: true });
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
	await ask({ do: "new", name: "Film", shape: "tall" }, { do: "media.add", path: "talk.mp4" });
	const made = await ask(
		{ do: "place", media: "talk", duration: 8, fill: true, id: "take" },
		{ do: "place.people", media: "talk.mp4", people: [{ name: "Ana", point: [0.25, 0.5], said: [[0, 3.8]] }, { name: "Ben", point: [0.75, 0.5], said: [[4, 8]] }] },
		{ do: "sound.normalize", media: "talk" },
	);
	assert.match(made, /2 place\.people: ok people=.*Ana.*take.*Ben.*\n?.*3 sound\.normalize: ok/s, made);
	assert.equal((await (await rooms.open("film")).flush()).ok, true);
	const read = JSON.parse(await fileText(root, "film"));
	const clips = read.scenes[0].tracks.main.elements;
	assert.equal(clips.length, 2);
	const louder = clips[1].params.volume - clips[0].params.volume;
	assert.ok(Math.abs(louder - 18) < 1, `${louder} dB`);
	assert.ok(clips[0].params["transform.positionX"] > 100 && clips[1].params["transform.positionX"] < -100, JSON.stringify(clips.map(({ params }) => params)));
	// As it is now, there is nothing left to move.
	assert.match(await ask({ do: "sound.normalize", media: "talk" }), /^1 sound\.normalize: ok, nothing changed: it was so already/);
});

test("an agent puts a wave on a song, which is heard once and goes with it", WIRED, async (t) => {
	const [root, footage] = [await tempRoot(t), await tempRoot(t)];
	const path = sound(`${footage}/song.wav`, "sine=440:d=6", "volume='if(between(t,2,3),0,1)':eval=frame");
	const levels = await waveOf(path);
	assert.match(levels, /^25:[A-Za-z0-9+/]{150}$/);
	assert.ok(levels[3 + 25] === "/" && levels[3 + 72] === "A", levels);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	let heard = 0;
	const wave = (...how) => (heard++, waveOf(...how));
	const agents = new Agents({ rooms, outside, files: new Files({ root, outside, folders: [footage] }), reel: REEL, wave });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const ask = async (...ops) => {
		const got = await agents.tool("do", { ops });
		return got.text ?? got.why;
	};
	await ask({ do: "new", name: "Reel", shape: "tall" });
	await ask({ do: "media.add", path: "song.wav" }, { do: "place", media: "song", start: 0, duration: 6, id: "song" });
	assert.match(await ask({ do: "shapes.wave", of: "song", style: "bars", color: "#ffffff", y: 500, id: "w" }), /^1 shapes\.wave: ok .*clip=w\b/);
	assert.match(await ask({ do: "shapes.wave", of: "song", style: "dots", id: "w2" }), /^1 shapes\.wave: ok .*clip=w2\b/);
	assert.equal(heard, 1);
	assert.match(await ask({ do: "split", clip: "song", at: 4 }, { do: "shapes.read" }), /w wave, 0 to 4 s, the sound of song/);
	await ask({ do: "delete", clip: "song" });
	const left = await ask({ do: "shapes.read" });
	assert.ok(!/\bw2? wave/.test(left) && /4 to 6 s/.test(left), left);
});

test("an agent takes the hiss out of a recording, which is listened to once", WIRED, async (t) => {
	const [root, footage] = [await tempRoot(t), await tempRoot(t)];
	sound(`${footage}/said.wav`, HISSING);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	let heard = 0;
	const floor = (...how) => (heard++, floorOf(...how));
	const agents = new Agents({ rooms, outside, files: new Files({ root, outside, folders: [footage] }), reel: REEL, floor });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const ask = async (...ops) => {
		const got = await agents.tool("do", { ops });
		return got.text ?? got.why;
	};
	await ask({ do: "new", name: "Reel", shape: "tall" });
	await ask({ do: "media.add", path: "said.wav" }, { do: "place", media: "said", start: 0, duration: 12, id: "said" });
	assert.match(await ask({ do: "sound.denoise", clip: "said", strength: "strong" }), /^1 sound\.denoise: ok .*noisereduction/);
	assert.match(await ask({ do: "sound.denoise", clip: "said", strength: "light" }), /^1 sound\.denoise: ok /);
	assert.equal(heard, 1);
	assert.match(await ask({ do: "sound.read", clip: "said" }), /noisereduction: amount 6/);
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

test("an agent gives the film another voice with one call, and hears first what it would do", WIRED, async (t) => {
	const [root, footage] = [await tempRoot(t), await tempRoot(t)];
	for (const name of ["first", "other"]) execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-f", "lavfi", "-i", "sine=220:d=12", "-ac", "1", `${footage}/${name}.wav`], { windowsHide: true });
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
	await ask({ do: "new", name: "Voice", shape: "tall" }, { do: "media.add", path: "first.wav" }, { do: "media.add", path: "other.wav" });
	assert.match(await ask({ do: "sound.script", media: "first" }), /The script has no lines with a code/);
	await ask({ do: "script.set", text: "A01. Cats sleep.\nA02. Good night." });
	assert.match(await ask({ do: "sound.script", media: "first" }), /The words of "first" are not known.*media\.words/);
	const words = (all) => all.map(([text, start, end]) => ({ text, start, end }));
	await ask({ do: "media.words", media: "first", words: words([["cats", 1, 1.5], ["sleep", 1.5, 2.9], ["good", 4, 4.4], ["night", 4.4, 5.9]]) }, { do: "media.words", media: "other", words: words([["cats", 1, 2], ["sleep", 2, 4.9], ["well", 5.2, 5.5], ["then", 5.5, 5.9], ["good", 7, 7.4], ["night", 7.4, 7.9]]) });
	assert.match(await ask({ do: "sound.script", media: "first" }), /^1 sound\.script: ok .*lines=2/);
	const told = await ask({ do: "sound.script", media: "other", check: true });
	assert.match(told, /2 of 2 lines get the new voice\. The film gets 1 s longer/);
	assert.match(told, /in no line of the script, and left out: "well then"/);
	assert.match(await ask({ do: "sound.lines" }), /A01/);
	assert.match(await ask({ do: "sound.script", media: "other" }), /^1 sound\.script: ok/);
	assert.equal((await (await rooms.open("voice")).flush()).ok, true);
	const clips = JSON.parse(await fileText(root, "voice")).scenes[0].tracks.audio.flatMap(({ elements }) => elements);
	assert.deepEqual(clips.map(({ mediaId, params }) => `${mediaId} ${params["voice.takes"].length}`), ["other 2", "other 2"]);
	await ask({ do: "undo" });
	assert.equal((await (await rooms.open("voice")).flush()).ok, true);
	assert.ok(!(await fileText(root, "voice")).includes('"mediaId":"other"'));
});
