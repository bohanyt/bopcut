// Measures the made-up films without a browser and without any file between: only the arithmetic. Says the largest
// error of each in points of the picture. Heavy: on GitHub, by the workflow `blood-measure`.
//
//   node arithmetic-run.mjs follow|shake|cuts [a part of a film's name]

import { Cuts, CUTS_SIZE, differ } from "../../web/measure/cuts.js";
import { Follower, pick, sureOf } from "../../web/measure/follow.js";
import { Shake } from "../../web/measure/shake.js";
import { shrunk, smallSize } from "../../web/measure/small.js";
import { followed, FPS, frameOf, H, scenes, shaken, W } from "./films.mjs";
import { cutErrors, cutText, followErrors, followText, n, shakeErrors, shakeText } from "./judge.mjs";
import { LIMITS } from "./limits.mjs";

const [kind, only = ""] = process.argv.slice(2);
let failed = 0;
const check = (isRight, text) => {
	if (!isRight) failed++;
	console.log(`${isRight ? "ok     " : "FAILS  "}${text}`);
};
const smaller = (picture, longest) => {
	const [width, height] = smallSize(picture.width, picture.height, longest);
	return { width, height, data: shrunk(picture.data, { stride: picture.width, across: picture.width, down: picture.height }, width, height) };
};
/** The films of a kind, all their pictures made, and how long measuring one took. */
function* films(list, longest) {
	for (const [name, film] of Object.entries(list)) {
		if (!name.includes(only)) continue;
		yield [name, film, Array.from({ length: film.count }, (_, i) => (longest < W ? smaller(frameOf(film, i), longest) : frameOf(film, i)))];
	}
}

if (kind === "follow")
	for (const [name, film, pictures] of films(followed, W)) {
		const { i: at, box } = film.pick;
		const { x, y } = film.way(at);
		const began = performance.now();
		const picked = pick(pictures[at], { x: x + W / 2 - 0.5, y: y + H / 2 - 0.5, width: box?.[0], height: box?.[1] });
		const points = [{ i: at, x: x / W + 0.5, y: y / H + 0.5, size: 1, turn: 0, seen: true }];
		for (const way of [1, -1]) {
			const follower = new Follower(picked);
			for (let i = at + way; i >= 0 && i < film.count; i += way) {
				const { pose, like, seen } = follower.next(pictures[i]);
				points.push({ i, x: (pose[0] + 0.5) / W, y: (pose[1] + 0.5) / H, size: Math.hypot(pose[2], pose[3]), turn: (Math.atan2(pose[3], pose[2]) * 180) / Math.PI, sure: sureOf(like), seen });
			}
		}
		const ms = (performance.now() - began) / film.count;
		points.sort((a, b) => a.i - b.i);
		const errors = followErrors(film, points);
		if (process.env.TELL) console.log(points.map((p) => `${p.i}:${p.seen ? `${n(Math.hypot(p.x * W - W / 2 - film.way(p.i).x, p.y * H - H / 2 - film.way(p.i).y), 1)}/${n(p.sure ?? 1)}` : "-"}`).join(" "));
		check(LIMITS.follow(errors), `${name}: ${followText(errors)}; ${n(ms, 1)} ms a picture`);
	}

if (kind === "shake")
	for (const [name, film, pictures] of films(shaken, 480)) {
		const shake = new Shake();
		const began = performance.now();
		const steps = pictures.map((picture) => {
			const { x, y, ...rest } = shake.next(picture);
			return { x: x / picture.width, y: y / picture.height, ...rest };
		});
		if (film.isPlain) {
			check(steps.slice(1).every((one) => one.sure === 0 && one.x === 0 && one.scale === 1), `${name}: it says that it does not know`);
			continue;
		}
		const errors = shakeErrors(film, steps);
		check(LIMITS.shake(errors), `${name}: ${shakeText(errors)}; ${n((performance.now() - began) / film.count, 1)} ms a picture`);
	}

if (kind === "cuts")
	for (const [name, film, pictures] of films({ "a film with everything": scenes }, CUTS_SIZE)) {
		const cuts = new Cuts();
		const began = performance.now();
		const found = pictures.flatMap((picture, i) => cuts.next(i / FPS, picture));
		found.push(...cuts.end());
		const errors = cutErrors(film, found);
		if (process.env.TELL) for (const at of [...film.cuts, ...film.slow.map((one) => one.at)]) console.log(`${at}: ${[-20, -2, -1, 0, 1, 20].map((k) => n(differ(pictures[at + k - 1], pictures[at + k]), 1)).join(" ")}`);
		check(errors.missing.length + errors.wrong.length === 0, `${name}: ${cutText(errors)}; ${n((performance.now() - began) / film.count, 1)} ms a picture`);
	}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
