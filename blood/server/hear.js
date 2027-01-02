// What a server hears for an agent: how loud a recording is as it goes on, which short sounds of a timeline nobody
// hears, and the clicks of a text that types itself. The measuring is that of the page (`web/sound`); the sound of the
// files comes from FFmpeg, in a thread of its own, so that the server goes on answering.

import { typing } from "../web/sound/typing.js";
import { Refusal } from "./refusal.js";
import { inThread } from "./thread.js";

const work = new URL("./hear-worker.js", import.meta.url);
const FFMPEG = () => process.env.BLOOD_FFMPEG || "ffmpeg";

/** How loud a file is: `{ step, levels, quiet }`, as `web/sound/loud.js` says it. With its `seconds`, `told({ part })` hears how far it is. */
export async function loudOf(path, { signal, seconds, told, ffmpeg = FFMPEG() } = {}) {
	return (await inThread(work, { what: "loud", path, seconds, ffmpeg }, { signal, told: ({ share }) => told?.({ part: share }), longest: 1800000, tooLong: "This recording is too long to measure.", fell: "It can't be measured" })).loud;
}

/** How loud a file is, 25 times a second, as `shapes.wave` keeps it (`Waving` in `web/sound/loud.js`). `track`: which of its audio tracks. */
export async function waveOf(path, { track = 0, signal, ffmpeg = FFMPEG() } = {}) {
	return (await inThread(work, { what: "wave", path, track, ffmpeg }, { signal, longest: 1800000, tooLong: "This recording is too long to measure.", fell: "It can't be measured" })).wave;
}

/** The steady noise in `parts` of a file, `[[from, to], …]` in seconds, as `sound.denoise` keeps it, or null where nobody hears one. */
export async function floorOf(path, { track = 0, parts, signal, ffmpeg = FFMPEG() } = {}) {
	return (await inThread(work, { what: "floor", path, track, parts, ffmpeg }, { signal, tooLong: "Listening to the noise takes too long.", fell: "The noise can't be heard" })).floor;
}

/** The beats of a song, one audio track of a file: `{ at, bar, bpm, strength }` as `web/sound/beats.js` finds them, or null. */
export async function beatsOf(path, { track = 0, signal, ffmpeg = FFMPEG() } = {}) {
	return (await inThread(work, { what: "beats", path, track, ffmpeg }, { signal, tooLong: "Finding the beats takes too long.", fell: "The beats can't be found" })).beats;
}

/**
 * Which sounds are lost under the others: `{ key: decibels that bring it out, or null }`. `sounds` are
 * `[{ key, from, to }]` in seconds of the timeline, `text` the project, `scene` one of it, `files` `{ id: path }`, and
 * `core` the path of the module that tells what sounds at a moment (`open_core`, `sounds_core`). One whose file can't be
 * read is left out.
 */
export async function coveredIn({ text, scene, sounds, files, core }, { signal, ffmpeg = FFMPEG() } = {}) {
	if (!core) throw new Refusal("call", "Nothing here can listen to a timeline.");
	return (await inThread(work, { what: "covered", text, scene, sounds, files, core, ffmpeg }, { signal, tooLong: "Listening takes too long. Send \"from\" and \"to\" for a part of the timeline.", fell: "Nothing can be heard" })).covered;
}

/**
 * How loud clips are, each by itself with its volume and its effects: `{ clip: { lufs, peak } }`, null for a silent one.
 * `louder` moves the volume of some first, `{ clip: decibels }`. The rest is that of `coveredIn`.
 */
export async function clipsLoud({ text, scene, clips, louder, files, core }, { signal, ffmpeg = FFMPEG() } = {}) {
	if (!core) throw new Refusal("call", "Nothing here can listen to a timeline.");
	return (await inThread(work, { what: "clips", text, scene, clips, louder, files, core, ffmpeg }, { signal, longest: 1800000, tooLong: "Listening takes too long. Send fewer clips.", fell: "Nothing can be heard" })).measured;
}

/** The clicks of keys, `[[0.1, "letter"], …]`, as a sound file (WAV, 16 bits, one channel). */
export function clicksOf(keys, rate = 48000) {
	const sound = typing(keys, rate);
	const file = Buffer.alloc(44 + sound.length * 2);
	file.write("RIFF", 0, "latin1");
	file.writeUInt32LE(file.length - 8, 4);
	file.write("WAVEfmt ", 8, "latin1");
	file.writeUInt32LE(16, 16);
	file.writeUInt16LE(1, 20);
	file.writeUInt16LE(1, 22);
	file.writeUInt32LE(rate, 24);
	file.writeUInt32LE(rate * 2, 28);
	file.writeUInt16LE(2, 32);
	file.writeUInt16LE(16, 34);
	file.write("data", 36, "latin1");
	file.writeUInt32LE(sound.length * 2, 40);
	for (let i = 0; i < sound.length; i++) file.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sound[i])) * 32767), 44 + i * 2);
	return file;
}
