// The effects on made-up sounds, against the level they promise:
//   node blood/check/sound/effects.mjs
// The numbers are those of docs/agent/audio.md, and where that names none, the ones the old editor was tested with.

import { clock } from "../lib/clock.mjs";
import fs from "node:fs";
import { Chain } from "../../web/sound/chain.js";
import { atWork, CHOICES, delay, FLAGS, lead, NUMBERS, tail, works } from "../../web/sound/settings.js";
import { apart, bend, check, db, finish, make, noise, peak, RATE, rms, sharper, sine, tone, within } from "./lib.mjs";

/** A sound through effects. `then` changes the settings at a second. */
function through(settings, sound, { then = [], rate = RATE, piece = 4800, right = null, ends = Infinity } = {}) {
	const chain = new Chain(rate, settings, 0, ends);
	const [left, other] = [Float64Array.from(sound), Float64Array.from(right ?? sound)];
	const turns = then.map(([at, next]) => [Math.round(at * rate), next]);
	for (let at = 0; at < left.length; ) {
		while (turns.length && turns[0][0] <= at) chain.set(turns.shift()[1]);
		const end = Math.min(left.length, at + piece, turns.length ? turns[0][0] : Infinity);
		chain.run(left.subarray(at, end), other.subarray(at, end));
		at = end;
	}
	return Object.assign(left, { right: other, chain });
}
/** The gain of a tone in decibels once everything has settled. */
const gainOf = (settings, hz, level = 0.1, seconds = 1) => {
	const sound = make(seconds, sine(hz, level));
	const half = Math.floor(sound.length / 2);
	return db(rms(through(settings, sound), half) / rms(sound, half));
};

// ── The settings ────────────────────────────────────────────────────────────────────────────────────────────
{
	const table = fs.readFileSync(new URL("../../sound/kinds.blood", import.meta.url), "utf8");
	const ranges = new Map([...table.matchAll(/range\("\w+", "(\w+)", ([-\d.]+), ([-\d.]+), ([-\d.]+)/g)].map(([, key, ...rest]) => [key, rest.map(Number).join()]));
	const choices = new Map([...table.matchAll(/choice\("\w+", "(\w+)", "([^"]+)"/g)].map(([, key, names]) => [key, names.split(" ").join()]));
	const toggles = [...table.matchAll(/toggle\("\w+", "(\w+)"/g)].map(([, key]) => key);
	const mine = Object.values(NUMBERS).flatMap((one) => Object.values(one));
	const wrong = mine.filter(([key, ...rest]) => ranges.get(key) !== rest.join()).map(([key]) => key);
	check("limits and rests are those of the package sound", wrong.length === 0 && mine.length === ranges.size, `${mine.length} of ${ranges.size}, wrong: ${wrong.join(" ") || "none"}`);
	const ways = Object.values(CHOICES).flatMap((one) => Object.values(one));
	const other = ways.filter(([key, ...all]) => choices.get(key) !== all.filter((x) => x !== "").join()).map(([key]) => key);
	check("choices are those of the package sound", other.length === 0 && ways.length === choices.size, other.join(" "));
	check("switches are those of the package sound", Object.values(FLAGS).flatMap((one) => Object.values(one)).sort().join() === toggles.sort().join());

	const order = (settings) => atWork(settings).map(({ name }) => name).join();
	const all = { gateOn: true, eqMid1Db: 3, compOn: true, satOn: true, deessOn: true, audioEffect: "echo", revOn: true, limitOn: true };
	check("the usual order", order(all) === "gate,eq,comp,sat,deess,fx,rev,limit", order(all));
	check("the order of audioChain; what it lacks comes after what it usually follows", order({ ...all, audioChain: "limit, comp,nobody,comp,eq" }) === "gate,limit,comp,eq,sat,deess,fx,rev", order({ ...all, audioChain: "limit, comp,nobody,comp,eq" }));
	const still = [{}, { gateOn: true, gateReduction: 0 }, { deessOn: true, deessAmount: 0 }, { revOn: true, revMix: 0 }, { compOn: true, compRatio: 1 }, { eqMid1Db: 6, eqBypass: true }, { audioEffect: "echo", audioEffectOff: true }, { audioEffect: "alien" }, { compThreshold: -40 }];
	check("what changes nothing is not at work", still.every((settings) => !works(settings)), still.map(works).join(" "));
	const [wild] = atWork({ compOn: true, compThreshold: -900, compRatio: "8", compAttack: "soon", compStyle: "old" });
	check("wrong values are held to their limits or left out", wild.values.threshold === -60 && wild.values.ratio === 8 && wild.values.attack === 10 && wild.values.kind === "clean");
	check("what a mix has to know", Math.abs(tail({ revOn: true, revDecay: 2, revPreDelay: 50 }) - 2.2) < 1e-9 && tail(all) > 1 && tail({ audioEffect: "echo" }) === 0 && delay({ satOn: true }) === 37 && delay({}) === 0 && lead({}) === 0 && Number.isInteger(lead(all)), `lead of all eight: ${lead(all)} s`);
}

// ── Equalizer ───────────────────────────────────────────────────────────────────────────────────────────────
within("a bell of 6 dB at its frequency", gainOf({ eqMid2Db: 6 }, 1000), 5.95, 6.05, " dB");
within("the same bell far away", gainOf({ eqMid2Db: 6 }, 60), -0.2, 0.2, " dB");
within("a low shelf of 8 dB, below it", gainOf({ eqLowHz: 200, eqLowDb: 8 }, 26), 7.8, 8.1, " dB");
within("a low shelf at its frequency: half", gainOf({ eqLowHz: 200, eqLowDb: 8 }, 200), 3.95, 4.05, " dB");
within("a high shelf of -12 dB, above it", gainOf({ eqHighHz: 4000, eqHighDb: -12 }, 18000), -12.1, -10, " dB");
within("a high shelf at its frequency", gainOf({ eqHighHz: 4000, eqHighDb: -12 }, 4000), -6.05, -5.95, " dB");
within("a high shelf, below it", gainOf({ eqHighHz: 4000, eqHighDb: -12 }, 100), -0.1, 0.1, " dB");
for (const slope of [12, 24, 48]) {
	const low = { eqLowCut: true, eqLowCutHz: 200, eqLowCutSlope: slope };
	within(`a low cut of ${slope} dB at its frequency`, gainOf(low, 200), -3.1, -2.9, " dB");
	within(`a low cut of ${slope} dB, two octaves below`, gainOf(low, 50, 0.5, 2), -2 * slope - 1, -2 * slope + 1, " dB");
	const high = { eqHighCut: true, eqHighCutHz: 2000, eqHighCutSlope: String(slope) };
	within(`a high cut of ${slope} dB at its frequency`, gainOf(high, 2000), -3.1, -2.9, " dB");
	within(`a high cut of ${slope} dB, below it`, gainOf(high, 100), -0.05, 0.05, " dB");
}

// ── Compressor ──────────────────────────────────────────────────────────────────────────────────────────────
{
	const steady = (level, seconds) => make(seconds, () => level);
	const plain = { compOn: true, compThreshold: -20, compRatio: 4, compAttack: 5, compRelease: 50, compKnee: 0 };
	const settled = (settings, level, seconds = 1) => db(through(settings, steady(level, seconds)).at(-1));
	within("0 dB, threshold -20, 4:1 comes out at -15", settled(plain, 1), -15.01, -14.99, " dB");
	within("under the threshold it is as it was", settled(plain, 0.05) - db(0.05), -1e-3, 1e-3, " dB");
	within("in the middle of a knee of 10 dB", settled({ ...plain, compKnee: 10 }, 0.1), -20.96, -20.92, " dB");
	within("a ratio of 100 lets nothing over", settled({ ...plain, compRatio: 100 }, 0.9), -20.01, -19.99, " dB");
	within("made up by itself, full level is full level", settled({ ...plain, compAutoMakeup: true, compMakeup: 3 }, 1), -0.01, 0.01, " dB");
	within("made up by hand", settled({ ...plain, compMakeup: 6 }, 0.05) - db(0.05), 5.99, 6.01, " dB");
	const slow = { ...plain, compThreshold: -30, compRatio: 10, compAttack: 10, compRelease: 100 };
	const whole = 0.9 * (db(0.5) + 30);
	const sound = make(0.6, (i) => (i < 0.3 * RATE ? 0.5 : 0.001));
	const out = through(slow, sound);
	const down = (i) => -db(out[i] / sound[i]);
	within("63% of the way after the attack", down(480) / whole, 0.62, 0.645);
	within("37% left after the release", down(0.4 * RATE) / down(0.3 * RATE - 1), 0.355, 0.38);
	const uneven = through(plain, steady(0.9, 0.2), { right: steady(0.01, 0.2) });
	within("both sides get one gain, from the louder", uneven.right.at(-1) / 0.01 / (uneven.at(-1) / 0.9), 0.9999, 1.0001);

	const punchy = { compOn: true, compStyle: "punchy", compThreshold: -20, compRatio: 8, compAttack: 0.1, compRelease: 400 };
	const back = (settings, seconds, level = 1) => {
		const quiet = 0.001;
		const made = through(settings, make(seconds + 12, (i) => (i < seconds * RATE ? level : quiet)));
		let i = Math.round(seconds * RATE);
		while (i < made.length && db(made[i] / quiet) < -1) i++;
		return i / RATE - seconds;
	};
	within("punchy lets go sooner after a peak than after a second", back(punchy, 0.02) / back(punchy, 1), 0.2, 0.6);
	within("punchy takes 6:1 as 8:1", settled({ ...punchy, compRatio: 6 }, 1, 2), -20 + 20 / 8 - 1.5, -20 + 20 / 8 + 0.1, " dB");
	const burst = through({ ...punchy, compAll: true, compAttack: 0.02 }, make(0.101, (i) => (i < 4800 ? 0.001 : 1)));
	within("with every ratio at once a burst of 1 ms is caught", db(burst.at(-1)), -21, -17.5, " dB");
	const grit = through({ ...punchy, compAll: true }, make(1, sine(500, 1)));
	const clean = through({ ...punchy, compStyle: "clean", compAttack: 0.8 }, make(1, sine(500, 0.05)));
	check("grit only while it turns down", tone(grit, 1500, 24000) > 1e-4 && tone(clean, 1500, 24000) < 1e-6, `${db(tone(grit, 1500, 24000)).toFixed(1)} dB of a third tone at work, ${db(tone(clean, 1500, 24000)).toFixed(0)} at rest`);

	const smooth = { compOn: true, compStyle: "smooth", compThreshold: -20 };
	const level = 10 ** (-5 / 20);
	within("smooth: 10 dB down for 15 over", settled(smooth, level, 2) + 5, -10.2, -9.8, " dB");
	const [brief, long] = [back(smooth, 1, level), back(smooth, 5, level)];
	within("smooth lets go over more than a second", brief, 1, 6, " s");
	within("and slower after 5 seconds than after 1", long / brief, 1.5, 5);
	const half = through(smooth, make(1.2, (i) => (i < RATE ? level : 0.001)));
	within("half of it is back within a tenth of a second", db(half[RATE + 4800] / 0.001), -5.2, 0, " dB");

	const jump = through({ ...plain, compThreshold: -40, compRatio: 8, compAttack: 0, compRelease: 5 }, steady(0.5, 1), { then: [[0.5, { ...plain, compThreshold: 0, compRatio: 8, compMakeup: 12 }]] });
	let most = 0;
	for (let i = 24000; i < jump.length; i++) most = Math.max(most, Math.abs(db(jump[i] / jump[i - 1])));
	within("a change of 47 dB glides", most, 0, 0.15, " dB a sample");
	within("and gets there", db(jump.at(-1)), 5.97, 5.99, " dB");
}

// ── Gate, de-esser, limiter ─────────────────────────────────────────────────────────────────────────────────
{
	const gate = { gateOn: true, gateThreshold: -45, gateReduction: -24 };
	const room = make(0.1, sine(200, 0.002));
	const quiet = through(gate, room);
	within("a closed gate is closed from the start", db(rms(quiet) / rms(room)), -24.01, -23.99, " dB");
	const word = make(0.4, (i) => (i < 4800 ? 0.002 : 0.25) * Math.sin((2 * Math.PI * 200 * i) / RATE));
	const opened = through(gate, word);
	check("a word is untouched 20 ms after it begins", apart(opened, word, 4800 + 960) === 0);
	const closing = through({ gateOn: true, gateThreshold: -40, gateReduction: -30, gateAttack: 0, gateHold: 100, gateRelease: 50 }, make(1.5, (i) => (i < 9600 ? 0.3 : 0.001) * Math.sin((2 * Math.PI * 300 * i) / RATE)));
	const shut = (ms) => db(rms(closing, 9600 + ms * 48 - 240, 9600 + ms * 48 + 240) / (0.001 * Math.SQRT1_2));
	within("it holds after the word", shut(90), -0.3, 0.3, " dB");
	within("closes over its release", shut(185), -30, -6, " dB");
	within("and is closed", shut(1200), -30.2, -29.8, " dB");

	const ess = { deessOn: true, deessThreshold: -20, deessAmount: 12 };
	const soft = make(0.2, (i) => sine(220, 0.4)(i) + sine(7000, 0.02)(i));
	check("a soft s is untouched", apart(through(ess, soft), soft) === 0);
	within("a sharp s comes down by the amount", gainOf({ deessOn: true, deessThreshold: -30 }, 9000, 0.3), -6.2, -5, " dB");
	within("a low tone doesn't", gainOf({ deessOn: true, deessThreshold: -30 }, 500, 0.3), -1e-9, 1e-9, " dB");
	const loudest = [];
	for (let hz = 500; hz < 20000; hz *= 1.12) loudest.push(gainOf({ deessOn: true, deessFrequency: 5000, deessThreshold: -60, deessAmount: 24 }, hz, 0.3, 0.3));
	within("at no frequency it gets louder", Math.max(...loudest), -30, 1e-6, " dB");

	const top = 10 ** (-6 / 20);
	const wave = make(0.5, (i) => sine(110, 0.9)(i) + sine(3100, 0.1)(i));
	const held = through({ limitOn: true, limitCeiling: -6 }, wave);
	check("nothing over the ceiling", peak(held) <= top + 1e-12 && peak(held) > top - 1e-6, `${db(peak(held)).toFixed(4)} dB`);
	const under = make(0.2, sine(440, 0.5));
	check("under the ceiling it is untouched", apart(through({ limitOn: true }, under), under) === 0);
	const pop = through({ limitOn: true, limitRelease: 100 }, make(0.2, (i) => (i === 0 ? 1.78 : 0.01)));
	const first = 10 ** (-1 / 20) / 1.78;
	within("it lets go over its release", (1 - pop[4800] / 0.01) / (1 - first), 0.36, 0.375);
	const absurd = through({ limitOn: true }, Float64Array.of(2e6, -1e7, NaN, Infinity, 0.1));
	check("absurd samples are held, broken ones are silent", peak(absurd) <= 10 ** (-1 / 20) + 1e-9 && absurd[2] === 0 && absurd[3] === 0);
}

// ── Saturation ──────────────────────────────────────────────────────────────────────────────────────────────
{
	const sat = (more = {}) => ({ satOn: true, satDrive: 0, ...more });
	within("tape without drive leaves -20 dB as it is", gainOf(sat(), 1000, 0.1), -0.1, 0.1, " dB");
	for (const satStyle of ["tape", "tube", "hard"]) {
		const base = satStyle === "tube" ? gainOf(sat({ satStyle }), 1000, 0.01) : 0;
		within(`${satStyle}: 20,000 Hz stay`, gainOf(sat({ satStyle }), 20000, 0.01) - base, -0.25, 0.25, " dB");
		let worst = -200;
		for (const satDrive of [0, 12, 24]) {
			const out = through(sat({ satStyle, satDrive }), make(0.3, sine(10000, 0.5)));
			const main = tone(out, 10000, 4800);
			for (let hz = 2000; hz < 24000; hz += 2000) if (hz !== 10000 && hz !== 20000) worst = Math.max(worst, db(tone(out, hz, 4800) / main));
		}
		within(`${satStyle}: what folds back from a tone of 10,000 Hz`, worst, -200, -60, " dB");
	}
	within("tube is about 3 dB softer", gainOf(sat({ satStyle: "tube" }), 1000, 0.01), -3.3, -2.9, " dB");
	const click = through(sat({ satStyle: "hard" }), make(0.01, (i) => (i === 0 ? 0.01 : 0)));
	check("the sound comes 37 samples later", click.indexOf(peak(click)) === 37, String(click.indexOf(peak(click))));
	for (const hz of [1000, 5000, 15000]) within(`half and half at ${hz} Hz keeps the level`, gainOf(sat({ satStyle: "hard", satMix: 50 }), hz, 0.01), -0.05, 0.05, " dB");
	const [tube, tape] = ["tube", "tape"].map((satStyle) => through(sat({ satStyle, satDrive: 12 }), make(1, sine(500, 0.5))));
	const over = (out, hz) => db(tone(out, hz, 24000) / tone(out, 500, 24000));
	within("tube makes even overtones", over(tube, 1000), -30, 0, " dB");
	within("tape makes none", over(tape, 1000), -400, -80, " dB");
	within("but odd ones", over(tape, 1500), -30, 0, " dB");
	within("no offset stays", Math.abs(tube.slice(-9600).reduce((a, b) => a + b, 0) / 9600), 0, 0.002);
	for (const satTone of [-100, 100]) within(`tone ${satTone} leaves a quiet sound`, gainOf(sat({ satTone }), 5000, 0.01), -0.05, 0.05, " dB");
	const highs = (satTone) => {
		const out = through(sat({ satStyle: "hard", satDrive: 12, satTone }), make(0.5, sine(200, 0.3)));
		let sum = 0;
		for (let h = 21; h * 200 < 12000; h += 2) sum += tone(out, h * 200, 12000) ** 2;
		return { high: Math.sqrt(sum), note: tone(out, 200, 12000) };
	};
	const [dark, even, bright] = [-100, 0, 100].map(highs);
	within("tone 100 lifts what the curve added", db(bright.high / even.high), 6, 9.5, " dB");
	within("tone -100 lowers it", db(dark.high / even.high), -9.5, -6, " dB");
	within("the note itself stays", db(bright.note / dark.note), -0.5, 0.5, " dB");
	within("drive is gain for a quiet sound", gainOf(sat({ satDrive: 12 }), 1000, 0.01) - gainOf(sat(), 1000, 0.01), 11.8, 12.1, " dB");
	within("mix 0 is the sound without it", gainOf(sat({ satDrive: 12, satMix: 0 }), 1000), -1e-6, 1e-6, " dB");
	within("output sets the level", gainOf(sat({ satOutput: -6 }), 1000, 0.01) - gainOf(sat(), 1000, 0.01), -6.01, -5.99, " dB");
}

// ── Voices ──────────────────────────────────────────────────────────────────────────────────────────────────
{
	const voice = (audioEffect, audioEffectAmount = 50) => ({ audioEffect, audioEffectAmount });
	within("muffled keeps the lows", gainOf(voice("muffled"), 100), -0.4, 0.1, " dB");
	within("muffled takes the highs", gainOf(voice("muffled"), 4000), -200, -40, " dB");
	check("more muffles more", gainOf(voice("muffled", 100), 1000) < gainOf(voice("muffled", 0), 1000) - 10);
	within("a radio keeps the middle", gainOf(voice("radio"), 1500, 0.25), -2.2, 0, " dB");
	for (const hz of [700, 2280]) within(`a radio of 80% has an edge at ${hz} Hz`, gainOf(voice("radio", 80), hz, 0.01), -6.4, -5.9, " dB");
	within("not the lows", gainOf(voice("radio"), 60, 0.25), -200, -26, " dB");
	within("nor the highs", gainOf(voice("radio"), 12000, 0.25), -200, -26, " dB");
	const [a, b, c] = [0, 50, 100].map((amount) => gainOf(voice("radio", amount), 1500, 0.9));
	check("a louder voice is rounded off more with more", c < b && b < a && a < 0, [a, b, c].map((x) => x.toFixed(2)).join(" "));
	check("a quiet one gets no louder", [0, 50, 100].every((amount) => gainOf(voice("radio", amount), 1500, 0.02) <= 1e-6));
	const echo = through(voice("echo"), make(0.7, (i) => (i === 0 ? 1 : 0)));
	const at = Math.round(0.22 * RATE);
	check("an echo repeats every 0.22 s, quieter each time", echo[0] === 1 && Math.abs(echo[at] - 0.5) < 1e-6 && Math.abs(echo[2 * at] / echo[at] - 0.45) < 1e-6 && Math.abs(echo[2 * at] / echo[at] - echo[3 * at] / echo[2 * at]) < 1e-6 && echo[2 * at] < echo[at] && echo.filter((x) => x !== 0).length === 4, [0, 1, 2, 3].map((n) => echo[n * at].toFixed(3)).join(" "));
	const left = (amount, hz) => tone(through(voice("robot", amount), make(2, sine(440, 1))), hz, RATE);
	check("a robot loses the pitch of the voice, more with more", left(0, 440) > left(50, 440) && left(50, 440) > left(100, 440) && left(100, 440) < 1e-4, [0, 50, 100].map((n) => left(n, 440).toFixed(4)).join(" "));
	check("and has it beside it", left(100, 395) > 0.2 && left(100, 485) > 0.2, `${left(100, 395).toFixed(2)} ${left(100, 485).toFixed(2)}`);
	const hiss = make(2, noise(0.3));
	for (const amount of [0, 25, 50, 75, 100]) within(`a robot of ${amount}% is as loud`, db(rms(through(voice("robot", amount), hiss)) / rms(hiss)), -0.5, 0.5, " dB");
	const later = new Chain(RATE, voice("robot"), 3 * RATE);
	const begun = Float64Array.from(hiss);
	later.run(begun, Float64Array.from(hiss));
	check("its wave is in step from any whole second", apart(begun, through(voice("robot"), hiss)) === 0);
}

// ── Reverb ──────────────────────────────────────────────────────────────────────────────────────────────────
{
	const room = (more = {}) => ({ revOn: true, revMix: 100, ...more });
	/** The time a sound takes to fall by 60 dB, from its fall between -5 and -35 (Schroeder's sum from the end). */
	const falls = (data) => {
		const rest = new Float64Array(data.length + 1);
		for (let i = data.length - 1; i >= 0; i--) rest[i] = rest[i + 1] + data[i] ** 2;
		const when = (level) => rest.findIndex((x) => x <= rest[0] * 10 ** (level / 10)) / RATE;
		return 2 * (when(-35) - when(-5));
	};
	const around = (data, hz) => through({ eqLowCut: true, eqLowCutHz: hz / 1.3, eqLowCutSlope: 24, eqHighCut: true, eqHighCutHz: hz * 1.3, eqHighCutSlope: 24 }, data);
	const click = (settings, seconds) => through(settings, make(seconds, (i) => (i === 0 ? 1 : 0)));
	const hiss = make(3, noise(0.2));
	for (const settings of [{ revDecay: 1.5 }, { revType: "hall", revDecay: 3, revSize: 80 }, { revType: "plate", revDecay: 2, revSize: 0 }]) {
		const out = click(room(settings), settings.revDecay * 1.6);
		const name = settings.revType ?? "room";
		within(`${name}: the lows fall in the decay`, falls(around(out, 250)) / settings.revDecay, 0.85, 1.12);
		within(`${name}: the highs sooner`, falls(around(out, 8000)) / settings.revDecay, 0.1, 0.85);
	}
	const highs = (revTone) => falls(around(click(room({ revDecay: 1.5, revTone }), 2.4), 6000));
	const usual = highs(0);
	within("tone -60 shortens the highs", highs(-60) / usual, 0.1, 0.7);
	within("tone 80 draws them out", highs(80) / usual, 1.3, 3);
	for (const revType of ["room", "hall", "plate"])
		for (const [revDecay, revSize] of [[0.6, 20], [3, 80]]) {
			const settings = room({ revType, revDecay, revSize });
			const out = through(settings, hiss);
			const name = `${revType}, ${revDecay} s, size ${revSize}`;
			// The levels are set for a voice. A short hall takes more of the highs, so bright noise comes out softer there.
			const least = revType === "hall" && revDecay < 1 ? -7 : -4;
			within(`${name}: about as loud as the sound`, db(rms(out, RATE) / rms(hiss)), least, 4, " dB");
			let alike = 0;
			for (let i = RATE; i < out.length; i++) alike += out[i] * out.right[i];
			within(`${name}: wide`, Math.abs(alike / (rms(out, RATE) * rms(out.right, RATE) * (out.length - RATE))), 0, 0.35);
			const stops = RATE / 2;
			const end = stops + Math.round(tail(settings) * RATE);
			const fading = through(settings, make(0.5 + tail(settings) + 0.05, (i) => (i < stops ? hiss[i] : 0)));
			within(`${name}: gone by its tail`, db(rms(fading, end) / rms(fading, stops / 2, stops)), -300, -50, " dB");
		}
	// Measured with the editor before this one: what rings in the pause after a dark noise, as a voice is, against that noise.
	let held = 0;
	const voice = make(1.6, (i) => (i < RATE ? (held += 0.05 * (hiss[i] - held)) : 0));
	for (const [revType, was] of [["room", -9.1], ["hall", -8.8], ["plate", -9.8]]) {
		const out = through(room({ revType, revDecay: 1 }), voice);
		within(`${revType}: as loud in a pause as it was`, db(rms(out, 52800, 62400) / rms(voice, 0, RATE)), was - 1.5, was + 1.5, " dB");
	}
	const hum = (hz) => rms(through(room({ revDecay: 1 }), make(1.3, (i) => (i < RATE ? sine(hz, 0.3)(i) : 0))), 50400);
	within("a deep hum does not go on ringing", db(hum(50) / hum(250)), -40, -8, " dB");
	const waits = click(room({ revPreDelay: 100 }), 0.5);
	check("nothing before the wait, something after it", rms(waits, 1, 4800) < 1e-9 && rms(waits, 4800, 7200) > 1e-4);
	const dry = [40, 75, 100].map((revMix) => click(room({ revMix, revPreDelay: 100 }), 0.01)[0]);
	check("the sound stays whole up to half of mix", Math.abs(dry[0] - 1) + Math.abs(dry[1] - 0.5) + Math.abs(dry[2]) < 1e-9, dry.join(" "));
	const first = { revOn: true, revMix: 60, revDecay: 1.2 };
	// It comes in softly: the corner of a tone that starts at once would still ring in the room.
	const low = make(1, (i) => Math.min(1, i / 9600) ** 2 * sine(220, 0.4)(i));
	for (const more of [{ revType: "hall" }, { revType: "plate", revSize: 0 }, { revSize: 100 }, { revPreDelay: 150 }, { revDecay: 10 }, { revDecay: 0.2 }, { revMix: 10 }, { revTone: 100 }, { revOn: false }])
		// A tone may get louder for a moment in a new place, as some lengths go together with it; it stays a tone.
		within(`no click with ${JSON.stringify(more)}`, sharper(through(first, low, { then: [[0.5, { ...first, ...more }]] }), 220, RATE / 2), 0, 1.5);
	const long = make(2, noise(0.2));
	const drags = Array.from({ length: 60 }, (_, i) => [1 + i / 60, room({ revSize: 50 + (i % 40) })]);
	const dragged = through(room(), long, { then: drags });
	// A clip of a second, and how much quieter it gets from 0.1 to 0.5 seconds after its end.
	const clip = make(2, (i) => (i < RATE ? long[i] : 0));
	const fades = (settings, ends) => {
		const out = through(settings, clip, { ends });
		const tenth = RATE / 10;
		return db(rms(out, 15 * tenth, 16 * tenth) / rms(out, 11 * tenth, 12 * tenth));
	};
	const small = { revOn: true, revMix: 60, revDecay: 0.6 };
	const echo = { ...small, audioEffect: "echo", audioEffectAmount: 100 };
	const alone = fades(small, RATE);
	check("an echo before a reverb goes on until the clip ends", fades(echo, Infinity) > alone + 15, `${fades(echo, Infinity).toFixed(1)} dB, the reverb alone ${alone.toFixed(1)}`);
	within("and then only the reverb rings", fades(echo, RATE) - alone, -4, 4, " dB");
	within("a size dragged for a second is still heard", rms(dragged, 1.2 * RATE) / rms(dragged, 0.5 * RATE, RATE), 0.5, 2);
}

// ── All of it ───────────────────────────────────────────────────────────────────────────────────────────────
{
	const all = { gateOn: true, eqLowCut: true, eqMid1Db: -3, eqHighDb: 2, compOn: true, compMakeup: 4, satOn: true, deessOn: true, audioEffect: "radio", audioEffectAmount: 30, revOn: true, limitOn: true };
	const speech = make(3, (i) => (i % 24000 < 15000 ? 1 : 0.01) * (sine(180, 0.3)(i) + sine(1900, 0.1)(i) + sine(7000, 0.05)(i)));
	const whole = through(all, speech, { piece: speech.length });
	check("pieces of any size are the same sound", apart(whole, through(all, speech, { piece: 128 })) === 0 && apart(whole, through(all, speech, { piece: 997 })) === 0 || apart(whole, through(all, speech, { piece: 997 })) < 1e-12);
	const makeup = { compOn: true, compThreshold: -40, compRatio: 1, compMakeup: 12, limitOn: true, limitCeiling: -6 };
	const loud = make(0.2, sine(440, 0.4));
	within("a limiter last holds the makeup", db(peak(through({ ...makeup, audioChain: "comp,limit" }, loud))), -6.01, -5.99, " dB");
	within("first, it doesn't", db(peak(through({ ...makeup, audioChain: "limit,comp" }, loud))), db(0.4) + 11.9, db(0.4) + 12.1, " dB");
	const low = make(1, sine(110, 0.4));
	const bends = (from, to) => bend(through(from, low, { then: [[0.5, to]] }), RATE / 2, RATE);
	const steady = bend(low);
	for (const [name, from, to] of [
		["an equalizer comes in", {}, { eqMid1Hz: 110, eqMid1Db: 12 }],
		["a band moves", { eqMid1Hz: 110, eqMid1Db: 12 }, { eqMid1Hz: 400, eqMid1Db: -12 }],
		["a low cut comes in", { eqMid1Db: 3 }, { eqMid1Db: 3, eqLowCut: true, eqLowCutHz: 300, eqLowCutSlope: 48 }],
		["a compressor goes", { compOn: true, compThreshold: -30 }, {}],
		["a curve becomes another", { satOn: true, satDrive: 6 }, { satOn: true, satDrive: 24, satStyle: "hard", satOutput: -6 }],
		["a voice becomes another", { audioEffect: "muffled" }, { audioEffect: "echo" }],
		["the order changes", { audioEffect: "echo", limitOn: true, limitCeiling: -12 }, { audioEffect: "echo", limitOn: true, limitCeiling: -12, audioChain: "limit,fx" }],
	])
		// A hard curve and a limiter bend the tone themselves: a change adds no more than half of that.
		within(`no click when ${name}`, bends(from, to), 0, 1.5 * Math.max(0.0015, 5 * steady, bend(through(from, low), RATE / 2), bend(through(to, low), RATE / 2)));
	const swapped = through({ satOn: true, satDrive: 18, satStyle: "tube" }, make(1, sine(100, 0.4)), { then: [[0.25, { satOn: true, satDrive: 18, satStyle: "hard" }], [0.255, { satOn: true, satDrive: 18, satStyle: "tape" }]] });
	within("a curve asked for during a turn comes after it", db(tone(swapped, 200, 24000) / tone(swapped, 100, 24000)), -300, -60, " dB");
	const same = make(0.1, noise(0.9));
	check("without effects not one bit changes", apart(through({}, same), same) === 0);
	const broken = through(all, make(1, (i) => (i === 100 ? NaN : i === 101 ? Infinity : sine(440, 0.3)(i))));
	check("a broken sample leaves nothing stuck", broken.every(Number.isFinite) && peak(broken, 24000) > 0.01);
	const meters = through(all, speech).chain.read();
	check("a meter for each that turns down", ["gate", "comp", "deess", "limit"].every((name) => Number.isFinite(meters[name]?.level) && meters[name].down <= 0), JSON.stringify(meters, (_, x) => (typeof x === "number" ? Number(x.toFixed(1)) : x)));

	// How long it takes: seconds of work for a second of sound.
	const sound = make(10, noise(0.2));
	for (const [name, settings] of [["gate", { gateOn: true }], ["equalizer, seven filters", { eqLowCut: true, eqLowDb: 2, eqMid1Db: 2, eqMid2Db: 2, eqMid3Db: 2, eqHighDb: 2, eqHighCut: true }], ["compressor", { compOn: true, compThreshold: -30 }], ["saturation", { satOn: true, satTone: 20 }], ["de-esser", { deessOn: true, deessThreshold: -40 }], ["robot", { audioEffect: "robot" }], ["reverb", { revOn: true }], ["limiter", { limitOn: true, limitCeiling: -20 }], ["all eight", all]]) {
		through(settings, sound.subarray(0, RATE));
		const took = clock();
		through(settings, sound);
		within(`time for a second of sound, ${name}`, took() / 10, 0, name === "all eight" ? 120 : name === "saturation" ? 80 : 40, " ms");
	}
}
finish();
