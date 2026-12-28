// Things made elsewhere, in an acting scene: a clip of their own that goes with the hand that holds them, on every frame,
// and from hand to hand without a jump; or one that stands somewhere. Ordinary keyframes, so anybody can change them.
import type { OwnThing } from "@/model3d/own-thing";
import type { Box } from "@/model3d/named-parts";
import type { AgentKeyframe } from "../elements";
import { RATE, thin } from "./body";
import { add, after, anglesOf, back, between, inThere, LEVEL, minus, nearestAngles, type Placed, turned, turnOf, type Vec3, type Where } from "./rig";
import { freely, isProp, LIES, liesIn, type Put, type Player } from "./together";

type Holder = Player & { held: readonly { from: number; what?: string }[] };
/** Seconds in which a thing leaves the way of the hand for the way into a slot. */
const AIMS = 0.3;
/** And the way out of it for the way of the hand, which has it already. */
const LEAVES = 0.26;
export type Carried = { what: string; /** Who has it first. */ holder: Holder; scale: number; start: number; duration: number; /** Degrees about x, y and z at its start. */ turned: Vec3; params: Record<string, number | boolean>; keyframes: AgentKeyframe[] };

/** Frames from one hand to the other. */
const PASSES = 5;

/** A clip for every time a thing is out, however often it changes hands meanwhile. All bodies have settled. */
export function carried(people: readonly Holder[], length: number, pixels: number, own: (what: string) => OwnThing, where?: Where & { /** How large a unit of the stage is in it. */ scale: number }): Carried[] {
	const spans = people.flatMap((holder) => holder.held.flatMap(({ from, what }, i) => (what && !isProp(what) ? [{ what, holder, from, to: holder.held[i + 1]?.from ?? length }] : []))).filter(({ from, to }) => to - from > 0.5 / RATE).sort((a, b) => a.from - b.from);
	const runs: (typeof spans)[] = [];
	for (const span of spans) {
		const last = runs.find((run) => run[0].what === span.what && Math.abs(run.at(-1)!.to - span.from) < 0.5 / RATE);
		if (last) last.push(span); else runs.push([span]);
	}
	return runs.map((run): Carried => {
		const { what } = run[0], thing = own(what), { offset, scale, turn: stands } = thing, pull = run[0].holder.pulls.find((each) => each.what === what && Math.abs(run[0].from - each.to) < 3 && run[0].from >= each.from && run[0].from <= each.to), first = Math.round((pull?.from ?? run[0].from) * RATE), { holder: lets, to: until } = run.at(-1)!, put = lets.puts.find((each) => each.what === what && Math.abs(each.to - until) < 1 / RATE), last = Math.max(first + 1, Math.round((put ? Math.min(put.ends, length) : until) * RATE)), places: Vec3[] = [], angles: Vec3[] = [];
		let before: Placed | undefined, lies: Placed | undefined, passed = 0;
		for (let frame = first; frame <= last; frame++) {
			const at = run.findLastIndex(({ from }) => Math.round(from * RATE) <= frame), { holder, from } = run[Math.max(0, at)], lying = liesIn(holder, what, frame), hand = holder.body.placed("HandR", frame);
			const free = freely(holder, what, frame);
			let place = free ? add(free.place, turned(free.turn, free.pivot), -1) : add(hand.place, turned(hand.turn, add(lying.place, turned(lying.turn, offset)))), turn = after(free ? free.turn : after(hand.turn, after(lying.turn, LIES)), stands);
			if (at > 0 && Math.round(from * RATE) === frame) passed = frame;
			const share = passed ? (frame - passed + 1) / (PASSES + 1) : 1;
			if (before && share < 1) { place = add(before.place, add(place, before.place, -1), share); turn = between(before.turn, turn, share); }
			if (put && at === run.length - 1) ({ place, turn } = into(put, { place, turn }, stands, frame));
			// What is pulled out goes its own way; then it settles in the hand, along with it wherever that goes.
			if (pull && frame / RATE < pull.to + LEAVES) {
				if (frame / RATE < pull.to) { const goes = pull.way(frame), its = after(goes.turn, stands); lies = { place: turned(back(turn), minus(goes.place, place)), turn: after(back(turn), its) }; place = goes.place; turn = its; }
				else if (lies) { const gone = Math.min(1, (frame / RATE - pull.to) / LEAVES); place = add(place, turned(turn, lies.place), 1 - gone); turn = after(turn, between(lies.turn, LEVEL, gone)); }
			}
			before = { place, turn };
			const clip = asClip(thing, where ? { place: inThere(where, place), turn: after(turnOf(0, where.turned, 0), turn) } : before, where?.scale);
			places.push(clip.place);
			angles.push(nearestAngles(anglesOf(clip.turn), angles.at(-1) ?? [0, 0, 0]));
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

/** Where the clip goes, for the file's own zero to be at a place and turned so: the editor turns and grows it about its top node. `grown`: how large a unit is. */
export function asClip({ top, scale }: Pick<OwnThing, "top" | "scale">, { place, turn }: Placed, grown = 1): Placed {
	return { place: add(add(place, turned(turn, top.place), scale), top.place, -1 / grown), turn: after(back(top.turn), after(turn, top.turn)) };
}

/** A thing on its way into something goes straight there, whatever is left of the turn of the hand. */
function into(put: Put, held: Placed, stands: OwnThing["turn"], frame: number): Placed {
	const part = Math.min(1, Math.max(0, (frame / RATE - put.from) / AIMS)), share = part * part * (3 - 2 * part), goes = put.way(frame);
	return { place: add(held.place, add(goes.place, held.place, -1), share), turn: between(held.turn, after(goes.turn, stands), share) };
}

/** A thing on the floor of a spot, as high as that floor is: where its file's own zero goes, and how it is turned. */
export function standing({ foot, scale, turn }: OwnThing, spot: { x: number; z: number; y?: number }, heading: number): Placed {
	const [x, , z] = turned(turnOf(0, heading, 0), [foot[0] * scale, 0, foot[2] * scale]);
	return { place: [spot.x - x, (spot.y ?? 0) - foot[1] * scale, spot.z - z], turn: after(turnOf(0, heading, 0), turn) };
}
/** Where one taps or looks at a thing that stands there: its front, at the height of a chest or lower. */
export function frontOf({ size: [, height, depth] }: OwnThing, spot: { x: number; z: number; y?: number }, heading: number): { x: number; y: number; z: number; front: Vec3 } {
	const front = turned(turnOf(0, heading, 0), [0, 0, 1]);
	return { x: spot.x + (front[0] * depth) / 2, y: (spot.y ?? 0) + Math.min(1.15, height * 0.7), z: spot.z + (front[2] * depth) / 2, front };
}
/** The front of a part of a thing that stands there: its middle, where a finger or a card gets to it. */
export function partFront(own: OwnThing, { from, to }: Box, spot: { x: number; z: number; y?: number }, heading: number): { x: number; y: number; z: number; front: Vec3 } {
	const { place, turn } = standing(own, spot, heading);
	return frontOfBox(Array.from({ length: 8 }, (_, corner) => add(place, turned(turn, [0, 1, 2].map((i) => (corner >> i & 1 ? to : from)[i]) as Vec3), own.scale)), turned(turnOf(0, heading, 0), [0, 0, 1]));
}
/** The middle of the side of a box that looks to `front`, by its corners. */
export function frontOfBox(corners: readonly Vec3[], front: Vec3): { x: number; y: number; z: number; front: Vec3 } {
	const middle = [0, 1, 2].map((i) => (Math.min(...corners.map((corner) => corner[i])) + Math.max(...corners.map((corner) => corner[i]))) / 2) as Vec3;
	const out = Math.max(...corners.map((corner) => (corner[0] - middle[0]) * front[0] + (corner[2] - middle[2]) * front[2]));
	return { x: middle[0] + front[0] * out, y: middle[1], z: middle[2] + front[2] * out, front };
}
