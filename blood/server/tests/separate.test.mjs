// The voice apart from what plays under it (separate.js, voice-apart.js), on sound that is made here.
//   CORE_WASM=core-check.wasm node --test blood/server/tests/separate.test.mjs

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { band, measured, spoken } from "../../check/lib/voices.mjs";
import { Agents } from "../agents.js";
import { Files } from "../files.js";
import { Outside } from "../outside.js";
import { ownSeparate, separated } from "../separate.js";
import { spokenIn, voiceApart } from "../voice-apart.js";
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
const TIME = { timeout: 120000, skip: TOOLS };
const WIRED = { timeout: 120000, skip: TOOLS || (REAL ? false : "needs the real module: set CORE_WASM") };
const RATE = 48000;
const FAKE = fileURLToPath(new URL("./fake-separate.mjs", import.meta.url));
const own = (...how) => [process.execPath, FAKE, ...how];

const level = (list) => Math.sqrt(list.reduce((sum, one) => sum + one.reduce((all, x) => all + x * x, 0) / one.length, 0) / list.length);
/** The music so many decibels quieter than the voice. */
function under(voice, music, by) {
	const share = (level([voice]) / level(music)) * 10 ** (-by / 20);
	return music.map((one) => one.map((x) => x * share));
}

async function apart(mix, words) {
	const out = mix.map(() => new Float32Array(mix[0].length));
	const read = (from, many) => mix.map((one) => Float32Array.from({ length: many }, (_, i) => one[from + i] ?? 0));
	const how = await voiceApart({ rate: RATE, channels: mix.length, count: mix[0].length, read, words, put: (from, list) => list.forEach((one, side) => out[side].set(one, from)) });
	return { how, out };
}
const power = (list, from, to) => 10 * Math.log10(list.slice(Math.round(from * RATE), Math.round(to * RATE)).reduce((sum, x) => sum + x * x, 0) / ((to - from) * RATE) + 1e-12);

test("music that plays on in the pauses is taken from under the voice", { timeout: 120000 }, async () => {
	const { samples, words } = spoken(10, RATE);
	const music = under(samples, [band(10, RATE).middle], 6);
	const { out } = await apart([samples.map((x, i) => x + music[0][i])], words);
	const got = measured({ voices: [samples], sounds: music, out, words, rate: RATE });
	const says = JSON.stringify(got);
	assert.ok(got.gone > 14 && got.pauses > 40, says);
	assert.ok(got.lost < 1.5 && got.after > got.before + 3, says);
});

test("a voice alone stays as it is", { timeout: 60000 }, async () => {
	const { samples, words } = spoken(6, RATE);
	const { how, out } = await apart([samples], words);
	const off = samples.reduce((most, x, i) => Math.max(most, Math.abs(x - out[0][i])), 0);
	assert.equal(how, "one");
	assert.ok(off < 0.001, String(off));
});

test("in stereo the sides go too when the voice is in the middle, and a voice on one side is kept there", { timeout: 120000 }, async () => {
	const { samples, words } = spoken(7, RATE);
	const music = under(samples, band(7, RATE).sides, 6);
	const nothing = new Float32Array(samples.length);
	for (const [voices, wanted] of [[[samples, samples], "middle"], [[samples, nothing], "sides"]]) {
		const { how, out } = await apart(voices.map((one, side) => one.map((x, i) => x + music[side][i])), words);
		const got = measured({ voices, sounds: music, out, words, rate: RATE });
		assert.equal(how, wanted);
		assert.ok(got.gone > 12 && got.lost < 2, `${wanted}: ${JSON.stringify(got)}`);
		if (wanted === "middle") assert.deepEqual(out[0], out[1]);
	}
});

test("a laugh without a word belongs to the voice", { timeout: 60000 }, async () => {
	const lines = spokenIn(spoken(12, RATE).words, 12);
	const at = lines.map(([, to], i) => [to, lines[i + 1]?.[0] ?? 12]).filter(([from, to]) => to - from > 0.8)[1][0] + 0.05;
	const { samples, words } = spoken(12, RATE, { laughs: [at] });
	const [music] = under(samples, [band(12, RATE).middle], 6);
	const { out } = await apart([samples.map((x, i) => x + music[i])], words);
	const [laugh, kept, off] = [samples, out[0], out[0].map((x, i) => x - samples[i])].map((list) => power(list, at, at + 0.6));
	assert.ok(Math.abs(laugh - kept) < 1.5 && off < laugh - 8, `${laugh} dB, kept ${kept} dB, beside it ${off} dB`);
});

/** A recording with a picture: a voice in the middle of a song. */
function record(folder, seconds = 8) {
	const { samples, words } = spoken(seconds, RATE);
	const [left, right] = under(samples, band(seconds, RATE).sides, 6);
	const raw = Buffer.alloc(samples.length * 8);
	samples.forEach((x, i) => {
		raw.writeFloatLE(x + left[i], i * 8);
		raw.writeFloatLE(x + right[i], i * 8 + 4);
	});
	const path = `${folder}/talk.mp4`;
	execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "f32le", "-ar", String(RATE), "-ac", "2", "-i", "-", "-f", "lavfi", "-i", `color=blue:s=160x90:r=10:d=${seconds}`, "-map", "1:v", "-map", "0:a", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", path], { input: raw, windowsHide: true });
	return { path, words };
}
const samplesOf = (path) => {
	const file = readFileSync(path);
	return new Int16Array(file.buffer.slice(file.byteOffset + 44, file.byteOffset + file.length));
};

test("the two files are as long as the sound and add up to it, sample by sample", TIME, async (t) => {
	const folder = await tempRoot(t);
	const { path, words } = record(folder);
	const [voice, background] = [`${folder}/a.part`, `${folder}/b.part`];
	const shares = [];
	assert.equal((await separated(path, { from: 2.5, until: 7.25, words, voice, background }, { command: [], told: ({ share }) => shares.push(share) })).by, "words");
	execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", "2.5", "-t", "4.75", "-i", path, "-map", "0:a", "-af", "aresample=48000:async=1:first_pts=0,apad,atrim=end_sample=228000", "-c:a", "pcm_s16le", "-bitexact", "-map_metadata", "-1", "-f", "wav", `${folder}/all.wav`], { windowsHide: true });
	const [all, one, other] = [`${folder}/all.wav`, voice, background].map(samplesOf);
	assert.deepEqual([all.length, one.length, other.length], [228000 * 2, 228000 * 2, 228000 * 2]);
	assert.equal(all.findIndex((x, i) => x !== one[i] + other[i]), -1);
	assert.equal(shares.at(-1), 1);
	// Past the end of the file is silence, so that a clip as long as its picture gets what it asked for.
	await separated(path, { from: 5, until: 9, words, voice, background }, { command: [] });
	assert.equal(samplesOf(voice).length, 4 * RATE * 2);
	await assert.rejects(separated(path, { from: 0, until: 4, words: [["all", 0, 8]], voice, background }, { command: [] }), /about a second without words/i);
	const stop = AbortSignal.abort();
	await assert.rejects(separated(path, { from: 0, until: 4, words, voice, background }, { command: [], signal: stop }), /It was stopped/);
	await assert.rejects(separated(path, { from: 0, until: 4, words, voice, background }, { command: [], ffmpeg: "no-such-program" }), /FFmpeg is not installed/);
});

test("a minute of stereo sound takes much less than a minute", TIME, async (t) => {
	const folder = await tempRoot(t);
	const { path, words } = record(folder, 60);
	// The time the processor worked on it: other checks that run beside this one do not make it longer.
	const before = process.cpuUsage();
	await separated(path, { from: 0, until: 60, words, voice: `${folder}/a.part`, background: `${folder}/b.part` }, { command: [] });
	const { user, system } = process.cpuUsage(before);
	const took = (user + system) / 1e6;
	console.log(`a minute of stereo sound is taken apart in ${took.toFixed(1)} s`);
	assert.ok(took < 45, `${took} s`);
});

test("a program of the person's own does it, and one that fails or does not line up says so", TIME, async (t) => {
	assert.deepEqual(ownSeparate({ BLOOD_SEPARATE: '"my program" --fast', BOPENCUT_SEPARATE: "old" }), ["my program", "--fast"]);
	assert.deepEqual([ownSeparate({ BOPENCUT_SEPARATE: "old" }), ownSeparate({})], [["old"], []]);
	const folder = await tempRoot(t);
	const { path } = record(folder, 3);
	const wish = { from: 0.5, until: 2.5, voice: `${folder}/a.part`, background: `${folder}/b.part` };
	assert.deepEqual(await separated(path, wish, { command: own() }), { by: "command" });
	assert.equal(samplesOf(wish.voice).length, 2 * RATE * 2);
	await assert.rejects(separated(path, wish, { command: own("fails") }), /failed: no room on the graphics card/);
	await assert.rejects(separated(path, wish, { command: own("short") }), /The background is 1 s long and the sound 2 s, so it would not line up/);
	await assert.rejects(separated(path, wish, { command: ["no-such-program"] }), /is not there: no-such-program/);
	await assert.rejects(separated(path, wish, { command: own("slow"), patience: 300 }), /took longer than/);
});

test("an agent takes the voice of a clip apart, and a page gets the same files", WIRED, async (t) => {
	const [root, footage] = [await tempRoot(t), await tempRoot(t)];
	const { words } = record(footage);
	const rooms = makeRooms(root);
	const outside = new Outside({ root });
	const agents = new Agents({ rooms, outside, files: new Files({ root, outside, folders: [footage] }) });
	t.after(async () => {
		await agents.close();
		await rooms.close();
	});
	const ask = async (...ops) => {
		const got = await agents.tool("do", { ops });
		return got.text ?? got.why;
	};
	await ask({ do: "new", name: "Film", shape: "tall" }, { do: "media.add", path: "talk.mp4" }, { do: "place", media: "talk", duration: 8, id: "take" }, { do: "sound.set", clip: "take", volume: -3 });
	assert.match(await ask({ do: "sound.separate", clip: "take" }), /has no words yet/);
	await ask({ do: "media.words", media: "talk", words });
	assert.match(await ask({ do: "sound.separate", clip: "take", stop: true }), /This is not being worked on/);
	const made = await ask({ do: "sound.separate", clip: "take" });
	assert.match(made, /1 sound\.separate: ok voice=\S+ background=\S+ muted=take by=words/, made);
	assert.equal((await (await rooms.open("film")).flush()).ok, true);
	const { tracks } = JSON.parse(await fileText(root, "film")).scenes[0];
	const [voice, background] = tracks.audio.map((track) => track.elements[0]);
	assert.deepEqual([tracks.audio.length, voice.name, background.name, tracks.main.elements[0].params.muted], [2, "voice", "background", true]);
	assert.deepEqual([voice, background].map(({ startTime, duration, trimStart, params }) => [startTime, duration, trimStart, params.volume]), [[0, 960000, 0, -3], [0, 960000, 0, -3]]);
	// The words go along with the voice, and in the background nobody speaks.
	const { files } = outside.kept("film", "media");
	const file = (id) => files.find((one) => one.id === id);
	assert.deepEqual([file(voice.mediaId).name, file(background.mediaId).name], ["talk voice.wav", "talk background.wav"]);
	assert.deepEqual([outside.words("film", voice.mediaId).length, outside.words("film", background.mediaId)], [words.length, null]);
	assert.deepEqual(file(background.mediaId).heard, [[0, 8]]);
	// A page asks for the same part: nothing is made twice.
	const { fields } = await agents.neededBy("film", "sound.separate", {}, { needs: ["parts"], media: "talk", number: 0, from: 0, to: 8, clips: ["take"] });
	assert.deepEqual([fields.parts.voice, fields.parts.by], [{ media: voice.mediaId, length: 8 }, "words"]);
	assert.equal(outside.kept("film", "media").files.length, 3);
	// Of a file alone, and what is half done is not left lying about.
	assert.match(await ask({ do: "sound.separate", media: "talk", start: 1, end: 7.5 }), /ok voice=\S+ background=\S+ start=1 seconds=6.5 by=words/);
	assert.deepEqual(readdirSync(outside.copies("film")).filter((name) => name.endsWith(".part")), []);
});
