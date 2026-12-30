// How loud a recording is as it goes on: made-up speech with pauses, a shout, a hum, a bumped table, and an hour of it.
//   node blood/check/sound/loud.mjs

import { Loudly, loud, wave } from "../../web/sound/loud.js";
import { check, finish, make, noise, RATE } from "./lib.mjs";

/** Noise as loud as a voice from one time to another, over the noise of a room. */
function spoken(parts, seconds, { room = 0.001, rate = RATE } = {}) {
	const [voice, hiss] = [noise(1, 3), noise(1, 9)];
	return make(seconds, (i) => {
		const at = i / rate;
		const part = parts.find(([from, to]) => at >= from && at < to);
		return hiss() * room + (part ? voice() * (part[2] ?? 0.1) : 0);
	}, rate);
}

const near = (a, b, by) => a.length === b.length && a.every(([from, to], i) => Math.abs(from - b[i][0]) <= by && Math.abs(to - b[i][1]) <= by);

{
	const sound = spoken([[1, 3], [3.1, 4], [6, 8, 0.8]], 10);
	const got = await loud([[sound]]);
	check("the pauses, and none that is only a breath", near(got.quiet, [[0, 1], [4, 6], [8, 10]], 0.03), JSON.stringify(got.quiet));
	check("two levels a second", got.step === 0.5 && got.levels.length === 20, `${got.levels.length}`);
	const [talk, shout, room] = [got.levels[3], got.levels[13], got.levels[10]];
	check("a voice eight times as strong is 18 dB louder", Math.abs(shout - talk - 18) <= 1, `${talk} ${shout}`);
	check("the room is far below", room < talk - 30, `${room}`);

	// In pieces of odd sizes, and with two sides.
	const ear = new Loudly(RATE);
	for (let at = 0; at < sound.length; at += 4801) ear.add(sound.subarray(at, at + 4801), sound.subarray(at, at + 4801));
	check("pieces of any size give the same", JSON.stringify(ear.result()) === JSON.stringify(got));
}
{
	const hum = await loud([[spoken([[0, 10]], 10)]]);
	check("a sound that never stops has no silence", hum.quiet.length === 0, JSON.stringify(hum.quiet));
	const gap = await loud([[spoken([[0, 9.5], [10, 20]], 20, { room: 0 })]]);
	check("but a true silence in it is one", near(gap.quiet, [[9.5, 10]], 0.03), JSON.stringify(gap.quiet));
	const none = await loud([[new Float32Array(RATE * 3)]]);
	check("a silent file is one silence", JSON.stringify(none.quiet) === "[[0,3]]" && none.levels.every((one) => one === -90), JSON.stringify(none));
	check("no sound at all is no error", JSON.stringify(await loud([])) === '{"step":0.5,"levels":[],"quiet":[]}');
	const bump = await loud([[make(4, (i) => (i > RATE && i < 2 * RATE ? 0.5 * Math.sin((2 * Math.PI * 8 * i) / RATE) : 0))]]);
	check("a slow bump is 20 dB softer than it is strong", bump.levels[3] < -28, `${bump.levels[3]}`);
	const broken = await loud([[make(1, (i) => (i === 900 ? NaN : 0.1 * Math.sin(i / 8)))]]);
	check("a broken sample breaks nothing", broken.levels.every(Number.isFinite), JSON.stringify(broken.levels));
}
{
	// An hour at the rate a server reads it: ten seconds of sound, over and over.
	const rate = 16000;
	const ten = spoken([[1, 9]], 10, { rate });
	const ear = new Loudly(rate);
	const began = performance.now();
	for (let i = 0; i < 360; i++) ear.add(ten);
	const got = ear.result();
	const took = (performance.now() - began) / 1000;
	check("an hour keeps its times", got.levels.length === 7200 && got.quiet.length === 361 && got.quiet[180][0] === 1799, JSON.stringify(got.quiet[180]));
	check("and takes seconds", took < 20, `${took.toFixed(1)} s`);
	check("its answer is short", JSON.stringify(got).length < 60000, `${JSON.stringify(got).length}`);
}
{
	// What `shapes.wave` keeps: 25 levels a second, each a character.
	const levels = (text) => [...text.split(":")[1]].map((one) => "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".indexOf(one) / 63);
	const said = await wave([[spoken([[1, 3], [4, 5, 0.05]], 6, { room: 0 })]]);
	check("a wave has 25 levels a second", said.startsWith("25:") && said.length === 3 + 150, said.slice(0, 40));
	const at = (second) => levels(said)[Math.round(second * 25)];
	check("it is flat where nobody speaks", at(0.5) === 0 && at(3.7) === 0 && at(5.8) === 0, said);
	check("and high where somebody does, half as strong a little lower", at(2) > 0.85 && at(4.5) > 0.4 && at(4.5) < 0.75, `${at(2)} ${at(4.5)}`);
	check("it falls softly", at(3.04) > 0.4 && at(3.04) < at(2.9) && at(3.16) < at(3.04), `${[2.9, 3.04, 3.16].map(at)}`);
	const quiet = await wave([[spoken([[1, 3, 0.01]], 6, { room: 0 })]]);
	check("a soft recording is as high as a loud one", Math.max(...levels(quiet)) > 0.9, quiet);
	check("but the noise of an empty room is flat", Math.max(...levels(await wave([[spoken([], 2, { room: 0.0005 })]]))) === 0);
	check("no sound at all is no error", (await wave([])) === "25:");
}
finish();
