// The loudness meter against the test tones of ITU-R BS.1770 and EBU Tech 3341:
//   node blood/check/sound/loudness.mjs

import { clock } from "../lib/clock.mjs";
import { loudness, Loudness } from "../../web/sound/measure.js";
import { weighting } from "../../web/sound/loudness.js";
import { MeterView } from "../../web/sound/meter.js";
import { check, db, finish, make, noise, RATE, sine, within } from "./lib.mjs";

const level = (decibels) => 10 ** (decibels / 20);
const at = (decibels, seconds, hz = 1000, rate = RATE) => make(seconds, sine(hz, level(decibels), rate), rate);
/** Measured in uneven pieces, as a mix comes. */
async function measure(parts, { rate = RATE, sides = 2, size = 4410 } = {}) {
	const pieces = parts.flatMap((part) => Array.from({ length: Math.ceil(part.length / size) }, (_, i) => part.subarray(i * size, (i + 1) * size)));
	return loudness(pieces.map((piece) => (sides === 1 ? [piece] : [piece, sides === "left" ? new Float32Array(piece.length) : piece])), { rate });
}

const [shelf, pass] = weighting(48000);
const table = [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585, 1, -2, 1, -1.99004745483398, 0.99007225036621];
within("the filters are those of the standard at 48,000", Math.max(...[...shelf, ...pass].map((x, i) => Math.abs(x - table[i]))), 0, 1e-8);

const close = (name, result, lufs, by = 0.1) => within(name, result?.lufs ?? NaN, lufs - by, lufs + by, " LUFS");
close("a tone of 1000 Hz at -23 dB on both sides", await measure([at(-23, 20)]), -23);
close("the same at 44,100 samples a second", await measure([at(-23, 20, 1000, 44100)], { rate: 44100 }), -23);
close("the same at 96,000", await measure([at(-23, 20, 1000, 96000)], { rate: 96000 }), -23);
close("at -33 dB", await measure([at(-33, 20)]), -33);
close("997 Hz at full level on one side: -3.01, the tone of the standard", await measure([at(0, 20, 997)], { sides: "left" }), -3.01);
close("a sound of one channel counts for both sides", await measure([at(-23, 20)], { sides: 1 }), -23);
close("the quiet parts of -36, -23, -36 don't count", await measure([at(-36, 10), at(-23, 60), at(-36, 10)]), -23);
close("nor those of -72, -36, -23, -36, -72", await measure([at(-72, 10), at(-36, 10), at(-23, 60), at(-36, 10), at(-72, 10)]), -23);
close("-26 for 20 s, -20 for 20.1 s, -26 for 20 s", await measure([at(-26, 20), at(-20, 20.1), at(-26, 20)]), -23);
const framed = await measure([new Float32Array(5 * RATE), at(-20, 10), new Float32Array(5 * RATE)]);
within("silence around a tone is left out", framed.lufs, -20.2, -20, " LUFS");
check("silence is null", (await measure([new Float32Array(5 * RATE)])) === null && (await loudness([])) === null);
for (const seconds of [0.05, 0.1, 0.25, 0.39]) close(`a sound of ${seconds} s is as loud as it is`, await measure([at(-20, seconds)]), -20, 0.5);
const one = make(7, noise(0.2));
const [small, large] = [await measure([one], { size: 777 }), await measure([one], { size: one.length })];
within("pieces of any size measure the same", Math.abs(small.lufs - large.lufs) + Math.abs(small.peak - large.peak), 0, 1e-6);

// It comes in slowly: a tone that starts at once does go over its top.
const top = async (hz, phase) => (await measure([make(1, (i) => 0.5 * Math.min(1, i / 9600) * Math.sin((2 * Math.PI * hz * i) / RATE + phase))])).peak;
within("a tone between whose samples the top lies", await top(12000, Math.PI / 4), db(0.5) - 0.2, db(0.5) + 0.2, " dB");
within("a tone of a sixth of the rate", await top(8000, Math.PI / 3), db(0.5) - 0.4, db(0.5) + 0.2, " dB");
within("a low tone", await top(997, 0), db(0.5) - 0.01, db(0.5) + 0.01, " dB");

const meter = new Loudness(RATE);
meter.add(at(-20, 1));
within("the meter of the moment", meter.now, -20.1, -19.9, " LUFS");
meter.add(new Float32Array(RATE));
check("falls silent with the sound", meter.now === null);

const three = new Loudness(RATE);
three.add(at(-14, 1));
within("the last three seconds, while there is only one", three.short, -14.1, -13.9, " LUFS");
three.add(at(-14, 3));
within("the last three seconds", three.short, -14.1, -13.9, " LUFS");
three.add(new Float32Array(1.5 * RATE));
within("half of them quiet is 3 LU less", three.short, -17.2, -16.9, " LUFS");
within("the whole doesn't mind the quiet", three.whole, -14.4, -13.9, " LUFS");
three.add(new Float32Array(1.6 * RATE));
check("three quiet seconds are silence", three.short === null && three.whole > -14.5);
const running = new Loudness(RATE);
for (const part of [at(-36, 10), at(-23, 20), at(-30, 5), at(-60, 5)]) running.add(part);
within("what runs along says what is said at the end", Math.abs(running.whole - running.result().lufs), 0, 0.05, " LU");

const view = new MeterView();
const hear = (more) => view.hear({ lufs: -20, short: -18.24, whole: -14.06, peak: -1.04, sides: [0.5, 0.001], ...more });
hear();
check("a meter shows nothing before it plays", JSON.stringify(view.shown) === JSON.stringify({ short: "–", whole: "–", peak: "–", sides: [0, 0], over: false }), JSON.stringify(view.shown));
view.play();
hear();
check("the numbers, and a bar of 48 decibels", view.shown.short === "-18.2" && view.shown.whole === "-14.1" && view.shown.peak === "-1.0" && Math.abs(view.shown.sides[0] - 0.8746) < 0.001 && view.shown.sides[1] === 0, JSON.stringify(view.shown));
hear({ short: -10, sides: [1, 1] });
check("a number stays half a second, a bar doesn't", view.shown.short === "-18.2" && view.shown.sides[0] === 1);
for (let i = 0; i < 4; i++) hear({ short: -10, peak: 0.3 });
check("then it is the next one", view.shown.short === "-10.0" && view.shown.over && view.shown.peak === "+0.3", JSON.stringify(view.shown));
hear();
check("too loud stays until somebody presses it", view.shown.over);
view.press();
hear();
check("and then it is over", !view.shown.over);
view.stop();
check("stopped, the numbers stay to be read and the bars fall", view.shown.short === "–" && view.shown.whole === "-14.1" && view.shown.sides[0] === 0, JSON.stringify(view.shown));
view.play();
check("played again it begins afresh", view.shown.whole === "–");

const long = make(60, noise(0.2));
await measure([long.subarray(0, RATE)]);
const took = clock();
await measure([long]);
within("time for a second of sound", took() / 60, 0, 15, " ms");
finish();
