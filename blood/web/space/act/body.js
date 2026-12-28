// How a blocky character moves: gestures set the poses its joints go for, and every joint follows like a spring with
// its own weight, so nothing starts or stops dead, forearms drag behind and a turn begins with the head. The result is
// ordinary keyframes of the clip (`part.<name>.*`, its place and turn), thinned to what a straight line cannot say.
// A hand can also reach for something in the scene, and the head look at it: solved on every frame, after the body has
// moved, so the hand stays there while the character leans, and the arm swings past and settles as the rest does.

import { dips, enliven, RATE, spring } from "./alive.js";

import { hipsFor, legsOf, planFeet, solveLeg } from "./feet.js";
import {
	acrossBy,
	add,
	after,
	anglesOf,
	back,
	between,
	elbowOut,
	handTurn,
	inThere,
	LEVEL,
	minus,
	nearestAngles,
	shoulderFor,
	size,
	solveArm,
	swingCost,
	swung,
	turned,
	turnOf,
	twistOf,
	unit,
	wristOf,
} from "./rig.js";

export { RATE };

/** Joints by a short name: upper arms, forearms, thighs, shins, chest, body, head; r and l are the character's own right and left. */
export const JOINT_KEYS = {
	armR: "ArmR",
	armL: "ArmL",
	foreR: "ForearmR",
	foreL: "ForearmL",
	legR: "LegR",
	legL: "LegL",
	shinR: "ShinR",
	shinL: "ShinL",
	chest: "Chest",
	body: "Body",
	head: "Head",
};

const AXES = ["X", "Y", "Z"];

const REST = {
	armR: [3, 0, -5],
	armL: [3, 0, 5],
	foreR: [-14, 0, 0],
	foreL: [-14, 0, 0],
	legR: [0, 0, -2],
	legL: [0, 0, 2],
	shinR: [0, 0, 0],
	shinL: [0, 0, 0],
	chest: [0, 0, 0],
	body: [0, 0, 0],
	head: [0, 0, 0],
};
/** An arm that carries something. */
export const CARRY = { armR: [-8, 0, -5], foreR: [-62, 0, 0] };
export const SIT = {
	legR: [-84, 0, -5],
	legL: [-84, 0, 5],
	shinR: [82, 0, 0],
	shinL: [82, 0, 0],
	armR: [-20, 0, -6],
	armL: [-20, 0, 6],
	foreR: [-48, 0, 0],
	foreL: [-48, 0, 0],
};

/** Each joint's spring: swings a second, how fast it calms (1: no overshoot), and how many frames ahead it aims. */
const SPRINGS = {
	armR: [4.6, 0.58, 2],
	armL: [4.6, 0.58, 2],
	foreR: [4, 0.48, 1],
	foreL: [4, 0.48, 1],
	head: [7, 0.66, 2],
	body: [3.4, 0.7, 2],
	chest: [4, 0.6, 2],
	legR: [7.5, 0.8, 1],
	legL: [7.5, 0.8, 1],
	shinR: [7.5, 0.76, 1],
	shinL: [7.5, 0.76, 1],
};

/** The frames to keep, so that straight lines between them stay within `off` of every value. */
export function thin(values, off) {
	const keep = new Set([0, values.length - 1]),
		open = [[0, values.length - 1]];
	for (let span = open.pop(); span; span = open.pop()) {
		const [from, to] = span;
		let worst = off,
			at = -1;
		for (let i = from + 1; i < to; i++) {
			const apart = Math.abs(values[i] - (values[from] + ((values[to] - values[from]) * (i - from)) / (to - from)));
			if (apart > worst) {
				worst = apart;
				at = i;
			}
		}
		if (at >= 0) {
			keep.add(at);
			open.push([from, at], [at, to]);
		}
	}
	return [...keep].sort((a, b) => a - b);
}

/** How much of the turn of a hand the skin before its wrist takes. */
const TWISTS = 0.55;
/** A blocky head. */
const SKULL = { from: [-0.25, 0, -0.25], to: [0.25, 0.5, 0.25] };

const REACHES = [2.1, 0.68, 4],
	REACHES_CALMLY = [4.4, 0.92, 3],
	REACHES_SLOWLY = [2.4, 0.95, 3],
	LOOKS = [6, 0.72, 2];
/** No wrist moves about what its hand is at faster than this, in units a frame. */
const WRIST_FASTEST = 0.035;
/** No joint turns faster than this, in degrees a second: a long way takes longer, it does not snap. */
const FASTEST = 900;
/** A whole body comes round slower, and its head goes just before it. */
const BODY_FASTEST = 480,
	HEAD_FASTEST = 620;
/** How far a head turns aside and up or down, in degrees. */
const HEAD_ASIDE = 68,
	HEAD_UP = 34;
const NAMED = Object.fromEntries(Object.entries(JOINT_KEYS).map(([joint, name]) => [name, joint]));
/** Over so many frames before and after it a step is taken. */
const CLIMB = 4;
const limit = (value, most) => Math.max(-most, Math.min(most, value));
/** Of the two ways round, for as long as an elbow has to swing without a stop, the one that takes it less far. */
function nearer(ways) {
	const needs = ways.map((each) => (each && swingCost(each[0]) ? each : undefined));
	const angles = needs.map(() => 0);
	for (let from = 0; from < needs.length; from++)
		if (needs[from]) {
			let to = from + 1;
			for (let next = to; next < needs.length && next < to + 12; next++) if (needs[next]) to = next + 1;
			const all = (way) => needs.slice(from, to).reduce((sum, each) => sum + (each ? swingCost(each[way]) : 0), 0),
				way = all(1) < all(0) ? 1 : 0;
			for (; from < to; from++) angles[from] = needs[from]?.[way].angle ?? 0;
		}
	return angles;
}
/** The largest of the frames around each, then smooth. */
function eased(values) {
	const around = (list, far, of) => list.map((_, i) => of(list.slice(Math.max(0, i - far), i + far + 1)));
	const mean = (near) => near.reduce((sum, value) => sum + value, 0) / near.length;
	return around(
		around(
			around(values, 6, (near) => near.reduce((most, value) => (Math.abs(value) > Math.abs(most) ? value : most), 0)),
			3,
			mean,
		),
		3,
		mean,
	);
}

export class Body {
	goals = new Map();
	strides = [];
	hops = [];
	/** The frames after which all of it stands still, and for how many frames: a hit that lands. */
	frozen = [];
	turns;
	places = [];
	shown = new Map();
	/** What is added to the pose: a lean goes on while the hands and the head do something else. */
	added = new Map();
	eased = new Map();
	reaches = [];
	wrists = [];
	/** How each hand is turned in its forearm on the frames where something asks for it. */
	bent = { R: new Map(), L: new Map() };
	/** How each collarbone is turned on the frames where its arm is raised. */
	girdle = { R: new Map(), L: new Map() };
	looks = [];
	aims = [];
	aimed = new Map();
	/** How far it keeps off on each frame, so that heads do not meet (see apart.js). */
	off;
	solved = { R: new Set(), L: new Set() };
	motion;
	/** How far the elbow would have to swing out of the body on a frame, and how far it does. */
	needs = { R: [], L: [] };
	swings = { R: [], L: [] };
	/** How much the arm is strained on a frame: a bent or turned wrist, a hand that does not get there, and an elbow in the body or before the chest. */
	strain = { R: [], L: [] };
	done = false;
	rig;
	skull;
	legs;
	/** How much of it moves without being asked: see alive.js. */
	alive;
	/** How high the floor is at `(x, z, level)`, where that is known (see stage.js). */
	floorAt;
	/** When the head turns quickly, in seconds. */
	quick = [];
	/** When the head sets off to look at something, and how far it turns (degrees; above 0 to its left). */
	glances = [];
	/** What the character goes back to after a gesture. */
	base;
	x;
	z;
	turned;

	/** `seed` keeps characters side by side from moving in step. */
	constructor(length, start, base, seed, { rig, legs = legsOf(), skull = SKULL, alive = 1, floorAt } = {}) {
		this.length = length;
		this.start = start;
		this.seed = seed;
		this.alive = alive;
		this.floorAt = floorAt;
		this.rig = rig;
		this.legs = legs;
		this.skull = skull;
		this.base = { ...REST, ...base };
		({ x: this.x, z: this.z, turned: this.turned } = start);
		this.turns = [{ time: 0, value: start.turned }];
		this.pose(0, this.base);
	}

	/** Goes for this pose from `time` on. */
	pose(time, pose) {
		for (const [joint, angles] of Object.entries(pose))
			AXES.forEach((axis, i) => {
				const key = `${joint}.${axis}`,
					list = this.goals.get(key) ?? [];
				list.push({ time: Math.max(0, time), value: angles[i] });
				this.goals.set(key, list);
			});
	}
	/** Goes for the pose and stays in it: later gestures end there. */
	settle(time, pose) {
		this.base = { ...this.base, ...pose };
		this.pose(time, pose);
	}
	/** Back to what the character does otherwise, all of it or these joints. */
	back(time, ...joints) {
		this.pose(time, joints.length ? Object.fromEntries(joints.map((joint) => [joint, this.base[joint]])) : this.base);
	}
	/** Where a joint goes back to. */
	restOf(joint) {
		return this.base[joint];
	}
	/** Adds these poses to whatever the joints do, each from its time on. Several go on at once. */
	lean(poses) {
		for (const joint of Object.keys(JOINT_KEYS))
			AXES.forEach((axis, i) => {
				if (!poses.some(([, pose]) => pose[joint]?.[i])) return;
				const key = `${joint}.${axis}`,
					steps = [{ time: 0, value: 0 }, ...poses.map(([time, pose]) => ({ time: Math.max(0, time), value: pose[joint]?.[i] ?? 0 }))];
				this.added.set(key, [...(this.added.get(key) ?? []), steps]);
			});
	}
	reach(reach) {
		this.reaches.push(reach);
		return reach;
	}
	/** Turns a hand, when it has fingers: a blocky fist looks the same from every side. `way` may ask for anything but the place of this hand. */
	wrist(wrist) {
		if (this.rig.fingers) this.wrists.push(wrist);
	}
	/** The same, wherever nothing else turns it. */
	carries(wrist) {
		if (this.rig.fingers) this.wrists.unshift(wrist);
	}
	/** When a hand taps with its finger. */
	get points() {
		return this.reaches.filter(({ tip }) => tip).map(({ side, from, to }) => ({ side, from, to }));
	}
	/** Whether the right hand is held out at a time. */
	reachesOut(time) {
		return this.reaches.some(({ side, from, to, calm }) => side === "R" && !calm && from < time - 0.2 && to > time);
	}
	look(from, to, at, nods = 1) {
		this.looks.push({ from, to, at, nods });
	}
	looksAt(from, to) {
		return this.looks.some((look) => look.from < to && look.to > from);
	}
	/** A setting that goes softly from value to value. */
	ease(path, time, value) {
		const list = this.eased.get(path) ?? [{ time: 0, value: 0 }];
		list.push({ time: Math.max(0, time), value });
		this.eased.set(path, list);
	}
	/** A setting that is so from the start. */
	begins(path, value) {
		this.eased.set(path, [{ time: 0, value }]);
	}
	/** A setting that is known only once the hands are where they go, such as how a phone is turned to the eyes. */
	aim(path, from, to, angle) {
		this.aims.push({ path, from, to, angle });
	}
	aimedAt(path, frame) {
		const mine = this.aims.filter((aim) => aim.path === path);
		if (!mine.length) return 0;
		const known = this.aimed.get(path) ?? new Map(),
			before = known.get(frame);
		if (before !== undefined) return before;
		this.aimed.set(path, known);
		// Whoever asks on the way to the answer sees it straight.
		known.set(frame, 0);
		const value = mine.reduce((sum, { from, to, angle }) => {
			const share = this.share(from, to, REACHES_CALMLY)[Math.max(0, Math.min(this.moves().times.length - 1, frame))];
			return share > 1e-3 ? sum + (angle(frame) - sum) * Math.min(1, share) : sum;
		}, 0);
		known.set(frame, value);
		return value;
	}
	/** Everything again, further off by this much on each frame. */
	again({ x, z }) {
		this.off = { x: x.map((value, i) => value + (this.off?.x[i] ?? 0)), z: z.map((value, i) => value + (this.off?.z[i] ?? 0)) };
		this.motion = undefined;
		this.done = false;
		this.solved.R.clear();
		this.solved.L.clear();
		this.bent.R.clear();
		this.bent.L.clear();
		this.girdle.R.clear();
		this.girdle.L.clear();
		for (const side of ["R", "L"]) {
			this.needs[side] = [];
			this.swings[side] = [];
			this.strain[side] = [];
		}
		this.aimed.clear();
		for (const reach of this.reaches) delete reach.off;
		for (const each of [...this.wrists, ...this.reaches]) delete each.share;
	}
	/** How many frames there are. */
	get frames() {
		return this.moves().times.length;
	}
	hop(at, height, length) {
		this.hops.push({ at, height, length });
	}
	/** Stands still for `frames` frames from `time` on, as it is then, and goes on from where it would have been by then. */
	freeze(time, frames) {
		this.frozen.push({ at: Math.round(time * RATE), frames });
		this.motion = undefined;
	}
	/** Turns to face `heading` (0: the camera, 90: the picture's right), the short way. */
	turn(time, heading) {
		const short = ((((heading - this.turned) % 360) + 540) % 360) - 180;
		this.turned += short;
		this.turns.push({ time, value: this.turned });
	}
	go(from, to, x, z, run) {
		this.strides.push({ from, to, run });
		this.places.push({ from, to, x, z });
		this.x = x;
		this.z = z;
	}
	/** A setting that jumps from value to value: a part shown, a mouth opened. */
	set(path, time, value) {
		const list = this.shown.get(path) ?? [];
		list.push({ time: Math.max(0, time), value });
		this.shown.set(path, list);
	}

	/** From when to when a part is brought forward, such as an open mouth. */
	shows(path) {
		const steps = [...(this.shown.get(path) ?? [])].sort((a, b) => a.time - b.time),
			out = [];
		for (const { time, value } of steps) {
			const last = out.at(-1);
			if (value && last?.to !== Number.POSITIVE_INFINITY) out.push({ from: time, to: Number.POSITIVE_INFINITY });
			else if (!value && last?.to === Number.POSITIVE_INFINITY) last.to = time;
		}
		return out;
	}
	/** Where the character stands at a time. */
	placeAt(time) {
		let at = { x: this.start.x, z: this.start.z };
		for (const { from, to, x, z } of this.places) {
			if (time <= from) break;
			const share = Math.min(1, (time - from) / Math.max(1e-6, to - from));
			at = { x: at.x + (x - at.x) * share, z: at.z + (z - at.z) * share };
		}
		return at;
	}
	headingAt(time) {
		return this.turns.reduce((value, step) => (step.time <= time + 0.05 ? step.value : value), this.turns[0].value);
	}

	/** The value of each frame when it jumps from step to step. */
	held(steps, times) {
		const sorted = [...steps].sort((a, b) => a.time - b.time);
		let next = 0,
			value = sorted[0]?.value ?? 0;
		return times.map((time) => {
			while (next < sorted.length && sorted[next].time <= time + 1e-6) value = sorted[next++].value;
			return value;
		});
	}

	/** Nothing moves on the frames of a freeze: each gets what the first of them has. Changes `values`. */
	still(values) {
		for (const { at, frames } of this.frozen) for (let i = at + 1; i <= at + frames && i < values.length; i++) values[i] = values[at];
		return values;
	}

	/** The body on every frame, before any hand reaches for something. */
	moves() {
		if (this.motion) return this.motion;
		const { legs } = this,
			frames = Math.max(2, Math.round(this.length * RATE) + 1),
			times = Array.from({ length: frames }, (_, i) => i / RATE),
			held = (steps) => this.held(steps, times);
		const extra = (key) =>
			this.added
				.get(key)
				?.map(held)
				.reduce((sum, values) => sum.map((value, i) => value + values[i]));
		const goal = {};
		for (const joint of Object.keys(JOINT_KEYS)) goal[joint] = AXES.map((axis) => held(this.goals.get(`${joint}.${axis}`) ?? []));
		// The head turns first, the rest follows.
		const wanted = held(this.turns),
			heading = spring(wanted, [3.3, 0.74, 1], BODY_FASTEST);
		const along = (axis) =>
			this.places.length
				? spring(
						times.map((time) => this.placeAt(time)[axis]),
						[6, 0.95, 2],
					)
				: times.map(() => this.start[axis]);
		const [x, z] = ["x", "z"].map((axis) => {
				const way = along(axis);
				return this.off ? way.map((value, i) => value + this.off[axis][i]) : way;
			}),
			feet = planFeet({ x, z, heading, legs, runs: (i) => this.strides.some(({ from, to, run }) => run && times[i] >= from && times[i] <= to) });
		for (const { from, to, run } of this.strides) {
			const arm = run ? 50 : 26;
			times.forEach((time, i) => {
				if (time < from || time > to) return;
				// The arms go against the legs: how far the right foot is ahead of the left one.
				const share = Math.min(1, (time - from) / 0.09, (to - time) / 0.12),
					ahead = turned(turnOf(0, -heading[i], 0), minus(feet.R.place[i], feet.L.place[i]))[2],
					swing = limit(ahead / (0.6 * legs.R.hip[1]), 1);
				for (const [side, sign] of [
					["R", 1],
					["L", -1],
				]) {
					// An arm that carries or holds a pose stays as it is.
					if (this.base[`arm${side}`][0] < -30 || this.base[`fore${side}`][0] < -30) continue;
					goal[`arm${side}`][0][i] = sign * swing * arm * share;
					goal[`fore${side}`][0][i] = (run ? -88 : -26) * share;
				}
				goal.chest[0][i] += (run ? 15 : 4) * share;
				goal.chest[1][i] -= swing * 9 * share;
				goal.head[0][i] -= (run ? 9 : 2) * share;
			});
		}
		// In a skirt the knees stay together.
		if (legs.skirt)
			for (const joint of ["legR", "legL", "shinR", "shinL"])
				goal[joint][0] = goal[joint][0].map((value, i) => (goal.legR[0][i] < -50 || goal.legL[0][i] < -50 ? value : value * 0.35));
		const { alive } = this,
			sits = (i) => goal.legR[0][i] < -50,
			walks = times.map((time) => this.strides.some(({ from, to }) => time > from - 0.1 && time < to + 0.1));
		times.forEach((time, i) => {
			const breath = alive * Math.sin(2 * Math.PI * 0.27 * time + this.seed);
			goal.chest[0][i] += 1.8 * breath;
			goal.head[0][i] -= 1.4 * breath;
			goal.armR[2][i] -= 2 * breath;
			goal.armL[2][i] += 2 * breath;
		});
		const moved = Object.fromEntries(
			Object.keys(JOINT_KEYS).map((joint) => [
				joint,
				goal[joint].map((values, axis) => {
					const more = extra(`${joint}.${AXES[axis]}`);
					return spring(more ? values.map((value, i) => value + more[i]) : values, SPRINGS[joint], FASTEST);
				}),
			]),
		);
		for (const side of ["R", "L"]) {
			// The forearm trails the upper arm's speed; elbows and knees do not bend the wrong way.
			const upper = moved[`arm${side}`][0],
				more = extra(`fore${side}.X`);
			const dragged = goal[`fore${side}`][0].map(
				(value, i) => value + (more?.[i] ?? 0) - Math.max(-26, Math.min(26, (upper[i] - upper[Math.max(0, i - 1)]) * RATE * 0.045)),
			);
			moved[`fore${side}`][0] = spring(dragged, SPRINGS[`fore${side}`], FASTEST).map((value) => Math.min(3, Math.max(-128, value)));
			moved[`shin${side}`][0] = moved[`shin${side}`][0].map((value) => Math.max(-2, value));
		}
		const first = spring(wanted, [6, 0.85, 3], HEAD_FASTEST);
		times.forEach((_, i) => {
			const ahead = limit((first[i] - heading[i]) * 0.9, 50);
			moved.head[1][i] += ahead;
			moved.chest[1][i] += ahead * 0.18;
		});
		const soft = (on) =>
				spring(
					times.map((_, i) => (on(i) ? 1 : 0)),
					[2, 1, 3],
				),
			hand = (side) => {
				const [arm, fore] = [goal[`arm${side}`], goal[`fore${side}`]],
					elbow = this.rig.joints[`Forearm${side}`]?.at ?? [0, 0, 0],
					wrist = this.rig.joints[`Hand${side}`]?.at ?? [0, 0, 0];
				return times.map((_, i) => turned(turnOf(arm[0][i], arm[1][i], arm[2][i]), add(elbow, turned(turnOf(fore[0][i], fore[1][i], fore[2][i]), wrist))));
			};
		const aside = alive
			? enliven({
					joints: moved,
					heading,
					hands: { R: hand("R"), L: hand("L") },
					still: soft((i) => !walks[i]),
					stands: soft((i) => !sits(i)),
					hips: legs.R.hip[1],
					seed: this.seed,
					strength: alive,
				})
			: times.map(() => 0);
		const up = this.stand({
			moved,
			feet,
			heading,
			x,
			z,
			aside,
			runs: (i) => walks[i] && feet.lifted[i] > 0 && this.strides.some(({ from, to, run }) => run && times[i] >= from && times[i] <= to),
		});
		for (const { at, height, length } of this.hops)
			times.forEach((time, i) => {
				const share = (time - at) / length;
				if (share >= 0 && share <= 1) up[i] += 4 * height * share * (1 - share);
			});
		const still = (values) => this.still(values);
		const level = this.levels(x, z);
		this.motion = {
			times,
			joints: this.frozen.length ? Object.fromEntries(Object.entries(moved).map(([joint, axes]) => [joint, axes.map(still)])) : moved,
			heading: still(heading),
			up: still(up.map((value, i) => value + level[i])),
			x: still(x.map((value, i) => value + turned(turnOf(0, heading[i], 0), [aside[i], 0, 0])[0])),
			z: still(z.map((value, i) => value + turned(turnOf(0, heading[i], 0), [aside[i], 0, 0])[2])),
			eased: new Map([...this.eased].map(([path, steps]) => [path, still(spring(held(steps), [3.6, 0.8, 1]))])),
		};
		return this.motion;
	}

	/** The height of the floor under somebody on every frame: over a step they go up or down in a moment, not at once. */
	levels(x, z) {
		const first = this.start.y ?? 0;
		if (!this.floorAt || !this.places.length) return x.map(() => first);
		// They stand as their clip has them, even when that is a little off the floor.
		const begin = this.floorAt(x[0], z[0], first);
		const off = first - begin;
		let last = { x: x[0], z: z[0], level: begin };
		const floor = x.map((_, i) => {
			if (Math.hypot(x[i] - last.x, z[i] - last.z) > 1e-3) last = { x: x[i], z: z[i], level: this.floorAt(x[i], z[i], last.level) };
			return last.level + off;
		});
		if (floor.every((level) => level === first)) return floor;
		return floor.map((_, i) => {
			let sum = 0;
			for (let k = i - CLIMB; k <= i + CLIMB; k++) sum += floor[Math.max(0, Math.min(floor.length - 1, k))];
			return sum / (2 * CLIMB + 1);
		});
	}

	/** Turns the legs so that each foot is where it stands, with what the pose does to it on top. Answers how much higher or lower the hips are. */
	stand({ moved, feet, heading, x, z, aside, runs }) {
		const { legs } = this,
			SIDES = ["R", "L"];
		/** The foot under its hip as the pose has it. */
		const posed = (side, i) => {
			const [a, b, c] = moved[`leg${side}`].map((values) => values[i]);
			return turned(turnOf(a, b, c), add([0, -legs[side].upper, 0], turned(turnOf(moved[`shin${side}`][0][i], 0, 0), [0, -legs[side].lower, 0])));
		};
		const poses = { R: heading.map((_, i) => posed("R", i)), L: heading.map((_, i) => posed("L", i)) };
		// Bent knees lower the hips, so the lower foot stays on the floor.
		const bent = heading.map((_, i) => Math.min(0, -legs.R.hip[1] - Math.min(poses.R[i][1], poses.L[i][1])));
		const hips = {},
			goals = {};
		for (const side of SIDES) {
			const { hip } = legs[side];
			hips[side] = heading.map((way, i) => add([x[i], 0, z[i]], turned(turnOf(0, way, 0), [hip[0] + aside[i], 0, hip[2]])));
			goals[side] = heading.map((way, i) => {
				const [px, py, pz] = poses[side][i],
					rx = Math.sign(hip[0]) * 0.035 * hip[1];
				return add(feet[side].place[i], add(turned(turnOf(0, way, 0), [px - rx, 0, pz]), [0, Math.max(0, py + hip[1] + bent[i]), 0]));
			});
		}
		const low = hipsFor(goals, hips, legs);
		return heading.map((way, i) => {
			// Whoever sits has the legs as the pose does. Whoever runs goes down on the foot that carries, and up between two steps.
			const sits = Math.min(1, Math.max(0, (-Math.max(moved.legR[0][i], moved.legL[0][i]) - 30) / 35)),
				height = Math.min(low[i], bent[i]) - (runs(i) ? 0.08 * legs.R.hip[1] * feet.lifted[i] : 0);
			for (const side of SIDES) {
				const [hx, , hz] = hips[side][i],
					from = [hx, legs[side].hip[1] + height, hz],
					goal = turned(turnOf(0, -way, 0), minus(goals[side][i], from));
				const { thigh, knee } = solveLeg(legs[side], goal, feet[side].heading[i] - way);
				thigh.forEach((angle, axis) => {
					moved[`leg${side}`][axis][i] = angle + (moved[`leg${side}`][axis][i] - angle) * sits;
				});
				moved[`shin${side}`][0][i] = knee + (moved[`shin${side}`][0][i] - knee) * sits;
				for (const axis of [1, 2]) moved[`shin${side}`][axis][i] *= sits;
			}
			return height + (bent[i] - height) * sits;
		});
	}

	/** Where a joint is at a frame, its hand already where it reaches. A joint it has not is where it would be. */
	placed(joint, frame) {
		const { joints, heading, up, x, z } = this.moves(),
			i = Math.max(0, Math.min(heading.length - 1, frame)),
			own = this.rig.joints[joint];
		const above = own?.on ? this.placed(own.on, i) : { place: [x[i], up[i], z[i]], turn: turnOf(0, heading[i], 0) },
			place = add(above.place, turned(above.turn, own?.at ?? [0, 0, 0]));
		const mine = NAMED[joint];
		if (own && (joint === "HandR" || joint === "HandL")) return { place, turn: after(above.turn, this.handOn(joint === "HandR" ? "R" : "L", i)) };
		if (own && (joint === "ShoulderR" || joint === "ShoulderL")) {
			const side = joint === "ShoulderR" ? "R" : "L";
			this.solve(side, i);
			return { place, turn: after(above.turn, this.girdle[side].get(i) ?? LEVEL) };
		}
		if (!own || !mine) return { place, turn: above.turn };
		if (joint !== "Body" && joint !== "Chest" && joint !== "Head") this.solve(joint.endsWith("R") ? "R" : "L", i);
		return { place, turn: after(above.turn, turnOf(joints[mine][0][i], joints[mine][1][i], joints[mine][2][i])) };
	}
	/** How a hand is turned in its forearm: by its wrist, and palm up or down as its shape asks. */
	handOn(side, frame) {
		const roll = this.moves().eased.get(`part.Hand${side}.rotationY`)?.[frame] ?? 0,
			bent = this.bent[side].get(frame) ?? LEVEL;
		return roll ? after(bent, turnOf(0, roll, 0)) : bent;
	}
	/** A place seen from a joint that is turned with the character, such as a thing in its hand. */
	from(joint, at, frame) {
		const { place, turn } = this.placed(joint, frame);
		return add(place, turned(turn, at));
	}
	easedAt(path, frame) {
		const values = this.moves().eased.get(path);
		return values ? values[Math.max(0, Math.min(values.length - 1, frame))] : 0;
	}
	headingOn(frame) {
		const { heading } = this.moves();
		return heading[Math.max(0, Math.min(heading.length - 1, frame))];
	}

	share(from, to, springs) {
		// A hand is quick to get there, and in no hurry to leave.
		return spring(
			this.moves().times.map((time) => (time < from && from > 0.05 ? 0 : 1 - Math.min(1, Math.max(0, (time - to) / 0.18)))),
			springs,
		);
	}
	/** Turns an arm to what it reaches for. What it reaches for may hang on another arm, which is solved first; two that wait for each other see the pose. */
	solve(side, i) {
		if (this.solved[side].has(i)) return;
		this.solved[side].add(i);
		const { joints } = this.moves(),
			own = this.rig.joints[`Arm${side}`],
			arm = joints[`arm${side}`],
			fore = joints[`fore${side}`];
		const near = this.reaches.filter(
			(reach) =>
				reach.side === side &&
				(reach.share ??= this.share(reach.from, reach.to, reach.slow ? REACHES_SLOWLY : reach.calm ? REACHES_CALMLY : REACHES))[i] > 1e-3,
		);
		const wrists = this.wrists.filter(
			(wrist) => wrist.side === side && (wrist.share ??= this.share(wrist.from, wrist.to, wrist.slow ? REACHES_SLOWLY : REACHES_CALMLY))[i] > 1e-3,
		);
		const collar = own?.on === `Shoulder${side}` ? this.rig.joints[own.on] : undefined;
		if (!own || (!near.length && !wrists.length && !collar && !this.swings[side][i])) return;
		const asked = turnOf(arm[0][i], arm[1][i], arm[2][i]),
			hung = collar ? collar.on : own.on,
			chest = hung ? this.placed(hung, i) : { place: [this.motion.x[i], this.motion.up[i], this.motion.z[i]], turn: turnOf(0, this.motion.heading[i], 0) };
		/** Where the collarbone is when the arm goes there, and how the arm then turns on it to go the same way. */
		let bone = LEVEL;
		const raise = (upper) => {
			bone = shoulderFor(side, turned(upper, [0, -1, 0]));
			this.girdle[side].set(i, bone);
		};
		if (collar) raise(asked);
		if (!near.length && !wrists.length && !this.swings[side][i]) {
			if (bone.some((value, at) => Math.abs(value - LEVEL[at]) > 1e-6))
				anglesOf(after(back(bone), asked)).forEach((angle, axis) => {
					arm[axis][i] = angle;
				});
			return;
		}
		// The hand is to get where it goes from the shoulder as that arm has it.
		const lower = turnOf(fore[0][i], fore[1][i], fore[2][i]);
		for (let round = collar ? 4 : 1; round > 0; round--) {
			// It moves the shoulder; which way the elbow goes is still as the chest has it.
			const { upper, finish } = this.arm(
				side,
				i,
				{ from: chest, at: collar ? add(collar.at, turned(bone, own.at)) : own.at, bone },
				[asked, lower],
				near,
				wrists,
			);
			if (round === 1) finish();
			else raise(upper);
		}
	}
	/** An arm whose shoulder is `at` a place of the chest, with all it reaches for: how its upper part turns there, and `finish` to keep it. */
	arm(side, i, { from: above, at, bone }, posed, near, wrists) {
		const { joints } = this.moves(),
			arm = joints[`arm${side}`],
			fore = joints[`fore${side}`];
		const shoulder = add(above.place, turned(above.turn, at)),
			inside = (goal) => turned(back(above.turn), minus(goal, shoulder));
		const forearm = this.rig.joints[`Forearm${side}`]?.at ?? [0, 0, 0],
			hand = this.rig.joints[`Hand${side}`]?.at ?? [0, -0.1, 0];
		const wrist = (upper, lower) => add(shoulder, turned(above.turn, turned(upper, add(forearm, turned(lower, hand)))));
		/** The hand on a forearm that is turned so. */
		const hangs = (fore) =>
			wrists.reduce((turn, { way, share }) => between(turn, wristOf(after(back(fore), handTurn(side, way(i)))), Math.min(1, share[i])), LEVEL);
		/** Where the fingers go, as the shoulder has it, as long as that counts. Under a palm that looks up the elbow stays down. */
		const along = wrists.reduce(
			(sum, { way, share, straight }) => {
				const { point, palm } = way(i),
					most = Math.min(1, share[i]);
				return add(
					sum.map((value) => value * (1 - most)),
					turned(back(above.turn), unit(point)),
					most * (straight ? 1 : 1 - Math.max(0, unit(palm)[1])),
				);
			},
			[0, 0, 0],
		);
		const straight = wrists.reduce((most, wrist) => most + ((wrist.straight ? 0.95 : 0.65) - most) * Math.min(1, wrist.share[i]), 0.65);
		const clear = (turn, lower) => swung(this.rig, side, turn, lower, this.swings[side][i] ?? 0),
			reachTo = (goal) => {
				const { arm: turn, bend } = solveArm(this.rig, side, inside(goal), along, straight);
				return { arm: clear(turn, turnOf(-bend, 0, 0)), bend, plain: turn };
			};
		/** Where the hand goes with all it reaches for so far, and how much that counts. It goes straight from one to the next: two arms can be too far apart to turn one into the other. */
		let aim,
			counts = 0;
		const goals = near.map((reach) => {
			const goal = reach.goal(i, shoulder);
			// Whoever still turns to it brings the hand along with the body, not behind their back.
			const { x, z, heading } = this.motion,
				to = (Math.atan2(goal[0] - x[i], goal[2] - z[i]) * 180) / Math.PI,
				off = (frame) => Math.abs(((((to - heading[frame]) % 360) + 540) % 360) - 180);
			const faces = (1 - Math.min(1, Math.max(0, off(i) - off(Math.min(heading.length - 1, Math.max(i, Math.round((reach.from + 0.5) * RATE))))) / 90)) ** 1.5;
			// Whoever turns away from it lets go of it, not drags the arm behind.
			const mid = Math.min(heading.length - 1, Math.round(((reach.from + reach.to) / 2) * RATE)),
				leaves = i > mid ? (1 - Math.min(1, Math.max(0, (off(i) - off(mid) - 10) / 45))) ** 1.5 : 1;
			let stop = goal,
				way = unit(minus(goal, shoulder));
			const { finger } = this.rig,
				grip = reach.grip ?? (reach.tip && finger ? [side === "R" ? finger[0] : -finger[0], finger[1], finger[2]] : undefined);
			for (let step = 0; reach.tip && !grip && step < 4; step++) {
				stop = add(goal, way, -this.rig.hand);
				const { arm: turn, bend } = reachTo(stop);
				const fore = after(above.turn, after(turn, turnOf(-bend, 0, 0)));
				way = wrists.length ? turned(after(fore, hangs(fore)), [0, -1, 0]) : turned(fore, unit(hand));
			}
			// How the wrist gets turned depends on where the arm goes for it, and the other way round.
			for (let step = 0; grip && step < 6; step++) {
				const { arm: turn, bend } = reachTo(stop),
					fore = after(above.turn, after(turn, turnOf(-bend, 0, 0)));
				stop = add(stop, minus(goal, add(stop, turned(after(fore, hangs(fore)), grip))), step ? 0.7 : 1);
			}
			// Close to the body there can be two ways to hold it there: from one to the other goes over a few frames.
			if (grip) {
				const before = (reach.apart ??= [])[i - 1],
					apart = minus(stop, goal),
					moved = before ? minus(apart, before) : [0, 0, 0],
					far = size(moved);
				reach.apart[i] = before && far > WRIST_FASTEST ? add(before, moved, WRIST_FASTEST / far) : apart;
				stop = add(goal, reach.apart[i]);
			}
			// The arm swings there from wherever it was, and a little past it.
			const full = Math.min(1.2, reach.share[i]),
				share = full * faces * leaves,
				rest = counts * Math.max(0, 1 - share);
			counts = rest + share;
			aim = aim && counts ? add(stop, minus(aim, stop), rest / counts) : stop;
			return { reach, stop, full: leaves < 1 ? 0 : full };
		});
		let both = posed;
		if (aim) {
			const { plain, bend } = reachTo(aim);
			both = [between(both[0], plain, counts), between(both[1], turnOf(-bend, 0, 0), Math.min(1.05, counts))];
		}
		both = [clear(...both), both[1]];
		return {
			upper: both[0],
			finish: () => {
				if (this.swings[side].length === 0) this.needs[side][i] = elbowOut(this.rig, side, at, ...both);
				both.forEach((each, joint) =>
					anglesOf(joint ? each : after(back(bone), each)).forEach((angle, axis) => {
						(joint ? fore : arm)[axis][i] = angle;
					}),
				);
				if (wrists.length) {
					const lower = after(above.turn, after(...both)),
						hangs1 = hangs(lower),
						last = wrists.at(-1),
						off = size(minus(turned(after(lower, hangs1), [1, 0, 0]), turned(handTurn(side, last.way(i)), [1, 0, 0])));
					this.bent[side].set(i, hangs1);
					this.strain[side][i] =
						(Math.acos(Math.max(-1, Math.min(1, hangs1[4]))) * 180) / Math.PI +
						60 * off * Math.min(1, last.share[i]) +
						1000 * Math.min(...elbowOut(this.rig, side, at, ...both).map(({ left }) => left)) +
						300 * acrossBy(side, turned(both[0], forearm)) +
						1200 * Math.max(0, ...goals.filter(({ full }) => Math.abs(full - 1) < 0.06).map(({ stop }) => size(minus(wrist(...both), stop)) - 0.005));
				}
				const there = wrist(...both);
				for (const { reach, stop, full } of goals)
					if (Math.abs(full - 1) < 0.06) reach.off = Math.min(reach.off ?? Number.POSITIVE_INFINITY, size(minus(there, stop)));
			},
		};
	}

	/** How strained an arm is between two moments, but for the worst tenth of them: about the degrees its wrist is bent. */
	strainOf(side, from, to) {
		this.settleAll();
		const all = this.strain[side]
			.slice(Math.round(from * RATE), Math.round(to * RATE) + 1)
			.filter((value) => value !== undefined)
			.sort((a, b) => a - b);
		return all[Math.floor(all.length * 0.9)] ?? 0;
	}
	/** Every hand and the head where they belong. All bodies of a scene have moved by then, as one may reach for another. */
	settleAll() {
		if (this.done) return;
		this.done = true;
		const { times, joints } = this.moves();
		for (const side of ["R", "L"]) {
			// Where an elbow would be in the body it swings out, a little before and after too, so that it does not jump.
			const before = [joints[`arm${side}`], joints[`fore${side}`]].map((each) => each.map((track) => [...track]));
			times.forEach((_, i) => this.solve(side, i));
			const needs = times.map((_, i) => this.needs[side][i]);
			if (needs.some((ways) => ways && swingCost(ways[0]) > 0.5)) {
				this.swings[side] = eased(nearer(needs));
				for (const each of [this.solved, this.bent, this.girdle]) each[side].clear();
				[joints[`arm${side}`], joints[`fore${side}`]].forEach((each, joint) =>
					each.forEach((track, axis) =>
						before[joint][axis].forEach((value, i) => {
							track[i] = value;
						}),
					),
				);
				times.forEach((_, i) => this.solve(side, i));
			}
			if (!this.girdle[side].size && !this.reaches.some((reach) => reach.side === side)) continue;
			for (const joint of [`arm${side}`, `fore${side}`]) {
				let last = [...REST[joint]];
				times.forEach((_, i) => {
					last = nearestAngles([joints[joint][0][i], joints[joint][1][i], joints[joint][2][i]], last);
					last.forEach((angle, axis) => {
						joints[joint][axis][i] = angle;
					});
				});
			}
		}
		if (!this.rig.joints.Head) return;
		const looks = this.looks.map((look) => ({ ...look, share: this.share(look.from, look.to, LOOKS) }));
		times.forEach((_, i) => {
			const head = this.rig.joints.Head,
				above = head.on ? this.placed(head.on, i) : { place: [0, 0, 0], turn: turnOf(0, this.headingOn(i), 0) },
				eyes = add(this.placed("Head", i).place, [0, 0.25, 0]);
			let aside = 0,
				up = 0,
				most = 0;
			for (const { at, share, nods } of looks) {
				if (Math.abs(share[i]) < 1e-3) continue;
				const [x, y, z] = turned(back(above.turn), minus(at(i), eyes));
				// What is right behind them is on neither side: the head waits for the body to come round.
				const way = (Math.atan2(x, z) * 180) / Math.PI;
				aside += (limit(way, HEAD_ASIDE) * Math.min(1, (180 - Math.abs(way)) / 50) * 0.9 - aside) * share[i];
				// The eyes do the rest of the way down, so the face stays seen.
				up += (limit((Math.atan2(-y, Math.hypot(x, z)) * 180) / Math.PI, HEAD_UP / 0.65) * 0.65 * nods - up) * share[i];
				most = Math.max(most, Math.min(1, share[i]));
			}
			// A nod goes on while it looks; a glance aside does not.
			joints.head[0][i] = limit(joints.head[0][i] + up, 48);
			joints.head[1][i] = limit(joints.head[1][i] * (1 - 0.8 * most) + aside, 76);
		});
		const turnsTo = (time) => joints.head[1][Math.max(0, Math.min(times.length - 1, Math.round(time * RATE)))];
		this.glances = this.looks
			.filter(({ from, to }) => to - from > 0.3)
			.map(({ from }) => ({ time: from, by: turnsTo(from + 0.4) - turnsTo(from - 0.1) }))
			.filter(({ by }) => Math.abs(by) > 8)
			.sort((a, b) => a.time - b.time);
		const { dip, quick } = dips(times.map((_, i) => this.headingOn(i) + joints.chest[1][i] + joints.head[1][i]));
		dip.forEach((by, i) => {
			joints.head[0][i] += this.alive * by;
		});
		this.quick = quick;
	}

	/** `pixels`: canvas pixels in one unit. */
	keyframes(pixels, where) {
		this.settleAll();
		const { times, joints: moved, heading: way, up, x: across, z: near, eased } = this.moves(),
			places = across.map((x, i) => (where ? inThere(where, [x, 0, near[i]]) : [x, 0, near[i]]));
		const heading = where ? way.map((value) => value + where.turned) : way,
			[x, z] = [0, 2].map((axis) => places.map((place) => place[axis]));
		for (const path of new Set(this.aims.map((aim) => aim.path)))
			eased.set(
				path,
				times.map((_, i) => this.aimedAt(path, i)),
			);
		const keys = [];
		// A freeze is kept as it is: its first frame, its last one, and the one after, on which everything goes on.
		const kept = this.frozen.flatMap(({ at, frames }) => [at, at + frames, at + frames + 1]).filter((i) => i > 0 && i < times.length - 1);
		const write = (path, moving, off) => {
			// What is worked out after the body has moved (where the head looks, how a hand is turned) stands still too.
			const values = this.frozen.length ? this.still([...moving]) : moving;
			for (const i of kept.length ? [...new Set([...thin(values, off), ...kept])].sort((a, b) => a - b) : thin(values, off))
				keys.push({ path, time: Math.round(times[i] * 1e4) / 1e4, value: Math.round(values[i] * 1000) / 1000, easing: "linear" });
		};
		for (const joint of Object.keys(JOINT_KEYS))
			AXES.forEach((axis, i) => {
				const values = moved[joint][i];
				if (Math.max(...values) - Math.min(...values) > 0.15 || Math.abs(values[0]) > 0.15) write(`part.${JOINT_KEYS[joint]}.rotation${axis}`, values, 0.65);
			});
		write("rotationY", heading, 0.4);
		write(
			"transform.positionY",
			up.map((value) => -value * pixels),
			0.8,
		);
		if (this.places.length || this.alive || this.off)
			for (const [axis, values] of [
				["X", x],
				["Z", z],
			])
				write(
					`transform.position${axis}`,
					values.map((value) => value * pixels),
					1.2,
				);
		for (const side of ["R", "L"])
			if (this.girdle[side].size) {
				const angles = times.map((_, i) => anglesOf(this.girdle[side].get(i) ?? LEVEL));
				for (const axis of [1, 2]) {
					const values = angles.map((each) => each[axis]);
					if (Math.max(...values.map(Math.abs)) > 0.15) write(`part.Shoulder${side}.rotation${AXES[axis]}`, values, 0.5);
				}
			}
		// The skin before the wrist goes along with a hand that is turned over.
		for (const side of this.rig.twists ?? []) {
			let last = 0;
			const values = times.map((_, i) => TWISTS * (last = twistOf(this.handOn(side, i), last)));
			if (Math.max(...values.map(Math.abs)) > 0.15) write(`part.Twist${side}.rotationY`, values, 0.8);
		}
		for (const side of ["R", "L"])
			if (this.bent[side].size) {
				let last = [0, 0, 0];
				const angles = times.map((_, i) => (last = nearestAngles(anglesOf(this.handOn(side, i)), last)));
				AXES.forEach((axis, i) =>
					write(
						`part.Hand${side}.rotation${axis}`,
						angles.map((each) => each[i]),
						0.65,
					),
				);
				eased.delete(`part.Hand${side}.rotationY`);
			}
		for (const [path, values] of eased) write(path, values, 0.4);
		for (const [path, list] of this.shown) {
			const sorted = [...list].sort((a, b) => a.time - b.time).filter(({ time }) => time < this.length);
			// Of several at one moment, the last one said counts.
			sorted
				.filter(({ time }, i) => sorted[i + 1]?.time !== time)
				.forEach(({ time, value }) => keys.push({ path, time: Math.round(time * 1e4) / 1e4, value: value, interpolation: "hold" }));
		}
		return keys;
	}
}
