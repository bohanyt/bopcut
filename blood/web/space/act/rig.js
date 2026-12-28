// Where the hands and the head of an acting character are, and how an arm turns to put its hand somewhere: the arithmetic
// of a few joints, without three.js, as the server does it. Turns are 3 × 3 matrices, row by row; angles are degrees, in
// the order the editor applies them (x, y, z).

import { depthIn } from "./trunk.js";

const RADIANS = Math.PI / 180;
const clamp = (value, least, most) => Math.min(most, Math.max(least, value));

export const add = (a, b, share = 1) => [a[0] + b[0] * share, a[1] + b[1] * share, a[2] + b[2] * share];
export const minus = (a, b) => add(a, b, -1);
export const size = (a) => Math.hypot(...a);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a) => {
	const length = size(a) || 1;
	return [a[0] / length, a[1] / length, a[2] / length];
};
/** `a` without what goes along `axis` (of length 1); `other` when nothing is left. */
const across = (a, axis, other) => {
	const left = add(a, axis, -dot(a, axis));
	return size(left) > 1e-5 ? unit(left) : across(other, axis, [other[1], other[2], other[0]]);
};

/** How a joint of a file is turned, whatever it is made larger by; its numbers are column by column. */
export function turnIn(matrix) {
	const long = [0, 4, 8].map((i) => Math.hypot(matrix[i], matrix[i + 1], matrix[i + 2]) || 1);
	return [0, 4, 8, 1, 5, 9, 2, 6, 10].map((at, i) => matrix[at] / long[i % 3]);
}

export const inThere = ({ turned: way, x, z }, place) => add(turned(turnOf(0, way, 0), place), [x, 0, z]);
export const LEVEL = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const after = (a, b) =>
	Array.from({ length: 9 }, (_, i) => {
		const row = Math.floor(i / 3) * 3,
			column = i % 3;
		return a[row] * b[column] + a[row + 1] * b[column + 3] + a[row + 2] * b[column + 6];
	});
export const back = (m) => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
export const turned = (m, [x, y, z]) => [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
export function turnOf(x, y, z) {
	const [a, b, c] = [Math.cos(x * RADIANS), Math.cos(y * RADIANS), Math.cos(z * RADIANS)],
		[d, e, f] = [Math.sin(x * RADIANS), Math.sin(y * RADIANS), Math.sin(z * RADIANS)];
	return [b * c, -b * f, e, a * f + d * e * c, a * c - d * e * f, -d * b, d * f - a * e * c, d * c + a * e * f, a * b];
}
export function anglesOf(m) {
	const y = Math.asin(clamp(m[2], -1, 1));
	return (Math.abs(m[2]) < 0.99999 ? [Math.atan2(-m[5], m[8]), y, Math.atan2(-m[1], m[0])] : [Math.atan2(m[7], m[4]), y, 0]).map((angle) => angle / RADIANS);
}
/** The same turn in the angles nearest to `near`, so that they never jump from one frame to the next. */
export function nearestAngles([x, y, z], near) {
	const round = (angles) => angles.map((angle, i) => angle + 360 * Math.round((near[i] - angle) / 360)),
		off = (angles) => angles.reduce((sum, angle, i) => sum + (angle - near[i]) ** 2, 0);
	const one = round([x, y, z]),
		other = round([x + 180, 180 - y, z + 180]);
	return off(other) < off(one) ? other : one;
}
/** From one turn to another, by the shortest way; a `share` over 1 goes past it. */
export function between(a, b, share) {
	if (share <= 0) return a;
	const way = after(back(a), b),
		angle = Math.acos(clamp((way[0] + way[4] + way[8] - 1) / 2, -1, 1));
	if (angle < 1e-5 || angle > Math.PI - 1e-3) return share < 0.5 ? a : b;
	const [x, y, z] = unit([way[7] - way[5], way[2] - way[6], way[3] - way[1]]),
		sin = Math.sin(angle * share),
		cos = Math.cos(angle * share),
		rest = 1 - cos;
	return after(a, [
		cos + x * x * rest,
		x * y * rest - z * sin,
		x * z * rest + y * sin,
		y * x * rest + z * sin,
		cos + y * y * rest,
		y * z * rest - x * sin,
		z * x * rest - y * sin,
		z * y * rest + x * sin,
		cos + z * z * rest,
	]);
}

/** The shortest turn from one direction to another. */
export function turnTo(from, to) {
	const [a, b] = [unit(from), unit(to)],
		[x, y, z] = cross(a, b),
		cos = dot(a, b),
		rest = 1 / (1 + Math.max(-0.9999, cos));
	return [
		cos + x * x * rest,
		x * y * rest - z,
		x * z * rest + y,
		y * x * rest + z,
		cos + y * y * rest,
		y * z * rest - x,
		z * x * rest - y,
		z * y * rest + x,
		cos + z * z * rest,
	];
}

/** A hand turned so, in the space these directions are in. Its fingers point down and its palm looks to the body when it hangs. */
export function handTurn(side, { point, palm }) {
	const up = unit(add([0, 0, 0], point, -1)),
		inner = across(palm, up, [1, 0, 0]),
		x = side === "R" ? inner : add([0, 0, 0], inner, -1),
		z = cross(x, up);
	return [x[0], up[0], z[0], x[1], up[1], z[1], x[2], up[2], z[2]];
}
/** How far a wrist bends, and how far a hand turns about its forearm. */
const WRIST = [62, 88];
/** The turn of a hand in its forearm, no further than a wrist goes. */
export function wristOf(turn) {
	const down = [0, -1, 0],
		bends = turnTo(down, turned(turn, down)),
		angle = Math.acos(clamp(turn[4], -1, 1)) / RADIANS,
		[, twist] = anglesAbout(after(back(bends), turn));
	return after(between(LEVEL, bends, Math.min(1, WRIST[0] / Math.max(1e-3, angle))), turnOf(0, clamp(twist, -WRIST[1], WRIST[1]), 0));
}
/** How far a hand turns about its forearm, in degrees, as near to `near` as that can be, so that it never jumps by a whole turn. */
export function twistOf(turn, near) {
	const down = [0, -1, 0],
		[, twist] = anglesAbout(after(back(turnTo(down, turned(turn, down))), turn));
	return twist + 360 * Math.round((near - twist) / 360);
}
/** Of a turn about y alone. */
const anglesAbout = (m) => [0, Math.atan2(m[2], m[0]) / RADIANS, 0];

/** How far a hand gets from its shoulder; 0 without an arm. */
export const armLength = ({ joints }, side) =>
	joints[`Arm${side}`] ? size(joints[`Forearm${side}`]?.at ?? [0, 0, 0]) + size(joints[`Hand${side}`]?.at ?? [0, 0, 0]) : 0;

const soft = (value, from, to) => {
	const share = clamp((value - from) / (to - from), 0, 1);
	return share * share * (3 - 2 * share);
};
/**
 * How a collarbone turns when the upper arm goes along `arm`, as the chest has it: up with an arm that is raised by more
 * than a little, about a third of the way, and forward or back with one that reaches there.
 */
export function shoulderFor(side, arm) {
	const [, y, z] = unit(arm),
		raised = Math.acos(clamp(-y, -1, 1)) / RADIANS,
		out = side === "R" ? -1 : 1;
	return turnOf(0, -out * 16 * Math.max(-0.5, z) * soft(raised, 25, 95), out * 38 * soft(raised, 18, 165));
}
/** Where the shoulder of an arm is while it hangs, seen from the hips' middle on the floor's level of the character, or from its chest. */
export function shoulderAt({ joints }, side, from) {
	let at = [0, 0, 0];
	for (let joint = `Arm${side}`; joint && joint !== from; joint = joints[joint]?.on) at = add(at, joints[joint]?.at ?? [0, 0, 0]);
	return at;
}

/** An elbow on its way around the line to the wrist to where `ideal` is. One that would have to go right over to the other side stays, so it never flips. */
function raised(down, way, ideal, share, most) {
	const flat = add(ideal, way, -dot(ideal, way)),
		far = size(flat),
		side = cross(way, down),
		angle = Math.atan2(dot(flat, side), dot(flat, down)),
		goes = most * angle * share * Math.min(1, far / 0.1) * Math.min(1, Math.max(0, (Math.PI - Math.abs(angle)) / 0.9));
	return down.map((value, i) => value * Math.cos(goes) + side[i] * Math.sin(goes));
}

/** The least and the most an elbow bends, in degrees. */
const BENDS = [6, 142];
/** How far the skin of an arm gives way against the body, in units. */
const PRESSED = 0.02;
/** The line from the shoulder to the wrist, about which an elbow swings; null when the two are in one place. */
function lineOf({ joints }, side, arm, fore) {
	const upper = joints[`Forearm${side}`]?.at ?? [0, 0, 0],
		elbow = turned(arm, upper),
		wrist = turned(arm, add(upper, turned(fore, joints[`Hand${side}`]?.at ?? [0, -0.1, 0])));
	return size(wrist) < 0.05 ? null : { axis: unit(wrist), elbow, wrist };
}
/** An arm whose elbow swings round by so many degrees, while its wrist stays. */
export function swung(rig, side, arm, fore, degrees) {
	const line = degrees ? lineOf(rig, side, arm, fore) : null;
	return line ? after(about(line.axis, degrees), arm) : arm;
}

const STAYS = { angle: 0, left: 0, across: 0 };
/** How far an upper arm goes over to the other side beyond what looks easy; `elbow` from its shoulder. */
export const acrossBy = (side, elbow) => Math.max(0, (side === "R" ? elbow[0] : -elbow[0]) - 0.25 * size(elbow));
/** How much there is against it: as far as it goes, and above all what stays in there, or lies across the chest. */
export const swingCost = ({ angle, left, across }) => Math.abs(angle) + 1500 * left + 800 * across;
/**
 * How far an elbow has to swing to be out of its own body, in degrees, one way round and the other: just as far as it takes.
 * `at`: the shoulder, as the chest has it, which is the space `arm` turns in; `fore`: the forearm on it.
 */
export function elbowOut(rig, side, at, arm, fore) {
	const { trunk } = rig,
		line = trunk && lineOf(rig, side, arm, fore);
	if (!line) return [STAYS, STAYS];
	const { axis, elbow, wrist } = line,
		places = [elbow.map((value) => value * 0.8), elbow, add(elbow, minus(wrist, elbow), 0.3)];
	const way = (sign) => {
		const found = outBy(trunk, at, axis, places, sign);
		return found ? { ...found, across: acrossBy(side, turned(about(axis, found.angle), elbow)) } : STAYS;
	};
	return [way(1), way(-1)];
}
function outBy(trunk, at, axis, places, sign) {
	const deep = (angle) => {
		const by = about(axis, sign * angle);
		return Math.max(...places.map((place) => depthIn(trunk, add(at, turned(by, place)), 0.6 * trunk.arm))) - PRESSED;
	};
	let last = deep(0),
		best = { angle: 0, left: last };
	if (last <= 0) return null;
	for (let angle = SWIVEL; angle <= 132; angle += SWIVEL) {
		const now = deep(angle);
		if (now <= 0) return { angle: sign * (angle - (SWIVEL * now) / (now - last)), left: 0 };
		// Where it cannot get out it does not go far for little.
		if (swingCost({ angle, left: now, across: 0 }) < swingCost({ ...best, across: 0 })) best = { angle: sign * angle, left: now };
		last = now;
	}
	return best;
}
const SWIVEL = 6;
/** A turn about an axis that is 1 long, in degrees. */
function about([x, y, z], degrees) {
	const cos = Math.cos(degrees * RADIANS),
		sin = Math.sin(degrees * RADIANS),
		t = 1 - cos;
	return [
		cos + x * x * t,
		x * y * t - z * sin,
		x * z * t + y * sin,
		y * x * t + z * sin,
		cos + y * y * t,
		y * z * t - x * sin,
		z * x * t - y * sin,
		z * y * t + x * sin,
		cos + z * z * t,
	];
}
/**
 * How an arm turns so that its wrist gets to `goal`, or as near as it can: both seen from the shoulder, in the space the
 * arm hangs in. The elbow goes down, a little back and to its own side, and from there some of the way to where the
 * forearm runs on into a hand whose fingers go along `hand` (0 to 1 long: how much that counts); `straight`: how much of that way.
 */
export function solveArm({ joints }, side, goal, hand, straight = 0.65) {
	const upper = joints[`Forearm${side}`]?.at ?? [0, 0, 0],
		lower = joints[`Hand${side}`]?.at ?? [0, -0.1, 0],
		bends = joints[`Forearm${side}`] !== undefined;
	const wrist = (bend) => add(upper, turned(turnOf(-bend, 0, 0), lower));
	let [least, most] = bends ? [...BENDS] : [0, 0];
	const far = size(goal);
	for (let step = 0; step < 18 && bends; step++) {
		const middle = (least + most) / 2;
		if (size(wrist(middle)) > far) least = middle;
		else most = middle;
	}
	const bend = (least + most) / 2,
		own = unit(wrist(bend)),
		way = far > 1e-4 ? unit(goal) : own;
	const ownElbow = across(upper, own, [0, 0, -1]),
		down = across([side === "R" ? -0.3 : 0.3, -1, -0.45], way, [0, 0, -1]),
		elbow = hand && size(hand) > 1e-3 ? raised(down, way, add(goal, unit(hand), -size(lower)), Math.min(1, size(hand)), straight) : down;
	const frame = (x, y) => {
		const z = cross(x, y);
		return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]];
	};
	return { arm: after(frame(way, elbow), back(frame(own, ownElbow))), bend };
}
