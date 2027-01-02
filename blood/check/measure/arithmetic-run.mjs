// Measures the made-up films without a browser and without any file between: only the arithmetic. Says the largest
// error of each in points of the picture. Heavy: on GitHub, by the workflow `blood-measure`.
//
//   node arithmetic-run.mjs follow|face|shake|cuts|behind [a part of a film's name]

import { Behind, momentsIn } from "../../web/measure/behind.js";
import { Cuts, CUTS_SIZE, differ } from "../../web/measure/cuts.js";
import { Follower, pick, sureOf } from "../../web/measure/follow.js";
import { measure } from "../../web/measure/jobs.js";
import { heard, Shake } from "../../web/measure/shake.js";
import { shrunk, smallSize } from "../../web/measure/small.js";
import { behind, between, dim, faces, followed, FPS, frameOf, H, passed, scenes, shaken, W } from "./films.mjs";
import { behindErrors, behindText, cutErrors, cutText, faceText, followErrors, followText, n, shakeErrors, shakeText } from "./judge.mjs";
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
		if (process.env.TELL && !LIMITS.follow(errors, name)) console.log(points.map((p) => `${p.i}:${p.seen ? `${n(Math.hypot(p.x * W - W / 2 - film.way(p.i).x, p.y * H - H / 2 - film.way(p.i).y), 1)}/${n(p.sure ?? 1)}` : "-"}`).join(" "));
		check(LIMITS.follow(errors, name), `${name}: ${followText(errors)}; ${n(ms, 1)} ms a picture`);
	}

// As a page or a server asks for it: ten looks a second, and only the part of the picture the face is in.
if (kind === "face")
	for (const [name, film] of Object.entries(faces)) {
		if (!name.includes(only)) continue;
		let ms = 0;
		const made = {
			first: 0,
			end: film.count / FPS,
			async *frames(from, to, { longest }, looks) {
				let last = -1;
				for (let i = Math.max(0, Math.floor(from * FPS + 1e-6)); i < film.count && i / FPS <= to + 1e-6; i++) {
					if (last >= 0 && (i - last) / FPS < 1 / looks - 0.006) continue;
					last = i;
					const began = performance.now();
					const picture = longest <= W ? smaller(frameOf(film, i), longest) : frameOf(film, i, longest / W);
					ms -= performance.now() - began;
					yield { time: i / FPS, picture };
				}
			},
		};
		const { x, y } = film.way(film.pick.i);
		const began = performance.now();
		const { points } = await measure("follow", made, { at: film.pick.i / FPS, x: x / W + 0.5, y: y / H + 0.5, face: true, area: film.area }, () => {});
		ms += performance.now() - began;
		const errors = followErrors(film, points.map((one) => ({ ...one, i: Math.round(one.time * FPS) })));
		if (process.env.TELL && !LIMITS.face(errors)) console.log(points.map((p) => `${Math.round(p.time * FPS)}:${p.seen ? `${n(Math.hypot(p.x * W - W / 2 - film.way(Math.round(p.time * FPS)).x, p.y * H - H / 2 - film.way(Math.round(p.time * FPS)).y), 1)}/${n(p.sure)}` : "-"}`).join(" "));
		check(LIMITS.face(errors), `${name}: ${faceText(errors)}; ${n(ms / points.length, 1)} ms a look`);
	}

if (kind === "shake")
	for (const [name, film, pictures] of films(shaken, 480)) {
		const shake = new Shake();
		const began = performance.now();
		const all = [];
		const steps = pictures.map((picture) => {
			const { x, y, ...rest } = shake.next(picture);
			all.push(shake.pairs);
			return { x: x / picture.width, y: y / picture.height, ...rest };
		});
		if (film.isPlain) {
			check(steps.slice(1).every((one) => one.sure === 0 && one.x === 0 && one.scale === 1), `${name}: it says that it does not know`);
			continue;
		}
		const errors = shakeErrors(film, steps);
		if (process.env.TELL && !LIMITS.shake(errors)) {
			// The worst picture: how far each spot is from where it should be, and from where it is said to be.
			const i = errors.place[1];
			const true_ = between(film.at(i - 1), film.at(i));
			const off = ({ x, y, turn, scale }, [u, v, p, q]) => {
				const [cos, sin] = [Math.cos((turn * Math.PI) / 180) * scale, Math.sin((turn * Math.PI) / 180) * scale];
				return Math.hypot(0.75 * x + cos * u - sin * v - p, 0.75 * y + sin * u + cos * v - q);
			};
			const said = { ...steps[i], x: steps[i].x * W, y: steps[i].y * H };
			const moveOf = ({ x, y, turn, scale }) => [0.75 * x, 0.75 * y, Math.cos((turn * Math.PI) / 180) * scale, Math.sin((turn * Math.PI) / 180) * scale];
			console.log(`${i}: heard ${[true_, said].map((one) => n(heard(moveOf(one), all[i] ?? []))).join(" and ")}, true ${JSON.stringify(true_)} said ${JSON.stringify(said)}: ${(all[i] ?? []).map((pair) => `${n(off(true_, pair))}/${n(off(said, pair))}`).join(" ")}`);
		}
		check(LIMITS.shake(errors), `${name}: ${shakeText(errors)}; ${n((performance.now() - began) / film.count, 1)} ms a picture`);
	}

if (kind === "cuts")
	for (const [name, film, pictures] of films({ "a film with everything": scenes, "a dark room, a flash, a shaken camera and a fade to white": dim }, CUTS_SIZE)) {
		const cuts = new Cuts();
		const began = performance.now();
		const found = pictures.flatMap((picture, i) => cuts.next(i / FPS, picture));
		found.push(...cuts.end());
		const errors = cutErrors(film, found);
		if (process.env.TELL) for (const at of [...film.cuts, ...film.slow.map((one) => one.at)]) console.log(`${at}: ${[-20, -2, -1, 0, 1, 20].map((k) => n(differ(pictures[at + k - 1], pictures[at + k]), 1)).join(" ")}`);
		// Who asks for the faint ones too hears the same of the others.
		const all = new Cuts({ faint: true });
		const more = pictures.flatMap((picture, i) => all.next(i / FPS, picture));
		more.push(...all.end());
		const same = (list) => JSON.stringify(list.filter((one) => one.sure >= 0.5 && !one.lasts));
		check(same(more) === same(found) && more.every((one) => one.sure > 0.24), `${name}: with the faint ones, the clear cuts stay; faint: ${more.filter((one) => one.sure < 0.5).map((one) => `${Math.round(one.time * FPS)} ${n(one.sure)}`).join(", ") || "none"}`);
		// Pictures that come unevenly, as of a phone or a recorded screen: one of five is missing, and now and then two more.
		const uneven = new Cuts();
		const there = pictures.map((_, i) => i).filter((i) => film.cuts.includes(i) || (i % 5 !== 4 && !(i % 60 > 50 && i % 2)));
		const apart = there.flatMap((i) => uneven.next(i / FPS, pictures[i]));
		apart.push(...uneven.end());
		const off = cutErrors(film, apart.filter((one) => !one.lasts));
		const sharp = film.cuts.filter((at) => off.missing.includes(at));
		check(!sharp.length && !off.wrong.length, `${name}, with pictures that come unevenly: missing ${sharp.join(" ") || "none"}; no cut: ${JSON.stringify(off.wrong)}`);
		check(errors.missing.length + errors.wrong.length === 0, `${name}: ${cutText(errors)}; ${n((performance.now() - began) / film.count, 1)} ms a picture`);
	}
if (kind === "behind") {
	const coloured = ({ data }) => Uint8ClampedArray.from({ length: data.length * 4 }, (_, i) => (i % 4 === 3 ? 255 : data[i >> 2]));
	const right = behind();
	for (const [name, film] of Object.entries(passed)) {
		if (!name.includes(only)) continue;
		const made = new Behind(W, H);
		// Only the middle second is asked for, in which somebody is always there.
		const moments = momentsIn({ from: 1.5, to: 2.5 }, { end: film.count / FPS });
		for (const { time, isOwn } of moments) made.add(coloured(frameOf(film, Math.min(film.count - 1, Math.floor(time * FPS)))), isOwn);
		const began = performance.now();
		const { data, isSteady } = made.made();
		const errors = behindErrors(data, right);
		check(isSteady === film.isSteady && (!film.isSteady || LIMITS.behind(errors)), `${name}: it is said ${isSteady ? "to stand still" : "to move"}; ${behindText(errors)}; ${n(performance.now() - began, 0)} ms`);
	}
	// Another scene before the part is not looked at.
	const made = new Behind(W, H);
	const other = coloured(frameOf(scenes, 0));
	for (let i = 0; i < 12; i++) made.add(other, false);
	for (let i = 0; i < 7; i++) made.add(coloured(frameOf(passed[Object.keys(passed)[0]], 16 * i)), true);
	const { data, isSteady } = made.made();
	check(isSteady && LIMITS.behind(behindErrors(data, right)), `another scene beside the part doesn't count: ${behindText(behindErrors(data, right))}`);
	const all = momentsIn({ from: 100, to: 130 }, { first: 0, end: 600 });
	const short = momentsIn({ from: 10, to: 10.1 }, { first: 0, end: 600 });
	check(all.every((one) => one.isOwn && one.time > 100 && one.time < 130) && short.filter((one) => one.isOwn).length === 1 && short[0].time < 0.5 && short.at(-1).time > 21, `a long part is looked at itself, a short one with what lies beside it: ${n(short[0].time)} to ${n(short.at(-1).time)}`);
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
