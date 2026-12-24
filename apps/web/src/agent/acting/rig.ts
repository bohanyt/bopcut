// Where the hands and the head of an acting character are, and how an arm turns to put its hand somewhere: the arithmetic
// of a few joints, without three.js, as the server does it. Turns are 3 × 3 matrices, row by row; angles are degrees, in
// the order the editor applies them (x, y, z).
import { blockyParts } from "@/model3d/blocky-character";
import type { Rig, RigJoint } from "@/model3d/own-character";
import { depthIn, type Trunk } from "@/model3d/trunk";

export type Vec3 = [number, number, number];
export type Turn = readonly number[];
/** A joint in the scene: where it is and how it is turned. */
export type Placed = { place: Vec3; turn: Turn };
export type Side = "R" | "L";

const RADIANS = Math.PI / 180;
const clamp = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value));

export const add = (a: Vec3, b: Vec3, share = 1): Vec3 => [a[0] + b[0] * share, a[1] + b[1] * share, a[2] + b[2] * share];
export const minus = (a: Vec3, b: Vec3): Vec3 => add(a, b, -1);
export const size = (a: Vec3) => Math.hypot(...a);
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a: Vec3): Vec3 => { const length = size(a) || 1; return [a[0] / length, a[1] / length, a[2] / length]; };
/** `a` without what goes along `axis` (of length 1); `other` when nothing is left. */
const across = (a: Vec3, axis: Vec3, other: Vec3): Vec3 => { const left = add(a, axis, -dot(a, axis)); return size(left) > 1e-5 ? unit(left) : across(other, axis, [other[1], other[2], other[0]]); };

/** How a joint of a file is turned, whatever it is made larger by; its numbers are column by column. */
export function turnIn(matrix: readonly number[]): Turn {
	const long = [0, 4, 8].map((i) => Math.hypot(matrix[i], matrix[i + 1], matrix[i + 2]) || 1);
	return [0, 4, 8, 1, 5, 9, 2, 6, 10].map((at, i) => matrix[at] / long[i % 3]);
}

/** Where a stage lies in a scene that is there already: turned about its middle, and then moved. */
export type Where = { turned: number; x: number; z: number };
export const inThere = ({ turned: way, x, z }: Where, place: Vec3): Vec3 => add(turned(turnOf(0, way, 0), place), [x, 0, z]);
export const LEVEL: Turn = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const after = (a: Turn, b: Turn): Turn => Array.from({ length: 9 }, (_, i) => { const row = Math.floor(i / 3) * 3, column = i % 3; return a[row] * b[column] + a[row + 1] * b[column + 3] + a[row + 2] * b[column + 6]; });
export const back = (m: Turn): Turn => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
export const turned = (m: Turn, [x, y, z]: Vec3): Vec3 => [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
export function turnOf(x: number, y: number, z: number): Turn {
	const [a, b, c] = [Math.cos(x * RADIANS), Math.cos(y * RADIANS), Math.cos(z * RADIANS)], [d, e, f] = [Math.sin(x * RADIANS), Math.sin(y * RADIANS), Math.sin(z * RADIANS)];
	return [b * c, -b * f, e, a * f + d * e * c, a * c - d * e * f, -d * b, d * f - a * e * c, d * c + a * e * f, a * b];
}
export function anglesOf(m: Turn): Vec3 {
	const y = Math.asin(clamp(m[2], -1, 1));
	return (Math.abs(m[2]) < 0.99999 ? [Math.atan2(-m[5], m[8]), y, Math.atan2(-m[1], m[0])] : [Math.atan2(m[7], m[4]), y, 0]).map((angle) => angle / RADIANS) as Vec3;
}
/** The same turn in the angles nearest to `near`, so that they never jump from one frame to the next. */
export function nearestAngles([x, y, z]: Vec3, near: Vec3): Vec3 {
	const round = (angles: Vec3) => angles.map((angle, i) => angle + 360 * Math.round((near[i] - angle) / 360)) as Vec3, off = (angles: Vec3) => angles.reduce((sum, angle, i) => sum + (angle - near[i]) ** 2, 0);
	const one = round([x, y, z]), other = round([x + 180, 180 - y, z + 180]);
	return off(other) < off(one) ? other : one;
}
/** From one turn to another, by the shortest way; a `share` over 1 goes past it. */
export function between(a: Turn, b: Turn, share: number): Turn {
	if (share <= 0) return a;
	const way = after(back(a), b), angle = Math.acos(clamp((way[0] + way[4] + way[8] - 1) / 2, -1, 1));
	if (angle < 1e-5 || angle > Math.PI - 1e-3) return share < 0.5 ? a : b;
	const [x, y, z] = unit([way[7] - way[5], way[2] - way[6], way[3] - way[1]]), sin = Math.sin(angle * share), cos = Math.cos(angle * share), rest = 1 - cos;
	return after(a, [cos + x * x * rest, x * y * rest - z * sin, x * z * rest + y * sin, y * x * rest + z * sin, cos + y * y * rest, y * z * rest - x * sin, z * x * rest - y * sin, z * y * rest + x * sin, cos + z * z * rest]);
}

/** The shortest turn from one direction to another. */
export function turnTo(from: Vec3, to: Vec3): Turn {
	const [a, b] = [unit(from), unit(to)], [x, y, z] = cross(a, b), cos = dot(a, b), rest = 1 / (1 + Math.max(-0.9999, cos));
	return [cos + x * x * rest, x * y * rest - z, x * z * rest + y, y * x * rest + z, cos + y * y * rest, y * z * rest - x, z * x * rest - y, z * y * rest + x, cos + z * z * rest];
}
/** Which way a hand is to be: where its fingers point, and where its palm looks. */
export type HandWay = { point: Vec3; palm: Vec3 };
/** A hand turned so, in the space these directions are in. Its fingers point down and its palm looks to the body when it hangs. */
export function handTurn(side: Side, { point, palm }: HandWay): Turn {
	const up = unit(add([0, 0, 0], point, -1)), inner = across(palm, up, [1, 0, 0]), x = side === "R" ? inner : add([0, 0, 0], inner, -1), z = cross(x, up);
	return [x[0], up[0], z[0], x[1], up[1], z[1], x[2], up[2], z[2]];
}
/** How far a wrist bends, and how far a hand turns about its forearm. */
const WRIST = [62, 88] as const;
/** The largest turn of a hand in its forearm that comes of both. */
export const WRIST_MOST = 2 * Math.acos(Math.cos((WRIST[0] / 2) * RADIANS) * Math.cos((WRIST[1] / 2) * RADIANS)) / RADIANS;
/** The turn of a hand in its forearm, no further than a wrist goes. */
export function wristOf(turn: Turn): Turn {
	const down: Vec3 = [0, -1, 0], bends = turnTo(down, turned(turn, down)), angle = Math.acos(clamp(turn[4], -1, 1)) / RADIANS, [, twist] = anglesAbout(after(back(bends), turn));
	return after(between(LEVEL, bends, Math.min(1, WRIST[0] / Math.max(1e-3, angle))), turnOf(0, clamp(twist, -WRIST[1], WRIST[1]), 0));
}
/** How far a hand turns about its forearm, in degrees, as near to `near` as that can be, so that it never jumps by a whole turn. */
export function twistOf(turn: Turn, near: number): number {
	const down: Vec3 = [0, -1, 0], [, twist] = anglesAbout(after(back(turnTo(down, turned(turn, down))), turn));
	return twist + 360 * Math.round((near - twist) / 360);
}
/** Of a turn about y alone. */
const anglesAbout = (m: Turn): Vec3 => [0, Math.atan2(m[2], m[0]) / RADIANS, 0];

/** The joints of a blocky character: see blockyParts. */
export const BLOCKY_RIG: Rig = (() => {
	const places = new Map<string, { on?: string; at: Vec3 }>();
	for (const { name, parent, pivot, bend } of blockyParts()) {
		places.set(name, { on: parent, at: pivot });
		if (bend) places.set(bend.name, { on: name, at: [pivot[0], bend.y, pivot[2]] });
		if (name.startsWith("Arm")) places.set(name.replace("Arm", "Hand"), { on: bend!.name, at: [pivot[0], 13, pivot[2]] });
	}
	return { joints: Object.fromEntries([...places].map(([name, { on, at }]) => [name, { ...(on && { on }), at: minus(at, on ? places.get(on)!.at : [0, 0, 0]).map((value) => value / 16) }])) as Rig["joints"], hand: 0.08 };
})();

/** How far a hand gets from its shoulder; 0 without an arm. */
export const armLength = ({ joints }: Rig, side: Side) => (joints[`Arm${side}`] ? size(joints[`Forearm${side}`]?.at ?? [0, 0, 0]) + size(joints[`Hand${side}`]?.at ?? [0, 0, 0]) : 0);

const soft = (value: number, from: number, to: number) => { const share = clamp((value - from) / (to - from), 0, 1); return share * share * (3 - 2 * share); };
/**
 * How a collarbone turns when the upper arm goes along `arm`, as the chest has it: up with an arm that is raised by more
 * than a little, about a third of the way, and forward or back with one that reaches there.
 */
export function shoulderFor(side: Side, arm: Vec3): Turn {
	const [, y, z] = unit(arm), raised = Math.acos(clamp(-y, -1, 1)) / RADIANS, out = side === "R" ? -1 : 1;
	return turnOf(0, -out * 16 * Math.max(-0.5, z) * soft(raised, 25, 95), out * 38 * soft(raised, 18, 165));
}
/** Where the shoulder of an arm is while it hangs, seen from the hips' middle on the floor's level of the character, or from its chest. */
export function shoulderAt({ joints }: Rig, side: Side, from?: "Chest"): Vec3 {
	let at: Vec3 = [0, 0, 0];
	for (let joint: RigJoint | undefined = `Arm${side}`; joint && joint !== from; joint = joints[joint]?.on) at = add(at, joints[joint]?.at ?? [0, 0, 0]);
	return at;
}

/** An elbow on its way around the line to the wrist to where `ideal` is. One that would have to go right over to the other side stays, so it never flips. */
function raised(down: Vec3, way: Vec3, ideal: Vec3, share: number, most: number): Vec3 {
	const flat = add(ideal, way, -dot(ideal, way)), far = size(flat), side = cross(way, down), angle = Math.atan2(dot(flat, side), dot(flat, down)), goes = most * angle * share * Math.min(1, far / 0.1) * Math.min(1, Math.max(0, (Math.PI - Math.abs(angle)) / 0.9));
	return down.map((value, i) => value * Math.cos(goes) + side[i] * Math.sin(goes)) as Vec3;
}

/** The least and the most an elbow bends, in degrees. */
const BENDS = [6, 142] as const;
/** How far the skin of an arm gives way against the body, in units. */
const PRESSED = 0.02;
/** The line from the shoulder to the wrist, about which an elbow swings; null when the two are in one place. */
function lineOf({ joints }: Rig, side: Side, arm: Turn, fore: Turn): { axis: Vec3; elbow: Vec3; wrist: Vec3 } | null {
	const upper = joints[`Forearm${side}`]?.at ?? [0, 0, 0], elbow = turned(arm, upper), wrist = turned(arm, add(upper, turned(fore, joints[`Hand${side}`]?.at ?? [0, -0.1, 0])));
	return size(wrist) < 0.05 ? null : { axis: unit(wrist), elbow, wrist };
}
/** An arm whose elbow swings round by so many degrees, while its wrist stays. */
export function swung(rig: Rig, side: Side, arm: Turn, fore: Turn, degrees: number): Turn {
	const line = degrees ? lineOf(rig, side, arm, fore) : null;
	return line ? after(about(line.axis, degrees), arm) : arm;
}
/** A way round for an elbow: how far, in degrees, how deep in the body it still is then, and how far before the chest, in units. */
export type Swing = { angle: number; left: number; across: number };
const STAYS: Swing = { angle: 0, left: 0, across: 0 };
/** How far an upper arm goes over to the other side beyond what looks easy; `elbow` from its shoulder. */
export const acrossBy = (side: Side, elbow: Vec3) => Math.max(0, (side === "R" ? elbow[0] : -elbow[0]) - 0.25 * size(elbow));
/** How much there is against it: as far as it goes, and above all what stays in there, or lies across the chest. */
export const swingCost = ({ angle, left, across }: Swing) => Math.abs(angle) + 1500 * left + 800 * across;
/**
 * How far an elbow has to swing to be out of its own body, in degrees, one way round and the other: just as far as it takes.
 * `at`: the shoulder, as the chest has it, which is the space `arm` turns in; `fore`: the forearm on it.
 */
export function elbowOut(rig: Rig, side: Side, at: Vec3, arm: Turn, fore: Turn): readonly [Swing, Swing] {
	const { trunk } = rig, line = trunk && lineOf(rig, side, arm, fore);
	if (!line) return [STAYS, STAYS];
	const { axis, elbow, wrist } = line, places = [elbow.map((value) => value * 0.8) as Vec3, elbow, add(elbow, minus(wrist, elbow), 0.3)];
	const way = (sign: number): Swing => { const found = outBy(trunk, at, axis, places, sign); return found ? { ...found, across: acrossBy(side, turned(about(axis, found.angle), elbow)) } : STAYS; };
	return [way(1), way(-1)];
}
function outBy(trunk: Trunk, at: Vec3, axis: Vec3, places: readonly Vec3[], sign: number): Omit<Swing, "across"> | null {
	const deep = (angle: number) => { const by = about(axis, sign * angle); return Math.max(...places.map((place) => depthIn(trunk, add(at, turned(by, place)), 0.6 * trunk.arm))) - PRESSED; };
	let last = deep(0), best = { angle: 0, left: last };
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
function about([x, y, z]: Vec3, degrees: number): Turn {
	const cos = Math.cos(degrees * RADIANS), sin = Math.sin(degrees * RADIANS), t = 1 - cos;
	return [cos + x * x * t, x * y * t - z * sin, x * z * t + y * sin, y * x * t + z * sin, cos + y * y * t, y * z * t - x * sin, z * x * t - y * sin, z * y * t + x * sin, cos + z * z * t];
}
/**
 * How an arm turns so that its wrist gets to `goal`, or as near as it can: both seen from the shoulder, in the space the
 * arm hangs in. The elbow goes down, a little back and to its own side, and from there some of the way to where the
 * forearm runs on into a hand whose fingers go along `hand` (0 to 1 long: how much that counts); `straight`: how much of that way.
 */
export function solveArm({ joints }: Rig, side: Side, goal: Vec3, hand?: Vec3, straight = 0.65): { arm: Turn; bend: number } {
	const upper = joints[`Forearm${side}`]?.at ?? [0, 0, 0], lower = joints[`Hand${side}`]?.at ?? [0, -0.1, 0], bends = joints[`Forearm${side}`] !== undefined;
	const wrist = (bend: number) => add(upper, turned(turnOf(-bend, 0, 0), lower));
	let [least, most]: number[] = bends ? [...BENDS] : [0, 0];
	const far = size(goal);
	for (let step = 0; step < 18 && bends; step++) { const middle = (least + most) / 2; if (size(wrist(middle)) > far) least = middle; else most = middle; }
	const bend = (least + most) / 2, own = unit(wrist(bend)), way = far > 1e-4 ? unit(goal) : own;
	const ownElbow = across(upper, own, [0, 0, -1]), down = across([side === "R" ? -0.3 : 0.3, -1, -0.45], way, [0, 0, -1]), elbow = hand && size(hand) > 1e-3 ? raised(down, way, add(goal, unit(hand), -size(lower)), Math.min(1, size(hand)), straight) : down;
	const frame = (x: Vec3, y: Vec3): Turn => { const z = cross(x, y); return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]]; };
	return { arm: after(frame(way, elbow), back(frame(own, ownElbow))), bend };
}
export type { Rig, RigJoint };
