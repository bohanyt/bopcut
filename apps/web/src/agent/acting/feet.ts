// Where the feet stand while the body goes its way: a foot that carries stays exactly where it is, the other one swings to
// where the body will be, and the legs turn so that both get there. So nobody slides over the floor, a turn is taken in
// steps, and the hips go down as the legs part.
import { RATE, smooth } from "./alive";
import type { Leg, Legs } from "@/model3d/own-character";
import { add, after, anglesOf, type Side, turned, turnOf, type Turn, type Vec3 } from "./rig";

export type { Legs };
/** A blocky character's legs, with its hips this high. */
export const legsOf = (hips = 0.75): Legs => ({ R: { hip: [-hips / 6, hips, 0], upper: hips / 2, lower: hips / 2 }, L: { hip: [hips / 6, hips, 0], upper: hips / 2, lower: hips / 2 } });

/** A sole on each frame, in the scene, and which way it points (degrees). */
type Foot = { place: Vec3[]; heading: number[] };
/** How much of its length a leg uses at most: a knee is never quite straight. */
const REACH = 0.99;
/** The longest half step, as a share of the leg. */
const HALF_STEP = 0.46, HALF_STEP_IN_SKIRT = 0.08;
const mix = (a: number, b: number, share: number) => a + (b - a) * share;
const unit = (a: Vec3): Vec3 => { const length = Math.hypot(...a) || 1; return [a[0] / length, a[1] / length, a[2] / length]; };
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The steps for a way that is known from its first frame to its last. `x`, `z`, `heading`: the body on each frame. */
export function planFeet({ x, z, heading, legs, runs }: { x: readonly number[]; z: readonly number[]; heading: readonly number[]; legs: Legs; runs: (frame: number) => boolean }): Record<Side, Foot> & { /** 0 where both feet stand, up to 1 in the middle of a step. */ lifted: number[] } {
	const frames = x.length, on = (frame: number) => Math.min(frames - 1, Math.max(0, Math.round(frame))), long = legs.R.hip[1] || 0.75, half = legs.skirt ? HALF_STEP_IN_SKIRT : HALF_STEP;
	const home = (side: Side, frame: number): Vec3 => { const i = on(frame), [hx, , hz] = legs[side].hip; return add([x[i], 0, z[i]], turned(turnOf(0, heading[i], 0), [hx * 1.2, 0, hz])); };
	const speed = (frame: number) => { const i = on(frame), j = on(frame + 1); return j > i ? Math.hypot(x[j] - x[i], z[j] - z[i]) * RATE : 0; };
	const feet: Record<Side, Foot> = { R: { place: [], heading: [] }, L: { place: [], heading: [] } }, lifted: number[] = [];
	const state = { R: { place: home("R", 0), heading: heading[0] }, L: { place: home("L", 0), heading: heading[0] } } as Record<Side, { place: Vec3; heading: number; step?: { from: number; to: number; start: Vec3; end: Vec3; turnFrom: number; turnTo: number; high: number } }>;
	let last: Side = "L";
	for (let i = 0; i < frames; i++) {
		const busy = (["R", "L"] as const).some((side) => { const step = state[side].step; return step && i < step.to; });
		if (!busy) {
			for (const side of ["R", "L"] as const) { const { step } = state[side]; if (step) state[side] = { place: step.end, heading: step.turnTo }; }
			const fast = Math.max(speed(i), speed(i + 3)), most = fast > 0.4 ? 0.09 : 0.075;
			/** Above 1: this foot is too far from where it belongs in a moment. */
			const off = (side: Side) => { const goal = home(side, i + 4), { place, heading: way } = state[side]; return Math.max(Math.hypot(goal[0] - place[0], goal[2] - place[2]) / ((long * most) / 0.75), Math.abs(heading[on(i + 4)] - way) / 20); };
			// The foot that did not go last has the first turn, unless the other one is much further off.
			const next: Side = last === "R" ? "L" : "R", ahead = fast > 0.4 ? 1.5 : 0.2;
			const goes: Side | null = off(next) > 1 && off(next) + ahead >= off(last) ? next : off(last) > 1 ? last : null;
			if (goes) {
				const steps = Math.max(4, Math.round(Math.min(runs(i) ? 0.2 : 0.27, fast > 0.4 ? (2 * half * long) / fast : 0.23) * RATE)), to = Math.min(frames - 1, i + steps), end = home(goes, to + (speed(to) > 0.4 ? steps / 2 : steps));
				const { place, heading: way } = state[goes], far = Math.hypot(end[0] - place[0], end[2] - place[2]);
				if (to > i) state[goes].step = { from: i, to, start: place, end, turnFrom: way, turnTo: heading[on(to + 2)], high: long * (0.06 + (runs(i) ? 0.22 : 0.17) * Math.min(1, far / long)) * (legs.skirt ? 0.5 : 1) };
				last = goes;
			}
		}
		let most = 0;
		for (const side of ["R", "L"] as const) {
			const { place, heading: way, step } = state[side], share = step ? Math.min(1, (i - step.from) / (step.to - step.from)) : 0, soft = share * share * (3 - 2 * share) * 0.6 + share * 0.4;
			feet[side].place.push(step ? [mix(step.start[0], step.end[0], soft), step.high * Math.sin(Math.PI * share ** 0.8), mix(step.start[2], step.end[2], soft)] : place);
			feet[side].heading.push(step ? mix(step.turnFrom, step.turnTo, soft) : way);
			if (step) most = Math.max(most, Math.sin(Math.PI * share));
		}
		lifted.push(most);
	}
	return { ...feet, lifted };
}

/** How far the hips are below their height on each frame (0 or less), so that every leg gets to its foot. `at`: where a hip is over the floor. */
export function hipsFor(feet: Record<Side, readonly Vec3[]>, at: Record<Side, readonly Vec3[]>, legs: Legs): number[] {
	return smooth(feet.R.map((_, i) => Math.min(...(["R", "L"] as const).map((side) => {
		const { hip, upper, lower } = legs[side], [x, y, z] = feet[side][i], far = Math.hypot(x - at[side][i][0], z - at[side][i][2]), reach = (upper + lower) * REACH;
		return Math.max(-0.2 * hip[1], y + Math.sqrt(Math.max(0, reach * reach - far * far)) - hip[1]);
	}))), 1);
}

/** How a thigh turns and how far the knee bends (degrees) so that the sole gets to `goal`, seen from the hip in the body's own space. `aside`: where the knee points, degrees from straight ahead. */
export function solveLeg({ upper, lower }: Leg, goal: Vec3, aside: number): { thigh: Vec3; knee: number } {
	const far = Math.min(Math.hypot(...goal), (upper + lower) * 0.9995), knee = lower > 0 ? Math.PI - Math.acos(Math.max(-1, Math.min(1, (upper * upper + lower * lower - far * far) / (2 * upper * lower)))) : 0;
	const own = unit([0, -upper - lower * Math.cos(knee), -lower * Math.sin(knee)]), way = unit(goal), ahead: Vec3 = [Math.sin((aside * Math.PI) / 180), 0, Math.cos((aside * Math.PI) / 180)];
	const frame = (down: Vec3, front: Vec3): Turn => { const side = unit(cross(down, front)), [a, b, c] = [down, cross(side, down), side]; return [a[0], b[0], c[0], a[1], b[1], c[1], a[2], b[2], c[2]]; };
	const to = frame(way, ahead), from = frame(own, [0, 0, 1]);
	return { thigh: anglesOf(after(to, [from[0], from[3], from[6], from[1], from[4], from[7], from[2], from[5], from[8]])), knee: (knee * 180) / Math.PI };
}
