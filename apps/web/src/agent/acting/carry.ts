// Things made elsewhere, in an acting scene: a clip of their own that goes with the hand that holds them, on every frame,
// and from hand to hand without a jump; or one that stands somewhere. Ordinary keyframes, so anybody can change them.
import type { OwnThing } from "@/model3d/own-thing";
import type { AgentKeyframe } from "../elements";
import { RATE, thin } from "./body";
import { add, after, anglesOf, between, inThere, nearestAngles, type Placed, turned, turnOf, type Vec3, type Where } from "./rig";
import { freely, heldAt, isProp, LIES, overPath, tiltPath, type Player } from "./together";

type Holder = Player & { held: readonly { from: number; what?: string }[] };
export type Carried = { what: string; /** Who has it first. */ holder: Holder; scale: number; start: number; duration: number; /** Degrees about x, y and z at its start. */ turned: Vec3; params: Record<string, number | boolean>; keyframes: AgentKeyframe[] };

/** Frames from one hand to the other. */
const PASSES = 5;

/** A clip for every time a thing is out, however often it changes hands meanwhile. All bodies have settled. */
export function carried(people: readonly Holder[], length: number, pixels: number, own: (what: string) => OwnThing, where?: Where): Carried[] {
	const spans = people.flatMap((holder) => holder.held.flatMap(({ from, what }, i) => (what && !isProp(what) ? [{ what, holder, from, to: holder.held[i + 1]?.from ?? length }] : []))).filter(({ from, to }) => to - from > 0.5 / RATE).sort((a, b) => a.from - b.from);
	const runs: (typeof spans)[] = [];
	for (const span of spans) {
		const last = runs.find((run) => run[0].what === span.what && Math.abs(run.at(-1)!.to - span.from) < 0.5 / RATE);
		if (last) last.push(span); else runs.push([span]);
	}
	return runs.map((run): Carried => {
		const { what } = run[0], { offset, scale, turn: stands } = own(what), first = Math.round(run[0].from * RATE), last = Math.max(first + 1, Math.round(run.at(-1)!.to * RATE)), places: Vec3[] = [], angles: Vec3[] = [];
		let before: Placed | undefined, passed = 0;
		for (let frame = first; frame <= last; frame++) {
			const at = run.findLastIndex(({ from }) => Math.round(from * RATE) <= frame), { holder, from } = run[Math.max(0, at)], over = holder.body.easedAt(overPath(what), frame), tilt = holder.body.aimedAt(tiltPath(what), frame), hand = holder.body.placed("HandR", frame);
			const free = freely(holder, what, frame);
			let place = free ? add(free.place, turned(free.turn, free.pivot), -1) : add(hand.place, turned(hand.turn, heldAt(holder, what, offset, over, tilt))), turn = after(free ? free.turn : after(hand.turn, after(turnOf(tilt, 0, over), LIES)), stands);
			if (at > 0 && Math.round(from * RATE) === frame) passed = frame;
			const share = passed ? (frame - passed + 1) / (PASSES + 1) : 1;
			if (before && share < 1) { place = add(before.place, add(place, before.place, -1), share); turn = between(before.turn, turn, share); }
			before = { place, turn };
			places.push(where ? inThere(where, place) : place);
			angles.push(nearestAngles(anglesOf(where ? after(turnOf(0, where.turned, 0), turn) : turn), angles.at(-1) ?? [0, 0, 0]));
		}
		const keyframes: AgentKeyframe[] = [], start = first / RATE;
		const write = (path: string, values: readonly number[], off: number) => { for (const i of thin(values, off)) keyframes.push({ path, time: Math.round((i / RATE) * 1e4) / 1e4, value: Math.round(values[i] * 1000) / 1000, easing: "linear" }); };
		const moved = places.map(([x, y, z]) => [x * pixels, -y * pixels, z * pixels]);
		(["X", "Y", "Z"] as const).forEach((axis, i) => {
			write(`transform.position${axis}`, moved.map((each) => each[i]), 0.8);
			write(`rotation${axis}`, angles.map((each) => each[i]), 0.6);
		});
		return {
			what, holder: run[0].holder, scale, start, duration: Math.min(length - start, (last - first) / RATE), turned: angles[0].map((angle) => Math.round(angle * 10) / 10) as Vec3, keyframes,
			params: { "transform.positionX": Math.round(moved[0][0]), "transform.positionY": Math.round(moved[0][1]), "transform.positionZ": Math.round(moved[0][2]), "transform.castShadow": true },
		};
	});
}

/** A thing on the floor of a spot: where its file's own zero goes, and how it is turned. */
export function standing({ foot, scale, turn }: OwnThing, spot: { x: number; z: number }, heading: number): { place: Vec3; turned: Vec3 } {
	const [x, , z] = turned(turnOf(0, heading, 0), [foot[0] * scale, 0, foot[2] * scale]);
	return { place: [spot.x - x, -foot[1] * scale, spot.z - z], turned: anglesOf(after(turnOf(0, heading, 0), turn)) };
}
/** Where one taps or looks at a thing that stands there: its front, at the height of a chest or lower. */
export function frontOf({ size: [, height, depth] }: OwnThing, spot: { x: number; z: number }, heading: number): { x: number; y: number; z: number; front: Vec3 } {
	const front = turned(turnOf(0, heading, 0), [0, 0, 1]);
	return { x: spot.x + (front[0] * depth) / 2, y: Math.min(1.15, height * 0.7), z: spot.z + (front[2] * depth) / 2, front };
}
