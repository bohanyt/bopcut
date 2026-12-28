// The thread of hear.js.

import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { parentPort, workerData } from "node:worker_threads";
import { findBeats, RATE as BEAT_RATE } from "../web/sound/beats.js";
import { Loudly } from "../web/sound/loud.js";
import { covered } from "../web/sound/measure.js";
import { openFilm } from "../web/sources/film.js";
import { apart, decoded, RATE, soundsOf } from "./mix.js";

const { what, ffmpeg } = workerData;
let hearing = null;

parentPort.on("message", () => {
	hearing?.kill();
	parentPort.close();
});

/** Hours of sound pass through here, a piece at a time. */
async function loud(path) {
	const ear = new Loudly(RATE);
	const child = spawn(ffmpeg, ["-v", "error", "-nostdin", "-i", path, "-map", "0:a:0", "-ac", "2", "-ar", String(RATE), "-f", "f32le", "-"], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
	hearing = child;
	await new Promise((done, fail) => child.once("spawn", done).once("error", fail));
	let rest = Buffer.alloc(0);
	for await (const part of child.stdout) {
		const all = rest.length ? Buffer.concat([rest, part]) : part;
		const count = Math.floor(all.length / 8);
		rest = all.subarray(count * 8);
		const both = new Float32Array(count * 2);
		new Uint8Array(both.buffer).set(all.subarray(0, count * 8));
		const [left, right] = [new Float32Array(count), new Float32Array(count)];
		for (let i = 0; i < count; i++) [left[i], right[i]] = [both[i * 2], both[i * 2 + 1]];
		ear.add(left, right);
	}
	return ear.result();
}

/** The first 20 minutes count, as in the page (`web/sound/measure.js`). */
async function beats(path, track) {
	const child = spawn(ffmpeg, ["-v", "error", "-nostdin", "-i", path, "-map", `0:a:${track}`, "-ac", "1", "-ar", String(BEAT_RATE), "-t", "1200", "-f", "f32le", "-"], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
	hearing = child;
	await new Promise((done, fail) => child.once("spawn", done).once("error", fail));
	const parts = [];
	for await (const part of child.stdout) parts.push(part);
	const all = Buffer.concat(parts);
	const song = new Float32Array(Math.floor(all.length / 4));
	new Uint8Array(song.buffer).set(all.subarray(0, song.length * 4));
	return findBeats(song, BEAT_RATE);
}

async function coveredOnes({ text, scene, sounds, files, core }) {
	const { instance } = await WebAssembly.instantiate(await readFile(core), {});
	instance.exports._initialize?.();
	if (!instance.exports.sounds_core) throw Error("the module has no sounds");
	const film = openFilm(instance.exports, typeof text === "string" ? text : new TextDecoder().decode(text), { scene, files: Object.keys(files).map((id) => ({ id })) });
	const heard = soundsOf(film);
	const read = (sound, from, to) => (sound.inProject && Object.hasOwn(files, sound.name) ? decoded(ffmpeg, files[sound.name], from, to, { track: Math.max(0, Math.floor(sound.settings["sound.track"] ?? 0)) }) : null);
	const out = {};
	for (const { key, from, to } of sounds) {
		const { mine, rest } = await apart(heard, key, from, to, read);
		if (mine) out[key] = (await covered([mine], [rest], { rate: RATE }))?.raise ?? null;
	}
	return out;
}

try {
	const { path, track } = workerData;
	parentPort.postMessage(what === "loud" ? { loud: await loud(path) } : what === "beats" ? { beats: await beats(path, track) } : { covered: await coveredOnes(workerData) });
} catch (error) {
	parentPort.postMessage({ why: error.code === "ENOENT" ? "Nothing can be heard here: FFmpeg is not installed." : `Nothing can be heard: ${error.message}` });
}
