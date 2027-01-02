// The noise reduction on a made-up voice in a made-up room:
//   node blood/check/sound/noise.mjs

import { clock } from "../lib/clock.mjs";
import { Chain } from "../../web/sound/chain.js";
import { LATE, Listener, readNoise } from "../../web/sound/noise.js";
import { atWork, delay } from "../../web/sound/settings.js";
import { apart, check, db, finish, make, noise, RATE, rms, sine, tone, within } from "./lib.mjs";

/** Half a second of a voice, then half a second of nothing, and so on. */
const isSaid = (i) => i % RATE < RATE / 2;
const voice = (i) => {
	if (!isSaid(i)) return 0;
	const at = (i % RATE) / RATE;
	const swell = Math.min(1, at / 0.03, (0.5 - at) / 0.03);
	let sum = 0;
	for (let k = 1; k <= 20; k++) sum += Math.sin((2 * Math.PI * 140 * k * i) / RATE + k * k) / k;
	return 0.12 * swell * sum;
};
const hiss = noise(0.008);
const hum = (i) => sine(50, 0.006)(i) + sine(100, 0.004)(i) + sine(150, 0.003)(i);
const SECONDS = 12;
const said = make(SECONDS, voice);
const room = make(SECONDS, (i) => hiss() + hum(i));
const taken = said.map((x, i) => x + room[i]);

const heard = (left, right = left, rate = RATE) => {
	const ear = new Listener(rate);
	for (let at = 0; at < left.length; at += 5000) ear.add(left.subarray(at, at + 5000), right.subarray(at, at + 5000));
	return ear.result();
};
/** What comes out, `LATE` samples earlier, so that it stands beside what went in. */
const through = (settings, left, right = left, piece = 128) => {
	const chain = new Chain(RATE, settings);
	const [a, b] = [new Float64Array(left.length + LATE), new Float64Array(left.length + LATE)];
	a.set(left);
	b.set(right);
	for (let at = 0; at < a.length; at += piece) chain.run(a.subarray(at, at + piece), b.subarray(at, at + piece));
	return [a.subarray(LATE), b.subarray(LATE)];
};
/** The level in the middle of every pause, or of every word. */
const level = (data, isPause) => {
	let sum = 0;
	for (let s = 2; s < SECONDS - 1; s++) sum += rms(data, Math.round((s + (isPause ? 0.65 : 0.1)) * RATE), Math.round((s + (isPause ? 0.95 : 0.4)) * RATE)) ** 2;
	return Math.sqrt(sum);
};

const found = heard(taken);
const floor = found.noise;
const on = { noiseOn: true, noiseFloor: floor };
check("the noise is that of the pauses", found.paused && readNoise(floor) !== null);
const alone = readNoise(heard(make(SECONDS, (i) => room[i] + (i < 4 * RATE ? voice(i) * 2 : 0))).noise);
within("the noise between the words is that of the room alone, at most apart", Math.max(...readNoise(floor).map((x, i) => Math.abs(x - alone[i])).slice(1)), 0, 5, " dB");

check("without a noise, or switched off, it does nothing", [{ noiseOn: true }, { noiseFloor: floor }, { ...on, noiseFloor: "1 2 3" }, { ...on, noiseAmount: 0 }].every((one) => atWork(one).length === 0) && delay({ noiseOn: true }) === 0);
check("it comes as much later as it says", delay(on) === LATE && delay({ ...on, satOn: true }) === LATE + 37);
const soft = make(1, sine(1000, 0.2));
const [same] = through({ noiseOn: true, noiseFloor: floor.replace(/-?\d+/g, "-180") }, soft);
within("where there is no noise nothing changes", apart(same, soft, 0, RATE - LATE), 0, 1e-6);

for (const by of [6, 12, 20]) {
	const [out] = through({ ...on, noiseAmount: by }, taken);
	within(`${by} dB: the pauses come down`, db(level(out, true) / level(taken, true)), -by - 0.5, -by + 1.5, " dB");
	within(`${by} dB: the words stay as loud`, db(level(out, false) / level(said, false)), -0.5, 0.3, " dB");
	let off = 0;
	let was = 0;
	for (let i = 2 * RATE; i < (SECONDS - 1) * RATE; i++) {
		if (!isSaid(i) || i % RATE < 0.1 * RATE || i % RATE > 0.4 * RATE) continue;
		off += (out[i] - said[i]) ** 2;
		was += (taken[i] - said[i]) ** 2;
	}
	within(`${by} dB: a word is nearer to the voice alone`, 10 * Math.log10(off / was), -30, -1, " dB");
	const hums = (data, hz) => tone(data, hz, Math.round(4.6 * RATE), Math.round(4.9 * RATE));
	within(`${by} dB: the hum goes too`, db(hums(out, 100) / hums(taken, 100)), -by - 2, -by + 3, " dB");
}
const [strong] = through({ ...on, noiseAmount: 20 }, taken);
// A chirp is a short tone that stands out. In what is left, looks of 20 ms are about as even as before.
const unevenness = (data) => {
	const looks = [];
	for (let s = 2; s < SECONDS - 1; s++) for (let at = 0.65; at < 0.93; at += 0.02) looks.push(db(rms(data, Math.round((s + at) * RATE), Math.round((s + at + 0.02) * RATE))));
	const mean = looks.reduce((a, b) => a + b) / looks.length;
	return Math.sqrt(looks.reduce((sum, x) => sum + (x - mean) ** 2, 0) / looks.length);
};
within("what is left of the noise stays even", unevenness(strong) / unevenness(taken), 0, 1.8);

const louder = taken.map((x) => x * 4);
const [up] = through({ ...on, noiseVolume: db(4) }, louder);
const [plain] = through(on, taken);
within("a clip that is made louder loses as much noise", db(level(up, true) / level(louder, true)) - db(level(plain, true) / level(taken, true)), -0.05, 0.05, " dB");

const [left, right] = through(on, taken, room);
within("both sides keep their place: a side", db(level(left, false) / level(said, false)), -0.5, 0.5, " dB");
within("and the other", db(level(right, true) / level(room, true)), -12.5, -10, " dB");
const [pieces] = through(on, taken, taken, 777);
check("the size of the pieces changes nothing", apart(pieces, plain) < 1e-12);

check("silence has no noise", heard(new Float32Array(3 * RATE)) === null);
check("nor has what nobody hears", heard(make(3, noise(0.00003))) === null);
check("half a word is too short", heard(taken.subarray(0, 3000)) === null);
const cut = Float32Array.from(taken, (x, i) => (i % (3 * RATE) < 0.8 * RATE ? 0 : x));
within("a stretch that was muted is no pause", Math.abs(readNoise(heard(cut).noise)[60] - readNoise(floor)[60]), 0, 3, " dB");
// Words of a third of a second without a gap, each at a pitch of its own.
const WORD = RATE / 3;
const talked = make(SECONDS, (i) => {
	const [word, at] = [Math.floor(i / WORD), (i % WORD) / WORD];
	let sum = 0;
	for (let k = 1; k <= 20; k++) sum += Math.sin((2 * Math.PI * (110 + ((word * 37) % 90)) * k * i) / RATE + k * k) / k;
	return 0.12 * (0.3 + 0.7 * Math.sin(Math.PI * at)) * sum + room[i];
});
const without = heard(talked);
check("somebody who never stops", without !== null && readNoise(without.noise)[60] <= readNoise(floor)[60] + 6, `${readNoise(without.noise)[60]} and ${readNoise(floor)[60]} dB`);
check("a tone or a hiss with nothing over it stays", heard(make(4, sine(440, 0.1))) === null && heard(make(4, noise(0.01))) === null);
for (const rate of [44100, 96000]) {
	const over = noise(0.01);
	const { noise: its } = heard(make(6, (i) => over() + (i % rate < rate / 2 ? sine(300, 0.3, rate)(i) : 0), rate), undefined, rate);
	// 0.01 to both sides is -44.8 dB, over as many hertz as there are samples a second.
	within(`the level at ${rate} samples a second`, readNoise(its)[55], -44.8 - 10 * Math.log10(rate) - 3, -44.8 - 10 * Math.log10(rate) + 3, " dB");
}

const took = clock();
through(on, make(20, noise(0.1)));
within("20 seconds take", took(), 0, 3000, " ms");
finish();
