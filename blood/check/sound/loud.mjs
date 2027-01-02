// How loud a recording is as it goes on: made-up speech with pauses, a shout, a hum, a bumped table, and an hour of it.
//   node blood/check/sound/loud.mjs

import { clock } from "../lib/clock.mjs";
import { Loudly, loud, soundless, wave } from "../../web/sound/loud.js";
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
	const clocked = clock();
	for (let i = 0; i < 360; i++) ear.add(ten);
	const got = ear.result();
	const took = clocked() / 1000;
	check("an hour keeps its times", got.levels.length === 7200 && got.quiet.length === 361 && got.quiet[180][0] === 1799, JSON.stringify(got.quiet[180]));
	check("and takes seconds", took < 20, `${took.toFixed(1)} s`);
	// A look of 20 ms is no whole number of samples here.
	const odd = new Loudly(11025);
	const part = spoken([[1, 9]], 10, { rate: 11025 });
	for (let i = 0; i < 60; i++) odd.add(part);
	const { quiet } = odd.result();
	check("and so do ten minutes at 11025 samples a second", near([quiet[30], quiet[59]], [[299, 301], [589, 591]], 0.03), JSON.stringify([quiet[30], quiet[59]]));
	check("its answer is short", JSON.stringify(got).length < 60000, `${JSON.stringify(got).length}`);
}
{
	// Decibels as somebody reads them: a sound of 1 that is noise from end to end is -4.8.
	const db = (level) => 10 ** ((level + 4.8) / 20);
	/** Syllables of 80 to 250 ms, each as loud as the last give or take 6 dB, with soft ends and hardly a gap between them. */
	const speech = (parts, seconds, room) => {
		const random = (seed) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
		const [next, voice, hiss] = [random(11), noise(1, 3), noise(1, 9)];
		const syllables = [];
		for (const [from, to, level] of parts)
			for (let at = from; at < to; ) {
				const long = Math.min(0.08 + next() * 0.17, to - at);
				syllables.push([at, at + long, db(level - 6 + next() * 12)]);
				at += long + next() * 0.03;
			}
		let k = 0;
		return make(seconds, (i) => {
			const at = i / RATE;
			while (k < syllables.length && syllables[k][1] <= at) k++;
			const [from, to, high] = syllables[k] ?? [Infinity, Infinity, 0];
			return hiss() * db(room) + (at >= from ? voice() * high * Math.sin((Math.PI * (at - from)) / (to - from)) ** 0.5 : 0);
		});
	};
	/** For how many seconds of these parts it would be cut. */
	const lost = (quiet, parts) => parts.reduce((sum, [from, to]) => sum + quiet.reduce((all, [a, b]) => all + Math.max(0, Math.min(b, to) - Math.max(a, from)), 0), 0);

	const two = [[1, 6, -10], [7, 11, -30], [12, 16, -10], [17, 19, -30]];
	const both = await loud([[speech(two, 20, -40)]]);
	check("a second person 20 dB softer, over the noise of a room, is no silence", lost(both.quiet, two) < 0.15, JSON.stringify(both.quiet));
	check("and the pauses between the two are", both.quiet.length >= 5 && Math.abs(lost(both.quiet, [[0, 1], [6, 7], [11, 12], [16, 17], [19, 20]]) - 5) < 0.4, JSON.stringify(both.quiet));

	const answers = [[20, 21, -25], [70, 70.6, -30], [110, 111, -25]];
	const rare = await loud([[speech(answers, 120, -62)]]);
	check("somebody who says three words in two minutes is heard", lost(rare.quiet, answers) < 0.1 && lost(rare.quiet, [[0, 120]]) > 115, JSON.stringify(rare.quiet));

	const on = await loud([[speech([[0, 9, -12], [9, 10, -34], [10, 20, -12]], 20, -60)]]);
	check("who goes on without a pause and whispers once loses nothing", lost(on.quiet, [[0, 20]]) < 0.1, JSON.stringify(on.quiet));
	const air = await loud([[speech([[0, 9, -12]], 12, -10)]]);
	check("where the room is as loud as the voice nothing is silent", air.quiet.length === 0, JSON.stringify(air.quiet));

	// Only the part that plays counts: what is loud elsewhere in the file says nothing here.
	const all = speech([[1, 2, -12], [3, 5, -12], [30, 40, -12]], 60, -50);
	const ear = new Loudly(RATE);
	ear.begin(2.5);
	ear.add(all.subarray(2.5 * RATE, 8 * RATE));
	ear.begin(50);
	ear.add(all.subarray(50 * RATE, 52 * RATE));
	const some = ear.result();
	check("parts of a file keep its times", near(some.quiet, [[2.5, 3], [5, 8], [50, 52]], 0.05) && JSON.stringify(some.parts) === "[[2.5,8],[50,52]]" && some.levels.length === 104 && some.levels[20] === -90 && some.levels[7] > -30, JSON.stringify(some));
	const edges = new Loudly(RATE);
	edges.begin(2.533);
	edges.add(all.subarray(Math.round(2.533 * RATE), Math.round(7.337 * RATE)));
	const covered = edges.result().quiet;
	check("a silence up to the edge of a part leaves nothing of it", covered.length === 2 && covered[0][0] === 2.53 && covered[1][1] === 7.34, JSON.stringify(covered));
	const none = soundless([[1, 3]]);
	check("a file without a sound is silent there", JSON.stringify([none.quiet, none.parts, none.levels.length]) === "[[[1,3]],[[1,3]],6]", JSON.stringify(none));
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
