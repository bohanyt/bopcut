// Beats, times of speech and sounds nobody hears, on made-up sounds:
//   node blood/check/sound/listen.mjs

import { clock } from "../lib/clock.mjs";
import { beats, covered, speech } from "../../web/sound/measure.js";
import { check, finish, make, noise, RATE, sine, within } from "./lib.mjs";

const pieces = (data, size = 4 * RATE) => Array.from({ length: Math.ceil(data.length / size) }, (_, i) => [data.subarray(i * size, (i + 1) * size)]);

// ── Beats ───────────────────────────────────────────────────────────────────────────────────────────────────
/** Hits like those of a drum from `start` on, every fourth louder, over a little noise. */
function drum(bpm, seconds, start) {
	const hiss = noise(1);
	const out = make(seconds, () => 0.01 * hiss());
	for (let beat = 0; start + (beat * 60) / bpm < seconds; beat++) {
		const at = Math.round((start + (beat * 60) / bpm) * RATE);
		for (let i = 0; i < 1700 && at + i < out.length; i++) out[at + i] += (beat % 4 ? 0.36 : 0.6) * Math.exp(-i / 260) * (0.5 * hiss() + Math.sin(i * 0.07));
	}
	return out;
}
for (const [bpm, start] of [[75, 0.3], [97, 0.4], [120, 0.25], [140, 0.1], [160, 0.2]]) {
	const found = await beats(pieces(drum(bpm, 30, start)));
	const period = 60 / bpm;
	within(`${bpm} a minute`, found?.bpm ?? 0, bpm - 0.5, bpm + 0.5);
	if (!found) continue;
	const off = found.at.map((t) => t - start - Math.round((t - start) / period) * period);
	within(`${bpm}: every beat on its hit`, 1000 * Math.max(...off.map(Math.abs)), 0, 15, " ms");
	console.log(`       mean ${(1000 * off.reduce((a, b) => a + b, 0)) / off.length} ms, strength ${found.strength}`);
	check(`${bpm}: none is missing`, found.at.length >= Math.floor((30 - start) / period) - 1, `${found.at.length}`);
	check(`${bpm}: the bar begins with the loud one`, Math.abs(Math.round((found.at[found.bar] - start) / period) % 4) === 0, String(found.bar));
	check(`${bpm}: as sound.beats takes it`, found.at.every((t, i) => t >= 0 && (!i || t - found.at[i - 1] >= 0.01)) && Number.isInteger(found.bar) && found.strength > 0.5);
}
/** A kick on one and three, a snare on two and four, eighths between them, a bass line. */
const band = make(40, () => 0);
{
	const hiss = noise(1, 3);
	for (let eighth = 0; eighth * 0.25 < 40; eighth++) {
		const at = Math.round(eighth * 0.25 * RATE);
		const beat = eighth % 8;
		const [level, hz, falls, hissing] = beat === 0 ? [0.8, 60, 5000, 0.05] : beat === 4 ? [0.5, 60, 5000, 0.05] : beat % 4 === 2 ? [0.4, 190, 2500, 0.7] : [0.12, 5000, 700, 1];
		for (let i = 0; i < 12000 && at + i < band.length; i++) band[at + i] += level * Math.exp(-i / falls) * (hissing * hiss() + (1 - hissing) * Math.sin((2 * Math.PI * hz * i) / RATE));
		for (let i = 0; i < 12000 && at + i < band.length; i++) band[at + i] += 0.1 * Math.sin((2 * Math.PI * (80 + 10 * ((eighth >> 2) % 3)) * (at + i)) / RATE);
	}
	const found = await beats(pieces(band));
	within("a small band at 120", found?.bpm ?? 0, 119.5, 120.5);
	const off = (found?.at ?? [9]).map((t) => t - Math.round(t * 2) / 2);
	within("its beats are the beats", 1000 * Math.max(...off.map(Math.abs)), 0, 20, " ms");
	check("its bar begins with the kick", found && Math.round(found.at[found.bar] * 2) % 4 === 0, String(found?.at[found.bar]));
}
// A cymbal between two beats is softer than the drum on them, and as sudden.
for (const soft of [0.1, 0.2, 0.35]) {
	const hiss = noise(1, 3);
	const pattern = make(16, () => 0);
	for (let eighth = 0; eighth < 64; eighth++) {
		const at = eighth * 0.25 * RATE;
		for (let i = 0; i < 12000 && at + i < pattern.length; i++) pattern[at + i] += eighth % 2 ? soft * Math.exp(-i / 700) * hiss() : 0.7 * Math.exp(-i / 3000) * Math.sin((2 * Math.PI * 60 * i) / RATE);
	}
	const found = await beats(pieces(pattern));
	const off = (found?.at ?? [9.25]).map((t) => t - Math.round(t * 2) / 2);
	within(`a cymbal of ${soft} between the drums is no beat`, 1000 * Math.max(...off.map(Math.abs)), 0, 30, " ms");
}
check("noise has no beat", (await beats(pieces(make(30, noise(0.3))))) === null);
const tones = (...all) => (i) => all.reduce((sum, hz) => sum + sine(hz, 0.2)(i), 0);
for (const [what, ...all] of [["a hum", 50, 150], ["a tone", 300], ["a chord that stays", 261.6, 329.6, 392]]) check(`${what} has no beat`, (await beats(pieces(make(30, tones(...all))))) === null);
check("silence neither", (await beats(pieces(new Float32Array(10 * RATE)))) === null && (await beats([])) === null);
check("two seconds are too short", (await beats(pieces(drum(120, 2, 0)))) === null);
const song = drum(120, 60, 0);
let took = clock();
await beats(pieces(song));
within("time for a second of a song", took() / 60, 0, 20, " ms");

// ── Speech ──────────────────────────────────────────────────────────────────────────────────────────────────
/** Syllables, four a second, in the stretches given; a room of -60 dB. */
function talk(seconds, spoken, level = 0.2, room = 0.001) {
	const hiss = noise(room, 11);
	return make(seconds, (i) => {
		const t = i / RATE;
		const says = spoken.some(([a, b]) => t >= a && t < b);
		return hiss() + (says ? level * (0.35 + 0.65 * Math.abs(Math.sin(Math.PI * 4 * t))) * (Math.sin((2 * Math.PI * 150 * i) / RATE) + 0.4 * Math.sin((2 * Math.PI * 900 * i) / RATE)) : 0);
	});
}
const close = (found, wanted, by = 0.05) => found.length === wanted.length && found.every(([a, b], i) => Math.abs(a - wanted[i][0]) <= by && Math.abs(b - wanted[i][1]) <= by);
const spoken = [[1, 3], [4.5, 7.25]];
let found = await speech(pieces(talk(9, spoken)));
check("where somebody speaks", close(found, spoken), JSON.stringify(found));
found = await speech(pieces(talk(9, spoken)), { from: 20 });
check("in seconds of the timeline", close(found, spoken.map((x) => x.map((t) => t + 20))), JSON.stringify(found));
found = await speech(pieces(talk(6, [[1, 2], [2.2, 3]])));
check("a short pause is part of it", close(found, [[1, 3]]), JSON.stringify(found));
const pop = talk(6, [[1, 3]]);
for (let i = 0; i < 0.06 * RATE; i++) pop[5 * RATE + i] = 0.3;
found = await speech(pieces(pop));
check("a pop is none", close(found, [[1, 3]]), JSON.stringify(found));
found = await speech(pieces(talk(9, spoken, 0.2, 0.02)));
check("in a loud room", close(found, spoken, 0.08), JSON.stringify(found));
check("a hum, noise and silence are no speech", (await speech(pieces(make(5, sine(200, 0.3))))).length + (await speech(pieces(make(5, noise(0.2))))).length + (await speech(pieces(new Float32Array(RATE)))).length + (await speech([])).length === 0);

// ── Sounds nobody hears ─────────────────────────────────────────────────────────────────────────────────────
const over = (alone, rest) => covered(pieces(alone), pieces(rest));
const voice = make(1, sine(1000, 0.2));
let lost = await over(make(1, sine(1000, 0.05)), voice);
check("12 dB under a voice on its own tone: 13 dB bring it out", lost?.raise === 13, JSON.stringify(lost));
check("raised by that it is heard", (await over(make(1, sine(1000, 0.05 * 10 ** (13 / 20))), voice)) === null);
check("alone it is", (await over(make(1, sine(1000, 0.05)), new Float32Array(RATE))) === null);
check("under a voice turned down by 13 dB it is", (await over(make(1, sine(1000, 0.05)), voice.map((x) => x * 10 ** (-13 / 20)))) === null);
check("a deep sound comes through a high one", (await over(make(1, sine(100, 0.05)), voice)) === null);
const click = make(0.02, sine(1000, 0.05));
lost = await over(click, voice.subarray(0, click.length));
check("a click of 20 ms is judged too", lost?.raise === 13, JSON.stringify(lost));
check("silence is not lost", (await over(new Float32Array(RATE), voice)) === null);
const half = make(1, (i) => (i < 0.7 * RATE ? 0.2 : 0) * Math.sin((2 * Math.PI * 1000 * i) / RATE));
check("a third of it in the clear is enough", (await over(make(1, sine(1000, 0.05)), half)) === null);
finish();
