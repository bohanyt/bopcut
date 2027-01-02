// The thread of hear.js.

import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { parentPort, workerData } from "node:worker_threads";
import { findBeats, RATE as BEAT_RATE } from "../web/sound/beats.js";
import { Loudly, Waving } from "../web/sound/loud.js";
import { covered, loudness } from "../web/sound/measure.js";
import { Listener } from "../web/sound/noise.js";
import { openFilm } from "../web/sources/film.js";
import { apart, decoded, only, RATE, SECOND, soundsOf } from "./mix.js";
import { ONLY_MEDIA } from "./only-media.js";

const { what, ffmpeg } = workerData;
let hearing = null;

parentPort.on("message", () => {
	hearing?.kill();
	parentPort.close();
});

/** Hours of sound pass through here, a piece at a time. `seconds` is how long the file is, where somebody knows. */
async function loud(path, ear, track = 0, seconds = 0) {
	const child = spawn(ffmpeg, ["-v", "error", "-nostdin", ...ONLY_MEDIA, "-i", path, "-map", `0:a:${track}`, "-ac", "2", "-ar", String(RATE), "-f", "f32le", "-"], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
	hearing = child;
	await new Promise((done, fail) => child.once("spawn", done).once("error", fail));
	let rest = Buffer.alloc(0);
	let done = 0;
	let told = Date.now();
	for await (const part of child.stdout) {
		const all = rest.length ? Buffer.concat([rest, part]) : part;
		const count = Math.floor(all.length / 8);
		rest = all.subarray(count * 8);
		const both = new Float32Array(count * 2);
		new Uint8Array(both.buffer).set(all.subarray(0, count * 8));
		const [left, right] = [new Float32Array(count), new Float32Array(count)];
		for (let i = 0; i < count; i++) [left[i], right[i]] = [both[i * 2], both[i * 2 + 1]];
		ear.add(left, right);
		done += count;
		if (seconds > 0 && Date.now() - told > 250) {
			told = Date.now();
			parentPort.postMessage({ share: Math.min(1, done / RATE / seconds) });
		}
	}
	return ear.result();
}

/** The noise of a few parts of a file. */
async function floor(path, track, parts) {
	const ear = new Listener(RATE);
	for (const [from, to] of parts) {
		const heard = await decoded(ffmpeg, path, from, to, { track, exact: true });
		if (heard) ear.add(heard.left, heard.right);
	}
	return ear.result()?.noise ?? null;
}

/** The first 20 minutes count, as in the page (`web/sound/measure.js`). */
async function beats(path, track) {
	const child = spawn(ffmpeg, ["-v", "error", "-nostdin", ...ONLY_MEDIA, "-i", path, "-map", `0:a:${track}`, "-ac", "1", "-ar", String(BEAT_RATE), "-t", "1200", "-f", "f32le", "-"], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
	hearing = child;
	await new Promise((done, fail) => child.once("spawn", done).once("error", fail));
	const parts = [];
	for await (const part of child.stdout) parts.push(part);
	const all = Buffer.concat(parts);
	const song = new Float32Array(Math.floor(all.length / 4));
	new Uint8Array(song.buffer).set(all.subarray(0, song.length * 4));
	return findBeats(song, BEAT_RATE);
}

/** What sounds in a scene, and what reads the files of it. */
async function listen({ text, scene, files, core }) {
	const { instance } = await WebAssembly.instantiate(await readFile(core), {});
	instance.exports._initialize?.();
	if (!instance.exports.sounds_core) throw Error("the module has no sounds");
	const film = openFilm(instance.exports, typeof text === "string" ? text : new TextDecoder().decode(text), { scene, files: Object.keys(files).map((id) => ({ id })) });
	const read = (sound, from, to) => (sound.inProject && Object.hasOwn(files, sound.name) ? decoded(ffmpeg, files[sound.name], from, to, { track: Math.max(0, Math.floor(sound.settings["sound.track"] ?? 0)) }) : null);
	return { heard: soundsOf(film), read, seconds: film.seconds };
}

/** So many seconds of a clip are held at a time. */
const PIECE = 20;

/** How loud each clip is by itself, `{ id: { lufs, peak } }`, null for a silent one. `louder` are decibels more, by clip. */
async function clipsMeasured({ clips, louder = {}, ...rest }) {
	const { heard, read, seconds } = await listen(rest);
	const all = heard(0, Math.ceil(seconds * SECOND));
	const out = {};
	for (const clip of clips) {
		const mine = all.filter(({ key }) => key.split("/")[0] === clip);
		const [first, last] = [Math.min(...mine.map(({ start }) => start)) / SECOND, Math.max(...mine.map(({ end }) => end)) / SECOND];
		const gain = 10 ** ((louder[clip] ?? 0) / 20);
		const raised = (from, to) => heard(from, to).map((sound) => ({ ...sound, points: sound.points.map((x, i) => (i % 3 === 1 ? x * gain : x)) }));
		async function* pieces() {
			for (let from = first; from < last; from += PIECE) {
				const to = Math.min(last, from + PIECE);
				yield (await only(raised, clip, from, to, read)) ?? [new Float32Array(Math.round((to - from) * RATE))];
			}
		}
		out[clip] = mine.length ? await loudness(pieces(), { rate: RATE }) : null;
	}
	return out;
}

async function coveredOnes({ sounds, ...rest }) {
	const { heard, read } = await listen(rest);
	const out = {};
	for (const { key, from, to } of sounds) {
		const { mine, rest } = await apart(heard, key, from, to, read);
		if (mine) out[key] = (await covered([mine], [rest], { rate: RATE }))?.raise ?? null;
	}
	return out;
}

try {
	const { path, track, seconds } = workerData;
	parentPort.postMessage(what === "loud" ? { loud: await loud(path, new Loudly(RATE), 0, seconds) } : what === "wave" ? { wave: await loud(path, new Waving(RATE), track) } : what === "floor" ? { floor: await floor(path, track, workerData.parts) } : what === "beats" ? { beats: await beats(path, track) } : what === "clips" ? { measured: await clipsMeasured(workerData) } : { covered: await coveredOnes(workerData) });
} catch (error) {
	parentPort.postMessage({ why: error.code === "ENOENT" ? "Nothing can be heard here: FFmpeg is not installed." : `Nothing can be heard: ${error.message}` });
}
