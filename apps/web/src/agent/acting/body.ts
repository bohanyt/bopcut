// How a blocky character moves: gestures set the poses its joints go for, and every joint follows like a spring with
// its own weight, so nothing starts or stops dead, forearms drag behind and a turn begins with the head. The result is
// ordinary keyframes of the clip (`part.<name>.*`, its place and turn), thinned to what a straight line cannot say.
// A hand can also reach for something in the scene, and the head look at it: solved on every frame, after the body has
// moved, so the hand stays there while the character leans, and the arm swings past and settles as the rest does.
import type { AgentKeyframe } from "../elements";
import { dips, enliven, RATE, spring } from "./alive";
import { add, after, anglesOf, back, between, BLOCKY_RIG, minus, nearestAngles, type Placed, type Rig, type RigJoint, type Side, size, solveArm, turned, turnOf, unit, type Vec3 } from "./rig";

export { RATE };
type Angles = readonly [number, number, number];
/** Joints by a short name: upper arms, forearms, thighs, shins, chest, body, head; r and l are the character's own right and left. */
const JOINTS = { armR: "ArmR", armL: "ArmL", foreR: "ForearmR", foreL: "ForearmL", legR: "LegR", legL: "LegL", shinR: "ShinR", shinL: "ShinL", chest: "Chest", body: "Body", head: "Head" } as const;
type Joint = keyof typeof JOINTS;
/** Degrees about x (below 0: an arm or leg comes forward), y (turn) and z (below 0: the right arm opens). Shins bend back above 0. */
export type Pose = Partial<Record<Joint, Angles>>;
const AXES = ["X", "Y", "Z"] as const;

export const REST: Required<Pose> = {
	armR: [3, 0, -5], armL: [3, 0, 5], foreR: [-14, 0, 0], foreL: [-14, 0, 0], legR: [0, 0, -2], legL: [0, 0, 2], shinR: [0, 0, 0], shinL: [0, 0, 0], chest: [0, 0, 0], body: [0, 0, 0], head: [0, 0, 0],
};
/** An arm that carries something. */
export const CARRY: Pose = { armR: [-8, 0, -5], foreR: [-62, 0, 0] };
export const SIT: Pose = { legR: [-84, 0, -5], legL: [-84, 0, 5], shinR: [82, 0, 0], shinL: [82, 0, 0], armR: [-20, 0, -6], armL: [-20, 0, 6], foreR: [-48, 0, 0], foreL: [-48, 0, 0] };

/** Each joint's spring: swings a second, how fast it calms (1: no overshoot), and how many frames ahead it aims. */
const SPRINGS: Record<Joint, readonly [number, number, number]> = {
	armR: [4.6, 0.58, 2], armL: [4.6, 0.58, 2], foreR: [4, 0.48, 1], foreL: [4, 0.48, 1], head: [7, 0.66, 2], body: [3.4, 0.7, 2], chest: [4, 0.6, 2],
	legR: [7.5, 0.8, 1], legL: [7.5, 0.8, 1], shinR: [7.5, 0.76, 1], shinL: [7.5, 0.76, 1],
};
/** Half a blocky leg, in units. */
const HALF_LEG = 0.375;

/** The frames to keep, so that straight lines between them stay within `off` of every value. */
export function thin(values: readonly number[], off: number): number[] {
	const keep = new Set([0, values.length - 1]), open: [number, number][] = [[0, values.length - 1]];
	for (let span = open.pop(); span; span = open.pop()) {
		const [from, to] = span;
		let worst = off, at = -1;
		for (let i = from + 1; i < to; i++) {
			const apart = Math.abs(values[i] - (values[from] + ((values[to] - values[from]) * (i - from)) / (to - from)));
			if (apart > worst) { worst = apart; at = i; }
		}
		if (at >= 0) { keep.add(at); open.push([from, at], [at, to]); }
	}
	return [...keep].sort((a, b) => a - b);
}

type Step = { time: number; value: number };
/** A hand that goes to a place in the scene and stays there. `goal`: where, at a frame, for its wrist or, with `tip`, for the end of the hand. */
export type Reach = { side: Side; from: number; to: number; goal: (frame: number, shoulder: Vec3) => Vec3; tip?: boolean; /** It stops there, instead of swinging past. */ calm?: boolean; /** How near it came, in units. */ off?: number };
type Look = { from: number; to: number; at: (frame: number) => Vec3; /** How much of the way up or down the head goes; the eyes do the rest. */ nods: number };
/** Every value on every frame. */
type Motion = { times: number[]; joints: Record<Joint, number[][]>; heading: number[]; up: number[]; x: number[]; z: number[]; eased: Map<string, number[]> };
const REACHES = [2.1, 0.68, 4] as const, REACHES_CALMLY = [4.4, 0.92, 3] as const, LOOKS = [6, 0.72, 2] as const;
/** How far a head turns aside and up or down, in degrees. */
const HEAD_ASIDE = 68, HEAD_UP = 34;
const NAMED = Object.fromEntries(Object.entries(JOINTS).map(([joint, name]) => [name, joint])) as Partial<Record<RigJoint, Joint>>;
const limit = (value: number, most: number) => Math.max(-most, Math.min(most, value));
/** A walk or a run between two times. */
type Stride = { from: number; to: number; run: boolean };

export class Body {
	private readonly goals = new Map<string, Step[]>();
	private readonly strides: Stride[] = [];
	private readonly hops: { at: number; height: number; length: number }[] = [];
	private readonly turns: Step[];
	private readonly places: { from: number; to: number; x: number; z: number }[] = [];
	private readonly shown = new Map<string, { time: number; value: number | boolean }[]>();
	/** What is added to the pose: a lean goes on while the hands and the head do something else. */
	private readonly added = new Map<string, Step[][]>();
	private readonly eased = new Map<string, Step[]>();
	private readonly reaches: (Reach & { share?: number[] })[] = [];
	private readonly looks: Look[] = [];
	private readonly solved = { R: new Set<number>(), L: new Set<number>() };
	private motion?: Motion;
	private done = false;
	readonly rig: Rig;
	private readonly halfLeg: number;
	/** How much of it moves without being asked: see alive.ts. */
	readonly alive: number;
	/** When the head turns quickly, in seconds. */
	quick: number[] = [];
	/** When the head sets off to look at something, and how far it turns (degrees; above 0 to its left). */
	glances: { time: number; by: number }[] = [];
	/** What the character goes back to after a gesture. */
	private base: Required<Pose>;
	x: number; z: number;
	turned: number;

	/** `seed` keeps characters side by side from moving in step. */
	constructor(readonly length: number, readonly start: { x: number; z: number; turned: number }, base: Pose, private readonly seed: number, { rig = BLOCKY_RIG, halfLeg = HALF_LEG, alive = 1 }: { rig?: Rig; /** In units. */ halfLeg?: number; /** 0 to 2. */ alive?: number } = {}) {
		this.alive = alive;
		this.rig = rig;
		this.halfLeg = halfLeg;
		this.base = { ...REST, ...base };
		({ x: this.x, z: this.z, turned: this.turned } = start);
		this.turns = [{ time: 0, value: start.turned }];
		this.pose(0, this.base);
	}

	/** Goes for this pose from `time` on. */
	pose(time: number, pose: Pose): void {
		for (const [joint, angles] of Object.entries(pose) as [Joint, Angles][]) AXES.forEach((axis, i) => {
			const key = `${joint}.${axis}`, list = this.goals.get(key) ?? [];
			list.push({ time: Math.max(0, time), value: angles[i] });
			this.goals.set(key, list);
		});
	}
	/** Goes for the pose and stays in it: later gestures end there. */
	settle(time: number, pose: Pose): void {
		this.base = { ...this.base, ...pose };
		this.pose(time, pose);
	}
	/** Back to what the character does otherwise, all of it or these joints. */
	back(time: number, ...joints: Joint[]): void {
		this.pose(time, joints.length ? Object.fromEntries(joints.map((joint) => [joint, this.base[joint]])) : this.base);
	}
	/** Adds these poses to whatever the joints do, each from its time on. Several go on at once. */
	lean(poses: readonly (readonly [number, Pose])[]): void {
		for (const joint of Object.keys(JOINTS) as Joint[]) AXES.forEach((axis, i) => {
			if (!poses.some(([, pose]) => pose[joint]?.[i])) return;
			const key = `${joint}.${axis}`, steps = [{ time: 0, value: 0 }, ...poses.map(([time, pose]) => ({ time: Math.max(0, time), value: pose[joint]?.[i] ?? 0 }))];
			this.added.set(key, [...(this.added.get(key) ?? []), steps]);
		});
	}
	reach(reach: Reach): Reach { this.reaches.push(reach); return reach; }
	/** When a hand taps with its finger. */
	get points(): { side: Side; from: number; to: number }[] { return this.reaches.filter(({ tip }) => tip).map(({ side, from, to }) => ({ side, from, to })); }
	/** Whether the right hand is held out at a time. */
	reachesOut(time: number): boolean { return this.reaches.some(({ side, from, to, calm }) => side === "R" && !calm && from < time - 0.2 && to > time); }
	look(from: number, to: number, at: (frame: number) => Vec3, nods = 1): void { this.looks.push({ from, to, at, nods }); }
	looksAt(from: number, to: number): boolean { return this.looks.some((look) => look.from < to && look.to > from); }
	/** A setting that goes softly from value to value. */
	ease(path: string, time: number, value: number): void {
		const list = this.eased.get(path) ?? [{ time: 0, value: 0 }];
		list.push({ time: Math.max(0, time), value });
		this.eased.set(path, list);
	}
	hop(at: number, height: number, length: number): void { this.hops.push({ at, height, length }); }
	/** Turns to face `heading` (0: the camera, 90: the picture's right), the short way. */
	turn(time: number, heading: number): void {
		const short = ((((heading - this.turned) % 360) + 540) % 360) - 180;
		this.turned += short;
		this.turns.push({ time, value: this.turned });
	}
	go(from: number, to: number, x: number, z: number, run: boolean): void {
		this.strides.push({ from, to, run });
		this.places.push({ from, to, x, z });
		this.x = x;
		this.z = z;
	}
	/** A setting that jumps from value to value: a part shown, a mouth opened. */
	set(path: string, time: number, value: number | boolean): void {
		const list = this.shown.get(path) ?? [];
		list.push({ time: Math.max(0, time), value });
		this.shown.set(path, list);
	}

	/** From when to when a part is brought forward, such as an open mouth. */
	shows(path: string): { from: number; to: number }[] {
		const steps = [...(this.shown.get(path) ?? [])].sort((a, b) => a.time - b.time), out: { from: number; to: number }[] = [];
		for (const { time, value } of steps) { const last = out.at(-1); if (value && last?.to !== Number.POSITIVE_INFINITY) out.push({ from: time, to: Number.POSITIVE_INFINITY }); else if (!value && last?.to === Number.POSITIVE_INFINITY) last.to = time; }
		return out;
	}
	/** Where the character stands at a time. */
	placeAt(time: number): { x: number; z: number } {
		let at = { x: this.start.x, z: this.start.z };
		for (const { from, to, x, z } of this.places) {
			if (time <= from) break;
			const share = Math.min(1, (time - from) / Math.max(1e-6, to - from));
			at = { x: at.x + (x - at.x) * share, z: at.z + (z - at.z) * share };
		}
		return at;
	}
	headingAt(time: number): number {
		return this.turns.reduce((value, step) => (step.time <= time + 0.05 ? step.value : value), this.turns[0].value);
	}

	/** The value of each frame when it jumps from step to step. */
	private held(steps: readonly Step[], times: readonly number[]): number[] {
		const sorted = [...steps].sort((a, b) => a.time - b.time);
		let next = 0, value = sorted[0]?.value ?? 0;
		return times.map((time) => { while (next < sorted.length && sorted[next].time <= time + 1e-6) value = sorted[next++].value; return value; });
	}

	/** The body on every frame, before any hand reaches for something. */
	private moves(): Motion {
		if (this.motion) return this.motion;
		const { halfLeg } = this, frames = Math.max(2, Math.round(this.length * RATE) + 1), times = Array.from({ length: frames }, (_, i) => i / RATE), held = (steps: readonly Step[]) => this.held(steps, times);
		const extra = (key: string) => this.added.get(key)?.map(held).reduce((sum, values) => sum.map((value, i) => value + values[i]));
		const goal = {} as Record<Joint, number[][]>;
		for (const joint of Object.keys(JOINTS) as Joint[]) goal[joint] = AXES.map((axis) => held(this.goals.get(`${joint}.${axis}`) ?? []));
		const up = times.map(() => 0);
		for (const { from, to, run } of this.strides) {
			const step = run ? 0.36 : 0.56, [thigh, knee, arm] = run ? [46, 64, 50] : [28, 34, 26];
			times.forEach((time, i) => {
				if (time < from || time > to) return;
				const share = Math.min(1, (time - from) / 0.09, (to - time) / 0.12), phase = (2 * Math.PI * (time - from)) / step, swing = Math.sin(phase);
				for (const [side, sign] of [["R", 1], ["L", -1]] as const) {
					goal[`leg${side}`][0][i] = -sign * swing * thigh * share;
					goal[`shin${side}`][0][i] = Math.max(4, knee * Math.max(0, Math.cos(phase) * sign)) * share;
					// An arm that carries or holds a pose stays as it is.
					if (this.base[`arm${side}`][0] < -30 || this.base[`fore${side}`][0] < -30) continue;
					goal[`arm${side}`][0][i] = sign * swing * arm * share;
					goal[`fore${side}`][0][i] = (run ? -88 : -26) * share;
				}
				goal.chest[0][i] += (run ? 15 : 4) * share;
				goal.chest[1][i] -= swing * 9 * share;
				goal.head[0][i] -= (run ? 9 : 2) * share;
				up[i] += Math.abs(Math.cos(phase)) * (run ? 0.09 : 0.045) * share;
			});
		}
		const { alive } = this, sits = (i: number) => goal.legR[0][i] < -50, walks = times.map((time) => this.strides.some(({ from, to }) => time > from - 0.1 && time < to + 0.1));
		times.forEach((time, i) => {
			const breath = alive * Math.sin(2 * Math.PI * 0.27 * time + this.seed);
			goal.chest[0][i] += 1.8 * breath;
			goal.head[0][i] -= 1.4 * breath;
			goal.armR[2][i] -= 2 * breath;
			goal.armL[2][i] += 2 * breath;
		});
		// Whoever turns takes two small steps, the foot on that side first.
		this.turns.forEach(({ time: start, value }, n) => {
			const by = value - (this.turns[n - 1]?.value ?? value);
			if (Math.abs(by) > 18) (by > 0 ? ["L", "R"] as const : ["R", "L"] as const).forEach((side, order) => times.forEach((time, i) => {
				const share = (time - start - 0.17 * order) / 0.2;
				if (share <= 0 || share >= 1 || walks[i] || sits(i)) return;
				goal[`leg${side}`][0][i] -= 18 * Math.sin(Math.PI * share);
				goal[`shin${side}`][0][i] += 36 * Math.sin(Math.PI * share);
			}));
		});
		const moved = Object.fromEntries((Object.keys(JOINTS) as Joint[]).map((joint) => [joint, goal[joint].map((values, axis) => {
			const more = extra(`${joint}.${AXES[axis]}`);
			return spring(more ? values.map((value, i) => value + more[i]) : values, SPRINGS[joint]);
		})])) as Record<Joint, number[][]>;
		for (const side of ["R", "L"] as const) {
			// The forearm trails the upper arm's speed; elbows and knees do not bend the wrong way.
			const upper = moved[`arm${side}`][0], more = extra(`fore${side}.X`);
			const dragged = goal[`fore${side}`][0].map((value, i) => value + (more?.[i] ?? 0) - Math.max(-26, Math.min(26, (upper[i] - upper[Math.max(0, i - 1)]) * RATE * 0.045)));
			moved[`fore${side}`][0] = spring(dragged, SPRINGS[`fore${side}`]).map((value) => Math.min(3, Math.max(-128, value)));
			moved[`shin${side}`][0] = moved[`shin${side}`][0].map((value) => Math.max(-2, value));
		}
		// The head turns first, the rest follows.
		const wanted = held(this.turns), heading = spring(wanted, [3.3, 0.74, 1]);
		times.forEach((_, i) => {
			const ahead = Math.max(-50, Math.min(50, (wanted[Math.min(frames - 1, i + 2)] - heading[i]) * 0.75));
			moved.head[1][i] += ahead;
			moved.chest[1][i] += ahead * 0.18;
		});
		const soft = (on: (i: number) => boolean) => spring(times.map((_, i) => (on(i) ? 1 : 0)), [2, 1, 3]), hand = (side: Side) => {
			const [arm, fore] = [goal[`arm${side}`], goal[`fore${side}`]], elbow = this.rig.joints[`Forearm${side}`]?.at ?? [0, 0, 0], wrist = this.rig.joints[`Hand${side}`]?.at ?? [0, 0, 0];
			return times.map((_, i) => turned(turnOf(arm[0][i], arm[1][i], arm[2][i]), add(elbow, turned(turnOf(fore[0][i], fore[1][i], fore[2][i]), wrist))));
		};
		const aside = alive ? enliven({ joints: moved, heading, hands: { R: hand("R"), L: hand("L") }, still: soft((i) => !walks[i]), stands: soft((i) => !sits(i)), hips: 2 * halfLeg, seed: this.seed, strength: alive }) : times.map(() => 0);
		for (const { at, height, length } of this.hops) times.forEach((time, i) => {
			const share = (time - at) / length;
			if (share >= 0 && share <= 1) up[i] += 4 * height * share * (1 - share);
		});
		// Bent knees lower the hips, so the feet stay on the floor.
		const radians = (degrees: number) => (degrees * Math.PI) / 180;
		times.forEach((_, i) => {
			const reach = (["R", "L"] as const).map((side) => { const thigh = radians(moved[`leg${side}`][0][i]); return halfLeg * (Math.cos(thigh) + Math.cos(thigh + radians(moved[`shin${side}`][0][i]))); });
			up[i] -= 2 * halfLeg - Math.max(...reach);
		});
		const along = (axis: "x" | "z") => (this.places.length ? spring(times.map((time) => this.placeAt(time)[axis]), [6, 0.95, 2]) : times.map(() => this.start[axis]));
		this.motion = {
			times, joints: moved, heading, up, x: along("x").map((x, i) => x + aside[i] * Math.cos(radians(heading[i]))), z: along("z").map((z, i) => z - aside[i] * Math.sin(radians(heading[i]))),
			eased: new Map([...this.eased].map(([path, steps]) => [path, spring(held(steps), [3.6, 0.8, 1])])),
		};
		return this.motion;
	}

	/** Where a joint is at a frame, its hand already where it reaches. A joint it has not is where it would be. */
	placed(joint: RigJoint, frame: number): Placed {
		const { joints, heading, up, x, z } = this.moves(), i = Math.max(0, Math.min(heading.length - 1, frame)), own = this.rig.joints[joint];
		const above: Placed = own?.on ? this.placed(own.on, i) : { place: [x[i], up[i], z[i]], turn: turnOf(0, heading[i], 0) }, place = add(above.place, turned(above.turn, own?.at ?? BLOCKY_RIG.joints[joint]!.at));
		const mine = NAMED[joint];
		if (!own || !mine) return { place, turn: above.turn };
		if (joint !== "Body" && joint !== "Chest" && joint !== "Head") this.solve(joint.endsWith("R") ? "R" : "L", i);
		return { place, turn: after(above.turn, turnOf(joints[mine][0][i], joints[mine][1][i], joints[mine][2][i])) };
	}
	/** A place seen from a joint that is turned with the character, such as a thing in its hand. */
	from(joint: RigJoint, at: Vec3, frame: number): Vec3 { const { place, turn } = this.placed(joint, frame); return add(place, turned(turn, at)); }
	easedAt(path: string, frame: number): number { const values = this.moves().eased.get(path); return values ? values[Math.max(0, Math.min(values.length - 1, frame))] : 0; }
	headingOn(frame: number): number { const { heading } = this.moves(); return heading[Math.max(0, Math.min(heading.length - 1, frame))]; }

	private share(from: number, to: number, springs: readonly [number, number, number]): number[] {
		// A hand is quick to get there, and in no hurry to leave.
		return spring(this.moves().times.map((time) => (time < from && from > 0.05 ? 0 : 1 - Math.min(1, Math.max(0, (time - to) / 0.18)))), springs);
	}
	/** Turns an arm to what it reaches for. What it reaches for may hang on another arm, which is solved first; two that wait for each other see the pose. */
	private solve(side: Side, i: number): void {
		if (this.solved[side].has(i)) return;
		this.solved[side].add(i);
		const { joints } = this.moves(), own = this.rig.joints[`Arm${side}`], arm = joints[`arm${side}`], fore = joints[`fore${side}`];
		const near = this.reaches.filter((reach) => reach.side === side && (reach.share ??= this.share(reach.from, reach.to, reach.calm ? REACHES_CALMLY : REACHES))[i] > 1e-3);
		if (!own || !near.length) return;
		const above: Placed = own.on ? this.placed(own.on, i) : { place: [this.motion!.x[i], this.motion!.up[i], this.motion!.z[i]], turn: turnOf(0, this.motion!.heading[i], 0) };
		const shoulder = add(above.place, turned(above.turn, own.at)), inside = (at: Vec3) => turned(back(above.turn), minus(at, shoulder));
		const forearm = this.rig.joints[`Forearm${side}`]?.at ?? [0, 0, 0], hand = this.rig.joints[`Hand${side}`]?.at ?? [0, -0.1, 0];
		const wrist = (upper: readonly number[], lower: readonly number[]) => add(shoulder, turned(above.turn, turned(upper, add(forearm, turned(lower, hand)))));
		let both = [turnOf(arm[0][i], arm[1][i], arm[2][i]), turnOf(fore[0][i], fore[1][i], fore[2][i])] as const;
		const goals = near.map((reach) => {
			const goal = reach.goal(i, shoulder);
			let stop = goal, way = unit(minus(goal, shoulder));
			for (let step = 0; reach.tip && step < 4; step++) {
				stop = add(goal, way, -this.rig.hand);
				const { arm: turn, bend } = solveArm(this.rig, side, inside(stop));
				way = turned(above.turn, turned(after(turn, turnOf(-bend, 0, 0)), unit(hand)));
			}
			// The arm swings there from wherever it was, and a little past it.
			const share = Math.min(1.2, reach.share![i]), { arm: turn, bend } = solveArm(this.rig, side, inside(stop));
			both = [between(both[0], turn, share), between(both[1], turnOf(-bend, 0, 0), Math.min(1.05, share))];
			return { reach, stop, share };
		});
		both.forEach((each, joint) => anglesOf(each).forEach((angle, axis) => { (joint ? fore : arm)[axis][i] = angle; }));
		const there = wrist(...both);
		for (const { reach, stop, share } of goals) if (Math.abs(share - 1) < 0.06) reach.off = Math.min(reach.off ?? Number.POSITIVE_INFINITY, size(minus(there, stop)));
	}

	/** Every hand and the head where they belong. All bodies of a scene have moved by then, as one may reach for another. */
	settleAll(): void {
		if (this.done) return;
		this.done = true;
		const { times, joints } = this.moves();
		for (const side of ["R", "L"] as const) {
			times.forEach((_, i) => this.solve(side, i));
			if (!this.reaches.some((reach) => reach.side === side)) continue;
			for (const joint of [`arm${side}`, `fore${side}`] as const) {
				let last: Vec3 = [...REST[joint]];
				times.forEach((_, i) => { last = nearestAngles([joints[joint][0][i], joints[joint][1][i], joints[joint][2][i]], last); last.forEach((angle, axis) => { joints[joint][axis][i] = angle; }); });
			}
		}
		if (!this.rig.joints.Head) return;
		const looks = this.looks.map((look) => ({ ...look, share: this.share(look.from, look.to, LOOKS) }));
		times.forEach((_, i) => {
			const head = this.rig.joints.Head!, above = head.on ? this.placed(head.on, i) : { place: [0, 0, 0] as Vec3, turn: turnOf(0, this.headingOn(i), 0) }, eyes = add(this.placed("Head", i).place, [0, 0.25, 0]);
			let aside = 0, up = 0, most = 0;
			for (const { at, share, nods } of looks) {
				if (Math.abs(share[i]) < 1e-3) continue;
				const [x, y, z] = turned(back(above.turn), minus(at(i), eyes));
				aside += (limit((Math.atan2(x, z) * 180) / Math.PI, HEAD_ASIDE) * 0.9 - aside) * share[i];
				// The eyes do the rest of the way down, so the face stays seen.
				up += (limit((Math.atan2(-y, Math.hypot(x, z)) * 180) / Math.PI, HEAD_UP / 0.65) * 0.65 * nods - up) * share[i];
				most = Math.max(most, Math.min(1, share[i]));
			}
			// A nod goes on while it looks; a glance aside does not.
			joints.head[0][i] = limit(joints.head[0][i] + up, 48);
			joints.head[1][i] = limit(joints.head[1][i] * (1 - 0.8 * most) + aside, 76);
		});
		const turnsTo = (time: number) => joints.head[1][Math.max(0, Math.min(times.length - 1, Math.round(time * RATE)))];
		this.glances = this.looks.filter(({ from, to }) => to - from > 0.3).map(({ from }) => ({ time: from, by: turnsTo(from + 0.4) - turnsTo(from - 0.1) })).filter(({ by }) => Math.abs(by) > 8).sort((a, b) => a.time - b.time);
		const { dip, quick } = dips(times.map((_, i) => this.headingOn(i) + joints.chest[1][i] + joints.head[1][i]));
		dip.forEach((by, i) => { joints.head[0][i] += this.alive * by; });
		this.quick = quick;
	}

	/** `pixels`: canvas pixels in one unit. */
	keyframes(pixels: number): AgentKeyframe[] {
		this.settleAll();
		const { times, joints: moved, heading, up, x, z, eased } = this.moves();
		const keys: AgentKeyframe[] = [];
		const write = (path: string, values: readonly number[], off: number) => {
			for (const i of thin(values, off)) keys.push({ path, time: Math.round(times[i] * 1e4) / 1e4, value: Math.round(values[i] * 1000) / 1000, easing: "linear" });
		};
		for (const joint of Object.keys(JOINTS) as Joint[]) AXES.forEach((axis, i) => {
			const values = moved[joint][i];
			if (Math.max(...values) - Math.min(...values) > 0.15 || Math.abs(values[0]) > 0.15) write(`part.${JOINTS[joint]}.rotation${axis}`, values, 0.65);
		});
		write("rotationY", heading, 0.4);
		write("transform.positionY", up.map((value) => -value * pixels), 0.8);
		if (this.places.length || this.alive) for (const [axis, values] of [["X", x], ["Z", z]] as const) write(`transform.position${axis}`, values.map((value) => value * pixels), 1.2);
		for (const [path, values] of eased) write(path, values, 0.4);
		for (const [path, list] of this.shown) {
			const sorted = [...list].sort((a, b) => a.time - b.time).filter(({ time }) => time < this.length);
			// Of several at one moment, the last one said counts.
			sorted.filter(({ time }, i) => sorted[i + 1]?.time !== time).forEach(({ time, value }) => keys.push({ path, time: Math.round(time * 1e4) / 1e4, value: value as number, interpolation: "hold" }));
		}
		return keys;
	}
}
