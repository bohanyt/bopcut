// How a blocky character moves: gestures set the poses its joints go for, and every joint follows like a spring with
// its own weight, so nothing starts or stops dead, forearms drag behind and a turn begins with the head. The result is
// ordinary keyframes of the clip (`part.<name>.*`, its place and turn), thinned to what a straight line cannot say.
// A hand can also reach for something in the scene, and the head look at it: solved on every frame, after the body has
// moved, so the hand stays there while the character leans, and the arm swings past and settles as the rest does.
import type { AgentKeyframe } from "../elements";
import { dips, enliven, RATE, spring } from "./alive";
import type { Skull } from "@/model3d/own-character";
import { hipsFor, type Legs, legsOf, planFeet, solveLeg } from "./feet";
import { acrossBy, add, after, anglesOf, back, between, BLOCKY_RIG, elbowOut, handTurn, type HandWay, inThere, LEVEL, minus, nearestAngles, type Placed, type Rig, type RigJoint, shoulderFor, type Side, size, solveArm, swingCost, swung, type Swing, type Turn, turned, turnOf, twistOf, unit, type Vec3, type Where, wristOf } from "./rig";

export { RATE };
type Angles = readonly [number, number, number];
/** Joints by a short name: upper arms, forearms, thighs, shins, chest, body, head; r and l are the character's own right and left. */
export const JOINT_KEYS = { armR: "ArmR", armL: "ArmL", foreR: "ForearmR", foreL: "ForearmL", legR: "LegR", legL: "LegL", shinR: "ShinR", shinL: "ShinL", chest: "Chest", body: "Body", head: "Head" } as const;
export type Joint = keyof typeof JOINT_KEYS;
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
/** A hand that goes to a place in the scene and stays there. `goal`: where, at a frame, for its wrist, with `tip` for the end of the hand, or with `grip` for that place of it, as the wrist has it. */
export type Reach = { side: Side; from: number; to: number; goal: (frame: number, shoulder: Vec3) => Vec3; tip?: boolean; grip?: Vec3; /** It stops there, instead of swinging past. */ calm?: boolean; /** The same, in no hurry: the whole hand turns on its way. */ slow?: boolean; /** How near it came, in units. */ off?: number; /** Where the wrist is from what the hand reaches for, on each frame. */ apart?: Vec3[] };
/** Which way a hand is turned for a while, as far as its wrist goes. */
type Wrist = { side: Side; from: number; to: number; way: (frame: number) => HandWay; slow?: boolean; /** The forearm runs straight on into the hand, as far as the arm lets it. */ straight?: boolean; share?: number[] };
type Look = { from: number; to: number; at: (frame: number) => Vec3; /** How much of the way up or down the head goes; the eyes do the rest. */ nods: number };
/** How much of the turn of a hand the skin before its wrist takes. */
const TWISTS = 0.55;
/** A blocky head. */
const SKULL: Skull = { from: [-0.25, 0, -0.25], to: [0.25, 0.5, 0.25] };
/** Every value on every frame. */
type Motion = { times: number[]; joints: Record<Joint, number[][]>; heading: number[]; up: number[]; x: number[]; z: number[]; eased: Map<string, number[]> };
const REACHES = [2.1, 0.68, 4] as const, REACHES_CALMLY = [4.4, 0.92, 3] as const, REACHES_SLOWLY = [2.4, 0.95, 3] as const, LOOKS = [6, 0.72, 2] as const;
/** No wrist moves about what its hand is at faster than this, in units a frame. */
const WRIST_FASTEST = 0.035;
/** No joint turns faster than this, in degrees a second: a long way takes longer, it does not snap. */
const FASTEST = 900;
/** A whole body comes round slower, and its head goes just before it. */
const BODY_FASTEST = 480, HEAD_FASTEST = 620;
/** How far a head turns aside and up or down, in degrees. */
const HEAD_ASIDE = 68, HEAD_UP = 34;
const NAMED = Object.fromEntries(Object.entries(JOINT_KEYS).map(([joint, name]) => [name, joint])) as Partial<Record<RigJoint, Joint>>;
const limit = (value: number, most: number) => Math.max(-most, Math.min(most, value));
/** Of the two ways round, for as long as an elbow has to swing without a stop, the one that takes it less far. */
function nearer(ways: readonly (readonly [Swing, Swing] | undefined)[]): number[] {
	const needs = ways.map((each) => (each && swingCost(each[0]) ? each : undefined));
	const angles = needs.map(() => 0);
	for (let from = 0; from < needs.length; from++) if (needs[from]) {
		let to = from + 1;
		for (let next = to; next < needs.length && next < to + 12; next++) if (needs[next]) to = next + 1;
		const all = (way: 0 | 1) => needs.slice(from, to).reduce((sum, each) => sum + (each ? swingCost(each[way]) : 0), 0), way = all(1) < all(0) ? 1 : 0;
		for (; from < to; from++) angles[from] = needs[from]?.[way].angle ?? 0;
	}
	return angles;
}
/** The largest of the frames around each, then smooth. */
function eased(values: readonly number[]): number[] {
	const around = (list: readonly number[], far: number, of: (near: number[]) => number) => list.map((_, i) => of(list.slice(Math.max(0, i - far), i + far + 1)));
	const mean = (near: number[]) => near.reduce((sum, value) => sum + value, 0) / near.length;
	return around(around(around(values, 6, (near) => near.reduce((most, value) => (Math.abs(value) > Math.abs(most) ? value : most), 0)), 3, mean), 3, mean);
}
/** A walk or a run between two times. */
type Stride = { from: number; to: number; run: boolean };

export class Body {
	private readonly goals = new Map<string, Step[]>();
	private readonly strides: Stride[] = [];
	private readonly hops: { at: number; height: number; length: number }[] = [];
	/** The frames after which all of it stands still, and for how many frames: a hit that lands. */
	private readonly frozen: { at: number; frames: number }[] = [];
	private readonly turns: Step[];
	private readonly places: { from: number; to: number; x: number; z: number }[] = [];
	private readonly shown = new Map<string, { time: number; value: number | boolean }[]>();
	/** What is added to the pose: a lean goes on while the hands and the head do something else. */
	private readonly added = new Map<string, Step[][]>();
	private readonly eased = new Map<string, Step[]>();
	private readonly reaches: (Reach & { share?: number[] })[] = [];
	private readonly wrists: Wrist[] = [];
	/** How each hand is turned in its forearm on the frames where something asks for it. */
	private readonly bent = { R: new Map<number, Turn>(), L: new Map<number, Turn>() };
	/** How each collarbone is turned on the frames where its arm is raised. */
	private readonly girdle = { R: new Map<number, Turn>(), L: new Map<number, Turn>() };
	private readonly looks: Look[] = [];
	private readonly aims: { path: string; from: number; to: number; angle: (frame: number) => number }[] = [];
	private aimed = new Map<string, Map<number, number>>();
	/** How far it keeps off on each frame, so that heads do not meet (see apart.ts). */
	private off?: { x: number[]; z: number[] };
	private readonly solved = { R: new Set<number>(), L: new Set<number>() };
	private motion?: Motion;
	/** How far the elbow would have to swing out of the body on a frame, and how far it does. */
	private needs: Record<Side, (readonly [Swing, Swing])[]> = { R: [], L: [] };
	private swings: Record<Side, number[]> = { R: [], L: [] };
	/** How much the arm is strained on a frame: a bent or turned wrist, a hand that does not get there, and an elbow in the body or before the chest. */
	private strain: Record<Side, number[]> = { R: [], L: [] };
	private done = false;
	readonly rig: Rig;
	readonly skull: Skull;
	private readonly legs: Legs;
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
	constructor(readonly length: number, readonly start: { x: number; z: number; turned: number; /** How high the floor is under it. */ y?: number }, base: Pose, private readonly seed: number, { rig = BLOCKY_RIG, legs = legsOf(), skull = SKULL, alive = 1 }: { rig?: Rig; legs?: Legs; skull?: Skull; /** 0 to 2. */ alive?: number } = {}) {
		this.alive = alive;
		this.rig = rig;
		this.legs = legs;
		this.skull = skull;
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
	/** Where a joint goes back to. */
	restOf(joint: Joint): Angles { return this.base[joint]; }
	/** Adds these poses to whatever the joints do, each from its time on. Several go on at once. */
	lean(poses: readonly (readonly [number, Pose])[]): void {
		for (const joint of Object.keys(JOINT_KEYS) as Joint[]) AXES.forEach((axis, i) => {
			if (!poses.some(([, pose]) => pose[joint]?.[i])) return;
			const key = `${joint}.${axis}`, steps = [{ time: 0, value: 0 }, ...poses.map(([time, pose]) => ({ time: Math.max(0, time), value: pose[joint]?.[i] ?? 0 }))];
			this.added.set(key, [...(this.added.get(key) ?? []), steps]);
		});
	}
	reach(reach: Reach): Reach { this.reaches.push(reach); return reach; }
	/** Turns a hand, when it has fingers: a blocky fist looks the same from every side. `way` may ask for anything but the place of this hand. */
	wrist(wrist: Wrist): void { if (this.rig.fingers) this.wrists.push(wrist); }
	/** The same, wherever nothing else turns it. */
	carries(wrist: Wrist): void { if (this.rig.fingers) this.wrists.unshift(wrist); }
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
	/** A setting that is so from the start. */
	begins(path: string, value: number): void { this.eased.set(path, [{ time: 0, value }]); }
	/** A setting that is known only once the hands are where they go, such as how a phone is turned to the eyes. */
	aim(path: string, from: number, to: number, angle: (frame: number) => number): void { this.aims.push({ path, from, to, angle }); }
	aimedAt(path: string, frame: number): number {
		const mine = this.aims.filter((aim) => aim.path === path);
		if (!mine.length) return 0;
		const known = this.aimed.get(path) ?? new Map<number, number>(), before = known.get(frame);
		if (before !== undefined) return before;
		this.aimed.set(path, known);
		// Whoever asks on the way to the answer sees it straight.
		known.set(frame, 0);
		const value = mine.reduce((sum, { from, to, angle }) => { const share = this.share(from, to, REACHES_CALMLY)[Math.max(0, Math.min(this.moves().times.length - 1, frame))]; return share > 1e-3 ? sum + (angle(frame) - sum) * Math.min(1, share) : sum; }, 0);
		known.set(frame, value);
		return value;
	}
	/** Everything again, further off by this much on each frame. */
	again({ x, z }: { x: readonly number[]; z: readonly number[] }): void {
		this.off = { x: x.map((value, i) => value + (this.off?.x[i] ?? 0)), z: z.map((value, i) => value + (this.off?.z[i] ?? 0)) };
		this.motion = undefined;
		this.done = false;
		this.solved.R.clear();
		this.solved.L.clear();
		this.bent.R.clear();
		this.bent.L.clear();
		this.girdle.R.clear();
		this.girdle.L.clear();
		for (const side of ["R", "L"] as const) { this.needs[side] = []; this.swings[side] = []; this.strain[side] = []; }
		this.aimed.clear();
		for (const reach of this.reaches) delete reach.off;
		for (const each of [...this.wrists, ...this.reaches]) delete each.share;
	}
	/** How many frames there are. */
	get frames(): number { return this.moves().times.length; }
	hop(at: number, height: number, length: number): void { this.hops.push({ at, height, length }); }
	/** Stands still for `frames` frames from `time` on, as it is then, and goes on from where it would have been by then. */
	freeze(time: number, frames: number): void {
		this.frozen.push({ at: Math.round(time * RATE), frames });
		this.motion = undefined;
	}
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

	/** Nothing moves on the frames of a freeze: each gets what the first of them has. Changes `values`. */
	private still(values: number[]): number[] {
		for (const { at, frames } of this.frozen) for (let i = at + 1; i <= at + frames && i < values.length; i++) values[i] = values[at];
		return values;
	}

	/** The body on every frame, before any hand reaches for something. */
	private moves(): Motion {
		if (this.motion) return this.motion;
		const { legs } = this, frames = Math.max(2, Math.round(this.length * RATE) + 1), times = Array.from({ length: frames }, (_, i) => i / RATE), held = (steps: readonly Step[]) => this.held(steps, times);
		const extra = (key: string) => this.added.get(key)?.map(held).reduce((sum, values) => sum.map((value, i) => value + values[i]));
		const goal = {} as Record<Joint, number[][]>;
		for (const joint of Object.keys(JOINT_KEYS) as Joint[]) goal[joint] = AXES.map((axis) => held(this.goals.get(`${joint}.${axis}`) ?? []));
		// The head turns first, the rest follows.
		const wanted = held(this.turns), heading = spring(wanted, [3.3, 0.74, 1], BODY_FASTEST);
		const along = (axis: "x" | "z") => (this.places.length ? spring(times.map((time) => this.placeAt(time)[axis]), [6, 0.95, 2]) : times.map(() => this.start[axis]));
		const [x, z] = (["x", "z"] as const).map((axis) => { const way = along(axis); return this.off ? way.map((value, i) => value + this.off![axis][i]) : way; }), feet = planFeet({ x, z, heading, legs, runs: (i) => this.strides.some(({ from, to, run }) => run && times[i] >= from && times[i] <= to) });
		for (const { from, to, run } of this.strides) {
			const arm = run ? 50 : 26;
			times.forEach((time, i) => {
				if (time < from || time > to) return;
				// The arms go against the legs: how far the right foot is ahead of the left one.
				const share = Math.min(1, (time - from) / 0.09, (to - time) / 0.12), ahead = turned(turnOf(0, -heading[i], 0), minus(feet.R.place[i], feet.L.place[i]))[2], swing = limit(ahead / (0.6 * legs.R.hip[1]), 1);
				for (const [side, sign] of [["R", 1], ["L", -1]] as const) {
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
		if (legs.skirt) for (const joint of ["legR", "legL", "shinR", "shinL"] as const) goal[joint][0] = goal[joint][0].map((value, i) => (goal.legR[0][i] < -50 || goal.legL[0][i] < -50 ? value : value * 0.35));
		const { alive } = this, sits = (i: number) => goal.legR[0][i] < -50, walks = times.map((time) => this.strides.some(({ from, to }) => time > from - 0.1 && time < to + 0.1));
		times.forEach((time, i) => {
			const breath = alive * Math.sin(2 * Math.PI * 0.27 * time + this.seed);
			goal.chest[0][i] += 1.8 * breath;
			goal.head[0][i] -= 1.4 * breath;
			goal.armR[2][i] -= 2 * breath;
			goal.armL[2][i] += 2 * breath;
		});
		const moved = Object.fromEntries((Object.keys(JOINT_KEYS) as Joint[]).map((joint) => [joint, goal[joint].map((values, axis) => {
			const more = extra(`${joint}.${AXES[axis]}`);
			return spring(more ? values.map((value, i) => value + more[i]) : values, SPRINGS[joint], FASTEST);
		})])) as Record<Joint, number[][]>;
		for (const side of ["R", "L"] as const) {
			// The forearm trails the upper arm's speed; elbows and knees do not bend the wrong way.
			const upper = moved[`arm${side}`][0], more = extra(`fore${side}.X`);
			const dragged = goal[`fore${side}`][0].map((value, i) => value + (more?.[i] ?? 0) - Math.max(-26, Math.min(26, (upper[i] - upper[Math.max(0, i - 1)]) * RATE * 0.045)));
			moved[`fore${side}`][0] = spring(dragged, SPRINGS[`fore${side}`], FASTEST).map((value) => Math.min(3, Math.max(-128, value)));
			moved[`shin${side}`][0] = moved[`shin${side}`][0].map((value) => Math.max(-2, value));
		}
		const first = spring(wanted, [6, 0.85, 3], HEAD_FASTEST);
		times.forEach((_, i) => {
			const ahead = limit((first[i] - heading[i]) * 0.9, 50);
			moved.head[1][i] += ahead;
			moved.chest[1][i] += ahead * 0.18;
		});
		const soft = (on: (i: number) => boolean) => spring(times.map((_, i) => (on(i) ? 1 : 0)), [2, 1, 3]), hand = (side: Side) => {
			const [arm, fore] = [goal[`arm${side}`], goal[`fore${side}`]], elbow = this.rig.joints[`Forearm${side}`]?.at ?? [0, 0, 0], wrist = this.rig.joints[`Hand${side}`]?.at ?? [0, 0, 0];
			return times.map((_, i) => turned(turnOf(arm[0][i], arm[1][i], arm[2][i]), add(elbow, turned(turnOf(fore[0][i], fore[1][i], fore[2][i]), wrist))));
		};
		const aside = alive ? enliven({ joints: moved, heading, hands: { R: hand("R"), L: hand("L") }, still: soft((i) => !walks[i]), stands: soft((i) => !sits(i)), hips: legs.R.hip[1], seed: this.seed, strength: alive }) : times.map(() => 0);
		const up = this.stand({ moved, feet, heading, x, z, aside, runs: (i) => walks[i] && feet.lifted[i] > 0 && this.strides.some(({ from, to, run }) => run && times[i] >= from && times[i] <= to) });
		for (const { at, height, length } of this.hops) times.forEach((time, i) => {
			const share = (time - at) / length;
			if (share >= 0 && share <= 1) up[i] += 4 * height * share * (1 - share);
		});
		const still = (values: number[]) => this.still(values);
		this.motion = {
			times, joints: this.frozen.length ? Object.fromEntries(Object.entries(moved).map(([joint, axes]) => [joint, axes.map(still)])) as Record<Joint, number[][]> : moved, heading: still(heading), up: still(up.map((value) => value + (this.start.y ?? 0))),
			x: still(x.map((value, i) => value + turned(turnOf(0, heading[i], 0), [aside[i], 0, 0])[0])), z: still(z.map((value, i) => value + turned(turnOf(0, heading[i], 0), [aside[i], 0, 0])[2])),
			eased: new Map([...this.eased].map(([path, steps]) => [path, still(spring(held(steps), [3.6, 0.8, 1]))])),
		};
		return this.motion;
	}

	/** Turns the legs so that each foot is where it stands, with what the pose does to it on top. Answers how much higher or lower the hips are. */
	private stand({ moved, feet, heading, x, z, aside, runs }: { moved: Record<Joint, number[][]>; feet: ReturnType<typeof planFeet>; heading: readonly number[]; x: readonly number[]; z: readonly number[]; aside: readonly number[]; runs: (frame: number) => boolean }): number[] {
		const { legs } = this, SIDES = ["R", "L"] as const;
		/** The foot under its hip as the pose has it. */
		const posed = (side: Side, i: number) => { const [a, b, c] = moved[`leg${side}`].map((values) => values[i]); return turned(turnOf(a, b, c), add([0, -legs[side].upper, 0], turned(turnOf(moved[`shin${side}`][0][i], 0, 0), [0, -legs[side].lower, 0]))); };
		const poses = { R: heading.map((_, i) => posed("R", i)), L: heading.map((_, i) => posed("L", i)) };
		// Bent knees lower the hips, so the lower foot stays on the floor.
		const bent = heading.map((_, i) => Math.min(0, -legs.R.hip[1] - Math.min(poses.R[i][1], poses.L[i][1])));
		const hips = {} as Record<Side, Vec3[]>, goals = {} as Record<Side, Vec3[]>;
		for (const side of SIDES) {
			const { hip } = legs[side];
			hips[side] = heading.map((way, i) => add([x[i], 0, z[i]], turned(turnOf(0, way, 0), [hip[0] + aside[i], 0, hip[2]])));
			goals[side] = heading.map((way, i) => { const [px, py, pz] = poses[side][i], rx = Math.sign(hip[0]) * 0.035 * hip[1]; return add(feet[side].place[i], add(turned(turnOf(0, way, 0), [px - rx, 0, pz]), [0, Math.max(0, py + hip[1] + bent[i]), 0])); });
		}
		const low = hipsFor(goals, hips, legs);
		return heading.map((way, i) => {
			// Whoever sits has the legs as the pose does. Whoever runs goes down on the foot that carries, and up between two steps.
			const sits = Math.min(1, Math.max(0, (-Math.max(moved.legR[0][i], moved.legL[0][i]) - 30) / 35)), height = Math.min(low[i], bent[i]) - (runs(i) ? 0.08 * legs.R.hip[1] * feet.lifted[i] : 0);
			for (const side of SIDES) {
				const [hx, , hz] = hips[side][i], from: Vec3 = [hx, legs[side].hip[1] + height, hz], goal = turned(turnOf(0, -way, 0), minus(goals[side][i], from));
				const { thigh, knee } = solveLeg(legs[side], goal, feet[side].heading[i] - way);
				thigh.forEach((angle, axis) => { moved[`leg${side}`][axis][i] = angle + (moved[`leg${side}`][axis][i] - angle) * sits; });
				moved[`shin${side}`][0][i] = knee + (moved[`shin${side}`][0][i] - knee) * sits;
				for (const axis of [1, 2]) moved[`shin${side}`][axis][i] *= sits;
			}
			return height + (bent[i] - height) * sits;
		});
	}

	/** Where a joint is at a frame, its hand already where it reaches. A joint it has not is where it would be. */
	placed(joint: RigJoint, frame: number): Placed {
		const { joints, heading, up, x, z } = this.moves(), i = Math.max(0, Math.min(heading.length - 1, frame)), own = this.rig.joints[joint];
		const above: Placed = own?.on ? this.placed(own.on, i) : { place: [x[i], up[i], z[i]], turn: turnOf(0, heading[i], 0) }, place = add(above.place, turned(above.turn, own?.at ?? BLOCKY_RIG.joints[joint]!.at));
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
	private handOn(side: Side, frame: number): Turn {
		const roll = this.moves().eased.get(`part.Hand${side}.rotationY`)?.[frame] ?? 0, bent = this.bent[side].get(frame) ?? LEVEL;
		return roll ? after(bent, turnOf(0, roll, 0)) : bent;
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
		const near = this.reaches.filter((reach) => reach.side === side && (reach.share ??= this.share(reach.from, reach.to, reach.slow ? REACHES_SLOWLY : reach.calm ? REACHES_CALMLY : REACHES))[i] > 1e-3);
		const wrists = this.wrists.filter((wrist) => wrist.side === side && (wrist.share ??= this.share(wrist.from, wrist.to, wrist.slow ? REACHES_SLOWLY : REACHES_CALMLY))[i] > 1e-3);
		const collar = own?.on === `Shoulder${side}` ? this.rig.joints[own.on] : undefined;
		if (!own || (!near.length && !wrists.length && !collar && !this.swings[side][i])) return;
		const asked = turnOf(arm[0][i], arm[1][i], arm[2][i]), hung = collar ? collar.on : own.on, chest: Placed = hung ? this.placed(hung, i) : { place: [this.motion!.x[i], this.motion!.up[i], this.motion!.z[i]], turn: turnOf(0, this.motion!.heading[i], 0) };
		/** Where the collarbone is when the arm goes there, and how the arm then turns on it to go the same way. */
		let bone: Turn = LEVEL;
		const raise = (upper: Turn) => { bone = shoulderFor(side, turned(upper, [0, -1, 0])); this.girdle[side].set(i, bone); };
		if (collar) raise(asked);
		if (!near.length && !wrists.length && !this.swings[side][i]) {
			if (bone.some((value, at) => Math.abs(value - LEVEL[at]) > 1e-6)) anglesOf(after(back(bone), asked)).forEach((angle, axis) => { arm[axis][i] = angle; });
			return;
		}
		// The hand is to get where it goes from the shoulder as that arm has it.
		const lower = turnOf(fore[0][i], fore[1][i], fore[2][i]);
		for (let round = collar ? 4 : 1; round > 0; round--) {
			// It moves the shoulder; which way the elbow goes is still as the chest has it.
			const { upper, finish } = this.arm(side, i, { from: chest, at: collar ? add(collar.at, turned(bone, own.at)) : own.at, bone }, [asked, lower], near, wrists);
			if (round === 1) finish(); else raise(upper);
		}
	}
	/** An arm whose shoulder is `at` a place of the chest, with all it reaches for: how its upper part turns there, and `finish` to keep it. */
	private arm(side: Side, i: number, { from: above, at, bone }: { from: Placed; at: Vec3; bone: Turn }, posed: readonly [Turn, Turn], near: (Reach & { share?: number[] })[], wrists: Wrist[]): { upper: Turn; finish: () => void } {
		const { joints } = this.moves(), arm = joints[`arm${side}`], fore = joints[`fore${side}`];
		const shoulder = add(above.place, turned(above.turn, at)), inside = (goal: Vec3) => turned(back(above.turn), minus(goal, shoulder));
		const forearm = this.rig.joints[`Forearm${side}`]?.at ?? [0, 0, 0], hand = this.rig.joints[`Hand${side}`]?.at ?? [0, -0.1, 0];
		const wrist = (upper: readonly number[], lower: readonly number[]) => add(shoulder, turned(above.turn, turned(upper, add(forearm, turned(lower, hand)))));
		/** The hand on a forearm that is turned so. */
		const hangs = (fore: Turn) => wrists.reduce<Turn>((turn, { way, share }) => between(turn, wristOf(after(back(fore), handTurn(side, way(i)))), Math.min(1, share![i])), LEVEL);
		/** Where the fingers go, as the shoulder has it, as long as that counts. Under a palm that looks up the elbow stays down. */
		const along = wrists.reduce<Vec3>((sum, { way, share, straight }) => { const { point, palm } = way(i), most = Math.min(1, share![i]); return add(sum.map((value) => value * (1 - most)) as Vec3, turned(back(above.turn), unit(point)), most * (straight ? 1 : 1 - Math.max(0, unit(palm)[1]))); }, [0, 0, 0]);
		const straight = wrists.reduce((most, wrist) => most + ((wrist.straight ? 0.95 : 0.65) - most) * Math.min(1, wrist.share![i]), 0.65);
		const clear = (turn: Turn, lower: Turn) => swung(this.rig, side, turn, lower, this.swings[side][i] ?? 0), reachTo = (goal: Vec3) => { const { arm: turn, bend } = solveArm(this.rig, side, inside(goal), along, straight); return { arm: clear(turn, turnOf(-bend, 0, 0)), bend, plain: turn }; };
		/** Where the hand goes with all it reaches for so far, and how much that counts. It goes straight from one to the next: two arms can be too far apart to turn one into the other. */
		let aim: Vec3 | undefined, counts = 0;
		const goals = near.map((reach) => {
			const goal = reach.goal(i, shoulder);
			// Whoever still turns to it brings the hand along with the body, not behind their back.
			const { x, z, heading } = this.motion!, to = (Math.atan2(goal[0] - x[i], goal[2] - z[i]) * 180) / Math.PI, off = (frame: number) => Math.abs(((((to - heading[frame]) % 360) + 540) % 360) - 180);
			const faces = (1 - Math.min(1, Math.max(0, (off(i) - off(Math.min(heading.length - 1, Math.max(i, Math.round((reach.from + 0.5) * RATE)))))) / 90)) ** 1.5;
			// Whoever turns away from it lets go of it, not drags the arm behind.
			const mid = Math.min(heading.length - 1, Math.round(((reach.from + reach.to) / 2) * RATE)), leaves = i > mid ? (1 - Math.min(1, Math.max(0, (off(i) - off(mid) - 10) / 45))) ** 1.5 : 1;
			let stop = goal, way = unit(minus(goal, shoulder));
			const { finger } = this.rig, grip = reach.grip ?? (reach.tip && finger ? [side === "R" ? finger[0] : -finger[0], finger[1], finger[2]] as Vec3 : undefined);
			for (let step = 0; reach.tip && !grip && step < 4; step++) {
				stop = add(goal, way, -this.rig.hand);
				const { arm: turn, bend } = reachTo(stop);
				const fore = after(above.turn, after(turn, turnOf(-bend, 0, 0)));
				way = wrists.length ? turned(after(fore, hangs(fore)), [0, -1, 0]) : turned(fore, unit(hand));
			}
			// How the wrist gets turned depends on where the arm goes for it, and the other way round.
			for (let step = 0; grip && step < 6; step++) {
				const { arm: turn, bend } = reachTo(stop), fore = after(above.turn, after(turn, turnOf(-bend, 0, 0)));
				stop = add(stop, minus(goal, add(stop, turned(after(fore, hangs(fore)), grip))), step ? 0.7 : 1);
			}
			// Close to the body there can be two ways to hold it there: from one to the other goes over a few frames.
			if (grip) {
				const before = (reach.apart ??= [])[i - 1], apart = minus(stop, goal), moved = before ? minus(apart, before) : [0, 0, 0] as Vec3, far = size(moved);
				reach.apart[i] = before && far > WRIST_FASTEST ? add(before, moved, WRIST_FASTEST / far) : apart;
				stop = add(goal, reach.apart[i]);
			}
			// The arm swings there from wherever it was, and a little past it.
			const full = Math.min(1.2, reach.share![i]), share = full * faces * leaves, rest = counts * Math.max(0, 1 - share);
			counts = rest + share;
			aim = aim && counts ? add(stop, minus(aim, stop), rest / counts) : stop;
			return { reach, stop, full: leaves < 1 ? 0 : full };
		});
		let both = posed;
		if (aim) { const { plain, bend } = reachTo(aim); both = [between(both[0], plain, counts), between(both[1], turnOf(-bend, 0, 0), Math.min(1.05, counts))]; }
		both = [clear(...both), both[1]];
		return {
			upper: both[0],
			finish: () => {
				if (this.swings[side].length === 0) this.needs[side][i] = elbowOut(this.rig, side, at, ...both);
				both.forEach((each, joint) => anglesOf(joint ? each : after(back(bone), each)).forEach((angle, axis) => { (joint ? fore : arm)[axis][i] = angle; }));
				if (wrists.length) {
					const lower = after(above.turn, after(...both)), hangs1 = hangs(lower), last = wrists.at(-1)!, off = size(minus(turned(after(lower, hangs1), [1, 0, 0]), turned(handTurn(side, last.way(i)), [1, 0, 0])));
					this.bent[side].set(i, hangs1);
					this.strain[side][i] = (Math.acos(Math.max(-1, Math.min(1, hangs1[4]))) * 180) / Math.PI + 60 * off * Math.min(1, last.share![i]) + 1000 * Math.min(...elbowOut(this.rig, side, at, ...both).map(({ left }) => left)) + 300 * acrossBy(side, turned(both[0], forearm)) + 1200 * Math.max(0, ...goals.filter(({ full }) => Math.abs(full - 1) < 0.06).map(({ stop }) => size(minus(wrist(...both), stop)) - 0.005));
				}
				const there = wrist(...both);
				for (const { reach, stop, full } of goals) if (Math.abs(full - 1) < 0.06) reach.off = Math.min(reach.off ?? Number.POSITIVE_INFINITY, size(minus(there, stop)));
			},
		};
	}

	/** How strained an arm is between two moments, but for the worst tenth of them: about the degrees its wrist is bent. */
	strainOf(side: Side, from: number, to: number): number {
		this.settleAll();
		const all = this.strain[side].slice(Math.round(from * RATE), Math.round(to * RATE) + 1).filter((value) => value !== undefined).sort((a, b) => a - b);
		return all[Math.floor(all.length * 0.9)] ?? 0;
	}
	/** Every hand and the head where they belong. All bodies of a scene have moved by then, as one may reach for another. */
	settleAll(): void {
		if (this.done) return;
		this.done = true;
		const { times, joints } = this.moves();
		for (const side of ["R", "L"] as const) {
			// Where an elbow would be in the body it swings out, a little before and after too, so that it does not jump.
			const before = [joints[`arm${side}`], joints[`fore${side}`]].map((each) => each.map((track) => [...track]));
			times.forEach((_, i) => this.solve(side, i));
			const needs = times.map((_, i) => this.needs[side][i]);
			if (needs.some((ways) => ways && swingCost(ways[0]) > 0.5)) {
				this.swings[side] = eased(nearer(needs));
				for (const each of [this.solved, this.bent, this.girdle]) each[side].clear();
				[joints[`arm${side}`], joints[`fore${side}`]].forEach((each, joint) => each.forEach((track, axis) => before[joint][axis].forEach((value, i) => { track[i] = value; })));
				times.forEach((_, i) => this.solve(side, i));
			}
			if (!this.girdle[side].size && !this.reaches.some((reach) => reach.side === side)) continue;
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
		const turnsTo = (time: number) => joints.head[1][Math.max(0, Math.min(times.length - 1, Math.round(time * RATE)))];
		this.glances = this.looks.filter(({ from, to }) => to - from > 0.3).map(({ from }) => ({ time: from, by: turnsTo(from + 0.4) - turnsTo(from - 0.1) })).filter(({ by }) => Math.abs(by) > 8).sort((a, b) => a.time - b.time);
		const { dip, quick } = dips(times.map((_, i) => this.headingOn(i) + joints.chest[1][i] + joints.head[1][i]));
		dip.forEach((by, i) => { joints.head[0][i] += this.alive * by; });
		this.quick = quick;
	}

	/** `pixels`: canvas pixels in one unit. */
	keyframes(pixels: number, where?: Where): AgentKeyframe[] {
		this.settleAll();
		const { times, joints: moved, heading: way, up, x: across, z: near, eased } = this.moves(), places = across.map((x, i): Vec3 => (where ? inThere(where, [x, 0, near[i]]) : [x, 0, near[i]]));
		const heading = where ? way.map((value) => value + where.turned) : way, [x, z] = [0, 2].map((axis) => places.map((place) => place[axis]));
		for (const path of new Set(this.aims.map((aim) => aim.path))) eased.set(path, times.map((_, i) => this.aimedAt(path, i)));
		const keys: AgentKeyframe[] = [];
		// A freeze is kept as it is: its first frame, its last one, and the one after, on which everything goes on.
		const kept = this.frozen.flatMap(({ at, frames }) => [at, at + frames, at + frames + 1]).filter((i) => i > 0 && i < times.length - 1);
		const write = (path: string, moving: readonly number[], off: number) => {
			// What is worked out after the body has moved (where the head looks, how a hand is turned) stands still too.
			const values = this.frozen.length ? this.still([...moving]) : moving;
			for (const i of kept.length ? [...new Set([...thin(values, off), ...kept])].sort((a, b) => a - b) : thin(values, off)) keys.push({ path, time: Math.round(times[i] * 1e4) / 1e4, value: Math.round(values[i] * 1000) / 1000, easing: "linear" });
		};
		for (const joint of Object.keys(JOINT_KEYS) as Joint[]) AXES.forEach((axis, i) => {
			const values = moved[joint][i];
			if (Math.max(...values) - Math.min(...values) > 0.15 || Math.abs(values[0]) > 0.15) write(`part.${JOINT_KEYS[joint]}.rotation${axis}`, values, 0.65);
		});
		write("rotationY", heading, 0.4);
		write("transform.positionY", up.map((value) => -value * pixels), 0.8);
		if (this.places.length || this.alive || this.off) for (const [axis, values] of [["X", x], ["Z", z]] as const) write(`transform.position${axis}`, values.map((value) => value * pixels), 1.2);
		for (const side of ["R", "L"] as const) if (this.girdle[side].size) {
			const angles = times.map((_, i) => anglesOf(this.girdle[side].get(i) ?? LEVEL));
			for (const axis of [1, 2]) { const values = angles.map((each) => each[axis]); if (Math.max(...values.map(Math.abs)) > 0.15) write(`part.Shoulder${side}.rotation${AXES[axis]}`, values, 0.5); }
		}
		// The skin before the wrist goes along with a hand that is turned over.
		for (const side of this.rig.twists ?? []) {
			let last = 0;
			const values = times.map((_, i) => TWISTS * (last = twistOf(this.handOn(side, i), last)));
			if (Math.max(...values.map(Math.abs)) > 0.15) write(`part.Twist${side}.rotationY`, values, 0.8);
		}
		for (const side of ["R", "L"] as const) if (this.bent[side].size) {
			let last: Vec3 = [0, 0, 0];
			const angles = times.map((_, i) => (last = nearestAngles(anglesOf(this.handOn(side, i)), last)));
			AXES.forEach((axis, i) => write(`part.Hand${side}.rotation${axis}`, angles.map((each) => each[i]), 0.65));
			eased.delete(`part.Hand${side}.rotationY`);
		}
		for (const [path, values] of eased) write(path, values, 0.4);
		for (const [path, list] of this.shown) {
			const sorted = [...list].sort((a, b) => a.time - b.time).filter(({ time }) => time < this.length);
			// Of several at one moment, the last one said counts.
			sorted.filter(({ time }, i) => sorted[i + 1]?.time !== time).forEach(({ time, value }) => keys.push({ path, time: Math.round(time * 1e4) / 1e4, value: value as number, interpolation: "hold" }));
		}
		return keys;
	}
}
