// The clicks of a text that types itself:
//   node blood/check/sound/typing.mjs

import { TAIL, typing } from "../../web/sound/typing.js";
import { check, db, finish, peak, RATE, rms, tone } from "./lib.mjs";

const at = (seconds) => Math.round(seconds * RATE);
const ten = Array.from({ length: 10 }, (_, i) => [i / 10, "letter"]);
{
	const sound = typing(ten);
	check("as long as its last key is heard", sound.length === at(0.9 + TAIL), `${sound.length / RATE}`);
	check("the loudest is at -10 dB", Math.abs(db(peak(sound)) + 10) < 0.01, db(peak(sound)).toFixed(2));
	check("each key is heard at its moment", ten.every(([t]) => rms(sound, at(t), at(t + 0.01)) > 0.02));
	check("and it is quiet before the next", ten.every(([t]) => rms(sound, at(t + 0.05), at(t + 0.054)) < 0.002));
	check("the same text sounds the same", typing(ten).every((one, i) => one === sound[i]));
	const [one, two] = [0, 0.1].map((t) => sound.slice(at(t), at(t + 0.04)));
	check("no two keys are quite alike", one.some((x, i) => Math.abs(x - two[i]) > 0.01));
	check("the end is silent", peak(sound, sound.length - at(0.005)) < 0.001, `${peak(sound, sound.length - at(0.005))}`);
}
{
	const sound = typing([[0, "letter"], [0.4, "space"], [0.8, "back"]]);
	const share = (from) => tone(sound, 130, at(from), at(from + 0.05)) / rms(sound, at(from), at(from + 0.05));
	check("a space is deeper", share(0.4) > 1.5 * share(0), `${share(0.4).toFixed(2)} ${share(0).toFixed(2)}`);
	check("a deleted letter is lighter", rms(sound, at(0.8), at(0.84)) < 0.8 * rms(sound, 0, at(0.04)));
}
check("no key is no sound", typing([]).every((one) => one === 0));
{
	const sound = typing([[0, "tone", 0.5]]);
	check("a tone is as long as it is asked for", sound.length === at(0.5));
	check("it is 1000 Hz and nothing else", Math.abs(tone(sound, 1000, at(0.1), at(0.4)) - 0.2) < 0.005 && Math.abs(rms(sound, at(0.1), at(0.4)) - 0.2 / Math.SQRT2) < 0.005);
	check("it begins and ends without a click", Math.abs(sound[0]) < 0.001 && Math.abs(sound.at(-1)) < 0.001);
}
check("another rate", typing(ten, 16000).length === Math.round(1.03 * 16000));
finish();
