// How a blocky character moves: gestures set the poses its joints go for, and every joint follows like a spring with
// its own weight, so nothing starts or stops dead, forearms drag behind and a turn begins with the head. The result is
// ordinary keyframes of the clip (`part.<name>.*`, its place and turn), thinned to what a straight line cannot say.
import type { AgentKeyframe } from "../elements";

export const RATE = 30;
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

function spring(goals: readonly number[], [swings, calm, ahead]: readonly [number, number, number]): number[] {
	const speed = 2 * Math.PI * swings, steps = 4, dt = 1 / RATE / steps, out = [goals[0]];
	let value = goals[0], moving = 0;
	for (let i = 1; i < goals.length; i++) {
		const goal = goals[Math.min(goals.length - 1, i + ahead)];
		for (let step = 0; step < steps; step++) {
			moving += (speed * speed * (goal - value) - 2 * calm * speed * moving) * dt;
			value += moving * dt;
		}
		out.push(value);
	}
	return out;
}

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
/** A walk or a run between two times. */
type Stride = { from: number; to: number; run: boolean };

export class Body {
	private readonly goals = new Map<string, Step[]>();
	private readonly strides: Stride[] = [];
	private readonly hops: { at: number; height: number; length: number }[] = [];
	private readonly turns: Step[];
	private readonly places: { from: number; to: number; x: number; z: number }[] = [];
	private readonly shown = new Map<string, { time: number; value: number | boolean }[]>();
	/** What the character goes back to after a gesture. */
	private base: Required<Pose>;
	x: number; z: number;
	turned: number;

	/** `seed` keeps characters side by side from breathing in step. */
	constructor(readonly length: number, readonly start: { x: number; z: number; turned: number }, base: Pose, private readonly seed: number) {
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

	/** `pixels`: canvas pixels in one unit. `halfLeg`: of whoever it is, in units. */
	keyframes(pixels: number, halfLeg = HALF_LEG): AgentKeyframe[] {
		const frames = Math.max(2, Math.round(this.length * RATE) + 1), times = Array.from({ length: frames }, (_, i) => i / RATE);
		const held = (steps: readonly Step[]) => {
			const sorted = [...steps].sort((a, b) => a.time - b.time);
			let next = 0, value = sorted[0]?.value ?? 0;
			return times.map((time) => { while (next < sorted.length && sorted[next].time <= time + 1e-6) value = sorted[next++].value; return value; });
		};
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
		// Breathing, the weight going from leg to leg, and a head that is never quite still: seen most while nothing is said.
		times.forEach((time, i) => {
			const breath = Math.sin(2 * Math.PI * 0.27 * time + this.seed), sway = Math.sin(2 * Math.PI * 0.13 * time + this.seed * 2.1), look = Math.sin(2 * Math.PI * 0.21 * time + this.seed * 3.3);
			goal.chest[0][i] += 1.8 * breath;
			goal.head[0][i] -= 1.4 * breath;
			goal.head[1][i] += 3.5 * look;
			goal.body[2][i] += 1.6 * sway;
			goal.head[2][i] -= 1.8 * sway;
			goal.armR[2][i] -= 2 * breath;
			goal.armL[2][i] += 2 * breath;
		});
		const moved = Object.fromEntries((Object.keys(JOINTS) as Joint[]).map((joint) => [joint, goal[joint].map((values) => spring(values, SPRINGS[joint]))])) as Record<Joint, number[][]>;
		for (const side of ["R", "L"] as const) {
			// The forearm trails the upper arm's speed; elbows and knees do not bend the wrong way.
			const upper = moved[`arm${side}`][0];
			const dragged = goal[`fore${side}`][0].map((value, i) => value - Math.max(-26, Math.min(26, (upper[i] - upper[Math.max(0, i - 1)]) * RATE * 0.045)));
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

		const keys: AgentKeyframe[] = [];
		const write = (path: string, values: readonly number[], off: number) => {
			for (const i of thin(values, off)) keys.push({ path, time: Math.round(times[i] * 1e4) / 1e4, value: Math.round(values[i] * 1000) / 1000, easing: "linear" });
		};
		for (const joint of Object.keys(JOINTS) as Joint[]) AXES.forEach((axis, i) => {
			const values = moved[joint][i];
			if (Math.max(...values) - Math.min(...values) > 0.15 || Math.abs(values[0]) > 0.15) write(`part.${JOINTS[joint]}.rotation${axis}`, values, 0.45);
		});
		write("rotationY", heading, 0.4);
		write("transform.positionY", up.map((value) => -value * pixels), 0.8);
		if (this.places.length) for (const axis of ["x", "z"] as const) write(`transform.position${axis.toUpperCase()}`, spring(times.map((time) => this.placeAt(time)[axis] * pixels), [6, 0.95, 2]), 0.8);
		for (const [path, list] of this.shown) {
			const sorted = [...list].sort((a, b) => a.time - b.time).filter(({ time }) => time < this.length);
			// Of several at one moment, the last one said counts.
			sorted.filter(({ time }, i) => sorted[i + 1]?.time !== time).forEach(({ time, value }) => keys.push({ path, time: Math.round(time * 1e4) / 1e4, value: value as number, interpolation: "hold" }));
		}
		return keys;
	}
}
