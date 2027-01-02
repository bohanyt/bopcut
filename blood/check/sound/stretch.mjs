// Pitch, and speed with the pitch kept, on made-up tones:
//   node blood/check/sound/stretch.mjs
// The levels are those of the old editor's test of its pitch.

import { clock } from "../lib/clock.mjs";
import { heard, spans, Stretch } from "../../web/sound/stretch.js";
import { apart, bend, check, db, finish, make, noise, peak, RATE, rms, tone, within } from "./lib.mjs";

/** Four seconds of 200 Hz with an overtone, silent from 1 to 1.5. */
const tones = (i) => (i < 0 || i >= 4 * RATE || (i >= RATE && i < 1.5 * RATE) ? 0 : 0.3 * Math.sin((2 * Math.PI * 200 * i) / RATE) + 0.1 * Math.sin((2 * Math.PI * 600 * i) / RATE));
const from = (sound) => (first, count, left, right) => {
	for (let i = 0; i < count; i++) {
		left[i] = sound(first + i);
		right[i] = 0.5 * left[i];
	}
};

/** `points` as `[second, gain, second of the file]`. */
function play(points, more, { sound = tones, seconds = points.at(-1)[0] - points[0][0], start = points[0][0], window = 12000 } = {}) {
	const held = new Stretch({ points: Float64Array.from(points.flat()), rate: RATE, ...more });
	const frames = Math.round(seconds * RATE);
	const out = new Float32Array(frames);
	out.right = new Float32Array(frames);
	let outside = 0;
	for (let at = 0; at < frames; at += window) {
		const count = Math.min(window, frames - at);
		const [low, high] = held.reach(start + at / RATE, count);
		held.fill(start + at / RATE, count, (first, many, left, right) => {
			if (first < low * RATE - 16 || first + many > high * RATE + 16) outside++;
			from(sound)(first, many, left, right);
		}, out.subarray(at, at + count), out.right.subarray(at, at + count));
	}
	out.outside = outside;
	return out;
}
const at = (data, hz, second) => tone(data, hz, second * RATE, (second + 0.25) * RATE);

for (const pitch of [12, 7, -5, -12]) {
	const out = play([[0, 1, 0], [4, 1, 4]], { pitch });
	const ratio = 2 ** (pitch / 12);
	for (const second of [0.25, 2, 3.5]) {
		within(`${pitch} semitones, ${second} s: the tone is there`, at(out, 200 * ratio, second), 0.26, 0.33);
		within(`${pitch} semitones, ${second} s: its overtone`, at(out, 600 * ratio, second), 0.07, 0.12);
		within(`${pitch} semitones, ${second} s: the old tone is not`, at(out, 200, second), 0, 0.03);
	}
	within(`${pitch} semitones: the silence stays where it was`, peak(out, 1.03 * RATE, 1.47 * RATE), 0, 0.01);
	check(`${pitch} semitones: and the sound around it`, peak(out, 0.9 * RATE, 0.97 * RATE) > 0.25 && peak(out, 1.53 * RATE, 1.6 * RATE) > 0.25);
	check(`${pitch} semitones: it reads what it said`, out.outside === 0 && apart(out, out.right.map((x) => 2 * x)) < 1e-6);
}

const ramp = [[0, 1, 0]];
for (let i = 1; i <= 20; i++) ramp.push([i / 10, 1, i / 10 + (i / 10) ** 2 / 4]);
for (const [name, points, second] of [["twice as fast", [[0, 1, 0], [2, 1, 4]], 1], ["half as fast", [[0, 1, 1.5], [4, 1, 3.5]], 1], ["faster and faster", ramp, 1.5], ["backwards at half speed", [[0, 1, 3.9], [4, 1, 1.9]], 1]])
	for (const pitch of [0, 12, -12])
		within(`${name}, the pitch kept and ${pitch} semitones on top`, at(play(points, { pitch, keepsPitch: true }), 200 * 2 ** (pitch / 12), second), 0.26, 0.33);
within("twice as fast as a tape, an octave up", at(play([[0, 1, 0], [2, 1, 4]], { pitch: 12 }), 800, 1), 0.26, 0.33);
within("twice as fast as a tape, an octave down", at(play([[0, 1, 0], [2, 1, 4]], { pitch: -12 }), 200, 1), 0.26, 0.33);

const long = (i) => (i < 0 ? 0 : (0.6 + 0.4 * Math.sin(i / 9000)) * (0.2 * Math.sin(i / 38) + 0.1 * Math.sin(i / 11)));
const points = [[0, 1, 2], [23, 0.5, 2 + 23 * 1.3]];
const whole = play(points, { pitch: 3, keepsPitch: true }, { sound: long, window: 23 * RATE });
check("windows of any size are the same sound", apart(whole, play(points, { pitch: 3, keepsPitch: true }, { sound: long, window: 12000 })) < 1e-6 && apart(whole, play(points, { pitch: 3, keepsPitch: true }, { sound: long, window: 30011 })) < 1e-6);
const middle = play(points, { pitch: 3, keepsPitch: true }, { sound: long, start: 13.25, seconds: 2 });
check("begun in the middle too", apart(middle, whole.subarray(13.25 * RATE, 15.25 * RATE)) < 1e-6);
within("the gain of the points is in it", rms(play([[0, 0, 0], [4, 1, 4]], { pitch: 3 }, { sound: (i) => long(i) }), 0, 4800) / rms(long.length ? make(1, long) : [], 0, 4800), 0, 0.05);
check("outside its points it is silent", peak(play([[0, 1, 0], [1, 1, 1]], { pitch: 3 }, { start: 1, seconds: 1 })) === 0);

for (const [name, speed, more] of [["1.5 times as fast", 1.5, { keepsPitch: true }], ["0.8 times as fast", 0.8, { keepsPitch: true }], ["5 semitones down", 1, { pitch: -5 }], ["3 up", 1, { pitch: 3 }]])
	for (const cut of [0.2, 0.313, 0.401]) {
		const before = play([[0, 1, 1.6], [cut, 1, 1.6 + cut * speed]], more);
		const after = play([[cut, 1, 1.6 + cut * speed], [cut + 0.2, 1, 1.6 + (cut + 0.2) * speed]], more);
		let step = 0;
		for (let i = 2000; i < before.length - 2000; i++) step = Math.max(step, Math.abs(before[i] - before[i - 1]));
		within(`${name}, cut at ${cut} s: no step`, Math.abs(after[0] - before.at(-1)) / step, 0, 2);
	}
const steady = play([[0, 1, 1.6], [2, 1, 3.6]], { pitch: 4 });
within("no click where two rows of grains meet", bend(steady) / (0.3 * (0.0333 ** 2) + 0.1 * (0.0989 ** 2)), 0, 3);

// A tone of the file that would come out higher than the mix can hold must not come back as another one.
const high = (hz) => (i) => 0.3 * Math.sin((2 * Math.PI * hz * i) / RATE);
for (const [name, points, more, hz, comes] of [["twice as fast as a tape", [[0, 1, 0], [2, 1, 4]], {}, 16000, 9000], ["an octave up", [[0, 1, 0], [2, 1, 2]], { pitch: 12 }, 16000, 9000], ["four times as fast as a tape", [[0, 1, 0], [1, 1, 4]], {}, 9000, 4500], ["backwards, twice as fast", [[0, 1, 4], [2, 1, 0]], {}, 16000, 9000]]) {
	const gone = play(points, more, { sound: high(hz) });
	within(`${name}: ${hz} Hz is silent`, db(rms(gone, 9600, gone.length - 9600) / rms(make(1, high(hz)))), -200, -50, " dB");
	const there = play(points, more, { sound: high(comes) });
	within(`${name}: ${comes} Hz is as loud as it was`, db(rms(there, 9600, there.length - 9600) / rms(make(1, high(comes)))), -1, 0.5, " dB");
}
const tape = play([[0, 1, 0], [2, 1, 4]], {}, { sound: long });
within("a tape stays a tape", apart(tape, make(2, (i) => long(2 * i)), 100, 95000), 0, 0.001);

const flat = (list) => Float64Array.from(list.flat());
check("who needs it", !Stretch.needed(flat([[0, 1, 0], [1, 1, 1]]), { keepsPitch: true }) && !Stretch.needed(flat([[0, 1, 0], [1, 1, 1.1]]), {}) && Stretch.needed(flat([[0, 1, 0], [1, 1, 2]]), {}) && Stretch.needed(flat([[0, 1, 2], [1, 1, 0]]), {}) && !Stretch.needed(flat([[0, 1, 0], [1, 1, 1]]), { pitch: "up" }) && Stretch.needed(flat([[0, 1, 0], [1, 1, 2]]), { keepsPitch: true }) && Stretch.needed(flat([[0, 1, 0], [1, 1, 1]]), { pitch: 0.1 }));

// A clip that is 50 times as fast from second 1 to 2, silent there: what the file has in between is not read.
const steep = [[0, 1, 0], [1, 1, 1], [1.01, 0, 1.5], [1.99, 0, 50.5], [2, 1, 51], [3, 1, 52]];
const hum = (i) => (i < 0 ? 0 : 0.3 * Math.sin((2 * Math.PI * 200 * i) / RATE));
check("the stretches that are heard", JSON.stringify(heard(flat(steep))) === JSON.stringify([{ from: 0, to: 1.01, low: 0, high: 1.5 }, { from: 1.99, to: 3, low: 50.5, high: 52 }]) && JSON.stringify(heard(flat([[0, 0, 0], [1, 0, 20]]))) === "[]");
check("a window has a span for each, and one that is silent has none", JSON.stringify(spans(flat(steep), 0.5, 2 * RATE, RATE).map(({ first, count, low }) => [first, count, low])) === JSON.stringify([[0, 0.51 * RATE, 0.5], [1.49 * RATE, 0.51 * RATE, 50.5]]) && spans(flat(steep), 1.25, 0.5 * RATE, RATE).length === 0);
// A whole file that is heard from its start has two points, hours apart. Reading all of it for each second took the memory of the page.
for (const [name, points] of [["a file of two hours", [0, 1, 0, 7200, 1, 7200]], ["one with a silence in it", [0, 1, 0, 10, 1, 10, 10, 0, 10, 20, 0, 20, 20, 1, 20, 7200, 1, 7200]]]) {
	const [{ low, high, first, count }] = spans(Float64Array.from(points), 100, RATE, RATE);
	check(`of ${name} a second is read for a second`, Math.abs(low - 100) < 1e-6 && Math.abs(high - 101) < 1e-6 && first === 0 && count === RATE, `${low} to ${high} s`);
}
check("a window beside all that is heard has none", spans(Float64Array.from([0, 0, 0, 10, 0, 10, 10, 1, 10, 20, 1, 20]), 0, RATE, RATE).length === 0);
check("a silence as short as a joint parts nothing", heard(flat([[0, 1, 0], [1, 0, 1], [1.02, 0, 1.02], [2, 1, 2]])).length === 1);
for (const keepsPitch of [true, false]) {
	let between = 0;
	const parted = (window) => play(steep, { keepsPitch }, { window, sound: (i) => ((i > 4 * RATE && i < 47 * RATE && between++), hum(i)) });
	const out = parted(12000);
	const what = keepsPitch ? "with its pitch kept" : "as a tape";
	check(`very fast in its middle, ${what}: nothing of the file is read there`, between === 0);
	check(`very fast in its middle, ${what}: silent there`, peak(out, Math.ceil(1.011 * RATE), Math.floor(1.989 * RATE)) === 0);
	within(`very fast in its middle, ${what}: before it`, at(out, 200, 0.5), 0.28, 0.32);
	within(`very fast in its middle, ${what}: and after it`, at(out, 200, 2.5), 0.28, 0.32);
	check(`very fast in its middle, ${what}: windows of any size`, apart(out, parted(3 * RATE)) < 1e-6 && apart(out, parted(7001)) < 1e-6);
}

// A ramp to a hundred times and back, straight, as `reel` writes it: a curve in pieces of a few milliseconds, silent from
// 6 times on. Each piece is shorter than a silence that counts.
const climb = (u) => u + (99 * u * u) / 4;
const placeAt = (t) => (t < 1 ? t : t < 3 ? 1 + climb(t - 1) : t < 5 ? 1 + 2 * climb(2) - climb(5 - t) : 1 + 2 * climb(2) + t - 5);
const [quiets, sounds] = [1 + 10 / 99, 5 - 10 / 99];
const gainAt = (t) => (t <= quiets || t >= sounds ? 1 : Math.max(0, 1 - Math.min(t - quiets, sounds - t) / 0.01));
const curve = (from, to) => {
	const turns = [1, quiets, quiets + 0.01, 3, sounds - 0.01, sounds, 5];
	const times = [...new Set([from, to, ...turns, ...Array.from({ length: 1500 }, (_, i) => i / 250)])].filter((t) => t >= from && t <= to).sort((a, b) => a - b);
	return times.map((t) => [t, t >= quiets + 0.01 && t <= sounds - 0.01 ? 0 : gainAt(t), placeAt(t)]);
};
const end = placeAt(6);
const ends = heard(flat(curve(0, 6)));
check("the silence of a curved ramp is one", ends.length === 2 && ends[0].high < 2 && ends[1].low > end - 2 && Math.abs(ends[0].to - quiets - 0.01) < 1e-9 && Math.abs(ends[1].from - sounds + 0.01) < 1e-9, JSON.stringify(ends));
// The preview takes the points of a quarter of a second at a time, an export those of a second.
for (const long of [0.25, 1]) {
	let read = 0;
	for (let at = 0; at < 6; at += long) for (const { low, high } of spans(flat(curve(at, at + long)), at, long * RATE, RATE)) read += high - low;
	within(`a curved ramp, ${long} s at a time: seconds that are read of a file of ${end}`, read, 2, 7);
}
for (const keepsPitch of [true, false]) {
	let between = 0;
	const parted = (window) => play(curve(0, 6), { keepsPitch }, { window, sound: (i) => ((i > 8 * RATE && i < (end - 8) * RATE && between++), hum(i)) });
	const [out, whole] = [parted(12000), parted(RATE)];
	const what = keepsPitch ? "with its pitch kept" : "as a tape";
	check(`a curved ramp, ${what}: nothing of its middle is read`, between === 0);
	check(`a curved ramp, ${what}: silent there`, peak(out, Math.ceil(1.12 * RATE), Math.floor(4.88 * RATE)) === 0);
	within(`a curved ramp, ${what}: before it`, at(out, 200, 0.5), 0.28, 0.32);
	within(`a curved ramp, ${what}: and after it`, at(out, 200, 5.5), 0.28, 0.32);
	check(`a curved ramp, ${what}: the same in the preview and an export`, apart(out, whole) < 1e-6);
}

const hiss = make(30, noise(0.2));
const read = (i) => hiss[i] ?? 0;
play([[0, 1, 0], [1, 1, 1.5]], { keepsPitch: true }, { sound: read });
const took = clock();
play([[0, 1, 0], [10, 1, 15]], { keepsPitch: true }, { sound: read });
within("time for a second of sound", took() / 10, 0, 40, " ms");
finish();
