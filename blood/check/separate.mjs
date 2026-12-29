// Measures how well a voice comes apart from the music under it (server/voice-apart.js), on sound that is made here:
//   node blood/check/separate.mjs [seconds] [which of them, as 0,2]
//
// Both are known by themselves, so what is left of the music in the voice can be told, and what is lost of the voice.
import { performance } from "node:perf_hooks";
import { voiceApart } from "../server/voice-apart.js";
import { band, measured, spoken } from "./lib/voices.mjs";

const RATE = 48000;
const seconds = Number(process.argv[2]) || 12;
const only = process.argv[3]?.split(",").map(Number);
const { samples: voice, words } = spoken(seconds, RATE);
let failed = false;
let count = 0;
/** How loud a sound is on the whole. */
const level = (list) => Math.sqrt(list.reduce((sum, one) => sum + one.reduce((all, x) => all + x * x, 0) / one.length, 0) / list.length);
/** The music is `under` decibels quieter than the voice. `least`: so many decibels of it have to go, and `most` of the voice may. */
async function look(name, music, { left = 1, right = 1, least = 0, most = 99, under = 6 } = {}) {
	if (only && !only.includes(count++)) return;
	const loud = (level([voice]) / Math.max(1e-9, level(music))) * 10 ** (-under / 20);
	const sounds = music.map((one) => one.map((x) => x * loud));
	const both = [left, right].slice(0, sounds.length).map((by) => voice.map((x) => x * by));
	const mix = both.map((one, side) => one.map((x, i) => x + sounds[side][i]));
	const out = mix.map(() => new Float32Array(voice.length));
	const read = (from, many) => mix.map((one) => Float32Array.from({ length: many }, (_, i) => one[from + i] ?? 0));
	const put = (from, list) => list.forEach((one, side) => out[side].set(one, from));
	const began = performance.now();
	const how = await voiceApart({ rate: RATE, channels: mix.length, count: voice.length, read, put, words });
	const took = (performance.now() - began) / 1000;
	const got = measured({ voices: both, sounds, out, words, rate: RATE });
	const isGood = got.gone >= least && got.lost <= most;
	failed ||= !isGood;
	const db = (x) => `${x.toFixed(1)} dB`;
	console.log(`${isGood ? "ok  " : "FAIL"} ${name} (${how}): of the music ${db(got.gone)} is gone from the voice, ${db(got.pauses)} in the pauses; the voice is ${db(got.before)} above what is not it before, ${db(got.after)} after; ${db(got.lost)} quieter itself; ${(seconds / took).toFixed(0)} times as fast as it plays`);
}

const song = band(seconds, RATE);
await look("a song", [song.middle]);
await look("a song as loud as the voice", [song.middle], { under: 0 });
await look("a song in stereo", song.sides);
await look("a song in stereo, the voice on the left", song.sides, { right: 0 });
await look("noise", [song.noise]);
await look("nothing", [new Float32Array(voice.length)]);
process.exit(failed ? 1 : 0);
