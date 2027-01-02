// Lining up recordings by what they heard, on made-up moments: two microphones with their own sound, room, hiss, rate and
// clock. A place counts as right within a quarter of a frame at 30 frames a second.
//   node blood/check/sound/align.mjs

import { clock } from "../lib/clock.mjs";
import { lineUp, placesOf, printOf } from "../../web/sound/align.js";
import { check, finish, noise, within } from "./lib.mjs";

const RATE = 16000;
const QUARTER = 1000 / 30 / 4;

/** Something that happens in a room: syllables, knocks and tones, each at its own moment. The same `seed`, the same. */
function moment(seed, seconds, { every = 0.23 } = {}) {
	const next = noise(1, seed);
	const chance = () => (next() + 1) / 2;
	const out = [];
	for (let t = 0.2; t < seconds; t += every * (0.4 + 1.2 * chance())) {
		// Now and then somebody takes a breath.
		if (chance() < 0.12) t += 0.5;
		const hz = 180 * 2 ** (4 * chance());
		out.push({ t, long: 0.05 + 0.15 * chance(), loud: 0.05 + 0.25 * chance() ** 2, tones: [hz, hz * (1.4 + chance()), hz * (2.5 + 2 * chance())].filter((x) => x < 3800), phase: chance() * 6 });
	}
	return out;
}

/**
 * What a microphone keeps of it from `from` on: `drift` is how much faster its clock runs, `bright` how much it takes of
 * high and low tones, `echo` a list of `[seconds, how loud]`, `hiss` its noise.
 */
async function heard(events, from, seconds, { rate = RATE, gain = 1, bright = 0, echo = [], hiss = 0.001, drift = 0, seed = 99 } = {}) {
	const out = new Float32Array(Math.round(seconds * rate));
	const own = noise(hiss, seed);
	for (let i = 0; i < out.length; i++) out[i] = own();
	for (const [late, share] of [[0, 1], ...echo])
		for (const { t, long, loud, tones, phase } of events) {
			const start = (t + late - from) * (1 + drift);
			const end = Math.min(out.length, Math.ceil((start + 2 * long) * rate));
			for (let i = Math.max(0, Math.ceil(start * rate)); i < end; i++) {
				const x = i / rate - start;
				const height = Math.min(1, x / 0.004) * Math.exp((-4 * x) / long);
				let sum = 0;
				for (const hz of tones) sum += (hz / 800) ** bright * Math.sin(2 * Math.PI * hz * x + phase);
				out[i] += gain * share * loud * height * sum;
			}
		}
	return printOf([[out]], { rate });
}

const right = (name, found, seconds, most = QUARTER) => {
	check(`${name}: it is sure`, found?.sure === true, JSON.stringify(found));
	within(`${name}: how far off`, Math.abs((found?.at ?? 99) - seconds) * 1000, 0, most, " ms");
};

const talk = moment(5, 80);
const camera = await heard(talk, 0, 60);
right("the same sound a little later", lineUp(camera, await heard(talk, 12.3456, 40)), 12.3456);
right("the other one began first", lineUp(await heard(talk, 12.3456, 40), camera), -12.3456);
right("a phone: thin, soft, noisy, at 44,100", lineUp(camera, await heard(talk, 7.0071, 45, { rate: 44100, gain: 0.15, bright: 0.8, hiss: 0.004 })), 7.0071);
right("a far camera: dull, with the echo of a room", lineUp(camera, await heard(talk, 3.21, 50, { rate: 48000, gain: 0.4, bright: -0.8, hiss: 0.003, echo: [[0.021, 0.6], [0.047, 0.5], [0.083, 0.4], [0.13, 0.3]] })), 3.21);
right("a strong echo: within half a frame", lineUp(camera, await heard(talk, 3.21, 50, { echo: [[0.012, 1.1], [0.029, 0.9], [0.06, 0.8], [0.11, 0.6], [0.2, 0.4]] })), 3.21, 2 * QUARTER);
right("only the last six seconds are shared", lineUp(await heard(talk, 0, 30), await heard(talk, 24, 40)), 24);
right("six seconds each", lineUp(await heard(talk, 10, 6), await heard(talk, 10.5, 6)), 0.5);
check("less than three seconds shared is never sure", !lineUp(await heard(talk, 0, 30), await heard(talk, 28, 40))?.sure);

const quiet = await heard([], 0, 30, { hiss: 0 });
check("silence has no place", lineUp(camera, quiet) === null && lineUp(quiet, camera) === null);
check("nor has a second of sound", lineUp(camera, await heard(talk, 5, 1)) === null);
const [stands, agreements] = [[], []];
for (let seed = 1; seed <= 20; seed++) {
	const found = lineUp(await heard(moment(100 + seed, 60), 0, 20 + seed), await heard(moment(200 + seed, 60), 0, 45 - seed, { seed }));
	if (found?.sure) check(`strangers ${seed} are never sure`, false, JSON.stringify(found));
	stands.push(found?.stands ?? 0);
	agreements.push(found?.agreement ?? 0);
}
within("20 pairs that heard different things: the best stands out so far", Math.max(...stands), 0, 7);
console.log(`       and agrees to ${Math.max(...agreements).toFixed(2)} at most`);
const hiss = lineUp(await heard([], 0, 30, { hiss: 0.01, seed: 3 }), await heard([], 0, 30, { hiss: 0.01, seed: 4 }));
check("two that only heard hiss are not sure", !hiss?.sure, JSON.stringify(hiss));
// Two bars of two seconds, over and over.
const loop = moment(9, 2);
const song = Array.from({ length: 30 }, (_, n) => loop.map((one) => ({ ...one, t: one.t + 2 * n }))).flat();
const repeats = lineUp(await heard(song, 0, 60), await heard(song, 14, 20));
check("music that repeats is not sure", !repeats?.sure, JSON.stringify(repeats));

// Half an hour, and a clock that runs 15 millionths faster: 27 ms at the end.
const long = moment(6, 1800, { every: 0.4 });
const [first, second] = [await heard(long, 0, 1800, { rate: 8000 }), await heard(long, 100.5, 1690, { rate: 8000, drift: 1.5e-5 })];
const clocked = clock();
const far = lineUp(first, second);
const took = clocked();
right("half an hour with clocks that are not alike", far, 100.5 - 1.5e-5 * 845, 1000 / 30);
within("how far they run apart", Math.abs(far.drift) * 1000, 15, 36, " ms");
within("time to compare them", took, 0, 6000, " ms");

const three = placesOf({ one: await heard(talk, 0, 20), other: await heard(talk, 25, 25), whole: await heard(talk, 2, 60), stranger: await heard(moment(77, 40), 0, 40), nothing: quiet });
check("recordings that share nothing with each other, through one that heard both", three.whole.at === 0 && Math.abs(three.one.at + 2) < 0.008 && Math.abs(three.other.at - 23) < 0.008, JSON.stringify(three));
check("and why the others have no place", three.stranger.why === "weak" && three.nothing.why === "no-sound");
finish();
