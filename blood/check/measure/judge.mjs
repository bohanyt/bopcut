// Holds what was measured against the true ways of the films, in points of the picture. The checks of the arithmetic
// and those of whole files use the same.

import { between, FPS, H, W } from "./films.mjs";

const most = (list) => list.reduce((best, one) => (best && best[0] >= one[0] ? best : one), null) ?? [0, -1];
export const n = (x, digits = 2) => x.toFixed(digits);

/** `points` as `follow` answers them, with the picture `i` of the film each is of. */
export function followErrors(film, points) {
	const from = film.way(film.pick.i);
	const [place, size, turn] = [[], [], []];
	const [missed, wrong] = [[], []];
	for (const { i, x, y, size: s, turn: t, seen } of points) {
		const true_ = film.way(i);
		if (!seen) {
			if (true_.seen) missed.push(i);
			continue;
		}
		if (true_.hidden) {
			wrong.push(i);
			continue;
		}
		place.push([Math.hypot(x * W - W / 2 - true_.x, y * H - H / 2 - true_.y), i, true_.seen]);
		// Of a thing that is half hidden nobody can tell how large it is.
		if (!true_.seen) continue;
		size.push([Math.abs(s / (true_.size / from.size) - 1), i]);
		turn.push([Math.abs(t - (true_.turn - from.turn)), i]);
	}
	const open = place.filter((one) => one[2]);
	const mean = open.reduce((sum, [off]) => sum + off, 0) / Math.max(1, open.length);
	return { worst: most(open), partly: most(place.filter((one) => !one[2])), mean, size: most(size), turn: most(turn), missed, wrong, seen: place.length };
}
/** Of a face only where its nose is counts: a head that turns is no larger. */
export const faceText = (e) => `at most ${n(e.worst[0])} points off (picture ${e.worst[1]}), ${n(e.mean, 3)} on average; half hidden ${n(e.partly[0])}; not seen though it is there: ${e.missed.length} (${e.missed.slice(0, 8).join(" ")}); seen though it is hidden: ${e.wrong.length} (${e.wrong.slice(0, 8).join(" ")})`;
export const followText = (e) => `at most ${n(e.worst[0])} points off (picture ${e.worst[1]}), ${n(e.mean, 3)} on average; size ${n(100 * e.size[0], 1)} % and turn ${n(e.turn[0])} degrees at most; half hidden ${n(e.partly[0])}; not seen though it is there: ${e.missed.length} (${e.missed.slice(0, 8).join(" ")}); seen though it is hidden: ${e.wrong.length}`;

/**
 * How far the nose of a film is from the middle of the frame, across, in a clip that shows the film from its start as wide
 * as `canvas` times its scale: the largest, in pixels of the canvas, over the pictures `isMeant` names. `clip` as it is stored.
 */
export function noseOff(film, clip, canvas, isMeant) {
	const { keys } = clip.animations["transform.positionX"];
	const at = (ticks) => {
		const next = keys.findIndex(({ time }) => time > ticks);
		if (next <= 0) return keys.at(next).value;
		const [a, b] = [keys[next - 1], keys[next]];
		return a.value + ((b.value - a.value) * (ticks - a.time)) / (b.time - a.time);
	};
	let worst = [0, -1];
	for (let i = 0; i < film.count; i++) {
		if (!isMeant(i)) continue;
		const off = Math.abs(at((i * TICKS) / FPS) + (film.way(i).x / W) * canvas * clip.params["transform.scaleX"]);
		if (off > worst[0]) worst = [off, i];
	}
	return worst;
}
/** A second in a project file. */
const TICKS = 120000;

/** `steps` as `measureShake` answers them. Also how far the way is off that they add up to. */
export function shakeErrors(film, steps) {
	const [place, turn, scale] = [[], [], []];
	let along = film.at(0);
	const way = [];
	for (let i = 1; i < steps.length; i++) {
		const one = steps[i];
		const true_ = between(film.at(i - 1), film.at(i));
		const [x, y] = [one.x * W, one.y * H];
		place.push([Math.hypot(x - true_.x, y - true_.y), i]);
		turn.push([Math.abs(one.turn - true_.turn), i]);
		scale.push([Math.abs(one.scale / true_.scale - 1), i]);
		const [cos, sin] = [Math.cos((one.turn * Math.PI) / 180) * one.scale, Math.sin((one.turn * Math.PI) / 180) * one.scale];
		along = { x: along.x * cos - along.y * sin + x, y: along.x * sin + along.y * cos + y };
		way.push([Math.hypot(along.x - film.at(i).x, along.y - film.at(i).y), i]);
	}
	return { place: most(place), mean: place.reduce((sum, [off]) => sum + off, 0) / place.length, turn: most(turn), scale: most(scale), way: most(way), sure: Math.min(...steps.slice(1).map((one) => one.sure)) };
}
export const shakeText = (e) => `from one picture to the next at most ${n(e.place[0], 3)} points off (picture ${e.place[1]}), ${n(e.mean, 3)} on average, ${n(e.turn[0], 3)} degrees, ${n(100 * e.scale[0], 3)} % of the size; the whole way at most ${n(e.way[0])} points; sure at least ${n(e.sure)}`;

/** `cuts` as `findCuts` answers them: which are missing, which are none. */
export function cutErrors(film, cuts) {
	const left = cuts.map((cut) => ({ ...cut, i: cut.time * FPS }));
	const taken = (at, within) => {
		const k = left.findIndex(({ i }) => Math.abs(i - at) <= within);
		return k < 0 ? null : left.splice(k, 1)[0];
	};
	const sharp = film.cuts.map((at) => [at, taken(at, 0.5)]);
	const slow = film.slow.map(({ at, lasts }) => [at, taken(at, lasts / 2)]);
	return { missing: [...sharp, ...slow].filter(([, one]) => !one).map(([at]) => at), wrong: left.map(({ i, sure }) => [Math.round(i), Number(n(sure))]), sharp, slow };
}
export const cutText = (e) => `missing: ${e.missing.join(" ") || "none"}; no scene change: ${JSON.stringify(e.wrong)}; sure ${[...e.sharp, ...e.slow].map(([at, one]) => `${at}: ${one ? n(one.sure) : "-"}`).join(", ")}; the slow ones at ${e.slow.map(([at, one]) => (one ? n(one.i, 1) : "-")).join(", ")}`;

/** How far a picture of grey, four bytes a point, is from the one it should be: on average, and in the worst field of 40 by 40 points. */
export function behindErrors(rgba, right) {
	const { width, height, data } = right;
	let [sum, worst] = [0, 0];
	for (let top = 0; top + 40 <= height; top += 40)
		for (let left = 0; left + 40 <= width; left += 40) {
			let field = 0;
			for (let y = top; y < top + 40; y++) for (let x = left; x < left + 40; x++) field += Math.abs(rgba[(y * width + x) * 4 + 1] - data[y * width + x]);
			sum += field;
			worst = Math.max(worst, field / 1600);
		}
	return { mean: sum / (width * height), worst };
}
export const behindText = (e) => `${n(e.mean)} steps of light off on average, ${n(e.worst)} in the worst field`;
