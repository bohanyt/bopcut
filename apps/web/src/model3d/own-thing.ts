// A thing somebody made elsewhere (a GLB), made ready to be held or to stand in a scene: how large it is and how it lies
// in a hand, found from its shape. In the file it stands upright, its front to +z, as a person who shows it would hold it.
import { glbJsonRange } from "./bones";
import type { Space } from "./blocky-props";
import { type Gltf, readStanding, spaceOf, type Vec3, worldsOf } from "./own-character";
import { type Box, partsOf } from "./named-parts";
import { trianglesOf } from "./surface";
import { turned, turnIn, turnOf } from "@/agent/acting/rig";

/** Lengths, of the longest side, that are kept: other ones are in other units. */
const HELD = [0.12, 1.6] as const, STANDS = [0.12, 12] as const;
/** The longest side of a thing of unknown size: about a phone in a blocky hand, and as tall as a person. */
const HELD_SIZE = 0.38, STANDS_SIZE = 1.8;
const PIXEL = 1 / 16;

/** How a hand holds something. */
export const GRIPS = { pinch: "between thumb and fingers, by its side, as a card", level: "as pinch, and lying level when it is handed over, the thumb on top, as a book or money", edge: "between the fingers, at its lower edge", handle: "in the fist, as a stick or a cup's handle", palm: "it stands on the open palm", hang: "it hangs down from the hand, as a bag or keys" } as const;
export type GripName = keyof typeof GRIPS;
/** Which side of the file is its front, and the turn that brings that side to +z, upright. */
const FRONTS = { front: [0, 0, 0], back: [0, 180, 0], right: [0, -90, 0], left: [0, 90, 0], top: [90, 0, 0] } as const satisfies Record<string, Vec3>;
export type FrontName = keyof typeof FRONTS;
export const FRONT_NAMES = Object.keys(FRONTS) as FrontName[];
/** How it is held, where its shape does not say it. `at`: how far up from its foot, 0 to 1. */
export type HeldHow = { grip?: GripName; front?: FrontName; at?: number };

export type OwnThing = {
	/** What its own size is multiplied by. */
	scale: number;
	/** The space it takes in a hand (see propBoxes: x to the holder's left, y up along the hanging arm, z forward), and what is added to a place in the file, scaled and turned a quarter about x, to get there. */
	space: Space; offset: Vec3;
	/** Its width, height and depth, in units; and the middle of its foot, in the file's own units. Both as it is turned: */
	size: Vec3; foot: Vec3;
	/** What the file is turned by so that it stands upright with its front to +z. */
	turn: readonly number[];
	/** Where the file has its one top node, and how that is turned: the editor turns and grows the model about it. */
	top: { place: Vec3; turn: readonly number[] };
	/** It stays upright whatever the hand does, held where `pivot` is (units, from the file's zero, turned). */
	free?: { grip: "palm" | "hang"; pivot: Vec3 };
	/** Of one that stands: its named parts, in the file's own units, not turned. */
	parts?: ReadonlyMap<string, Box>;
};

/** `size`: how long its longest side is to be, in units; `stands`: it is not held. */
export function readOwnThing(glb: Uint8Array, { size, stands = false, grip, front = "front", at }: { size?: number; stands?: boolean } & HeldHow = {}): OwnThing {
	const { from: start, to: end } = glbJsonRange(glb), json = JSON.parse(new TextDecoder().decode(glb.subarray(start, end))) as Gltf, lies = spaceOf(glb, end, json, worldsOf(json)), turn = turnOf(FRONTS[front][0], FRONTS[front][1], FRONTS[front][2]);
	const ends = lies && [turned(turn, lies.from), turned(turn, lies.to)], own = ends && { from: ends[0].map((value, i) => Math.min(value, ends[1][i])) as Vec3, to: ends[0].map((value, i) => Math.max(value, ends[1][i])) as Vec3 };
	const sides = own ? own.to.map((value, i) => value - own.from[i]) as Vec3 : null, longest = sides ? Math.max(...sides) : 0;
	if (!own || !sides || !(longest > 0)) throw new Error("the model shows nothing");
	const [least, most] = stands ? STANDS : HELD, scale = size ? size / longest : longest >= least && longest <= most ? 1 : (stands ? STANDS_SIZE : HELD_SIZE) / longest;
	const [width, height, depth] = sides.map((side) => side * scale), foot: Vec3 = [(own.from[0] + own.to[0]) / 2, own.from[1], (own.from[2] + own.to[2]) / 2];
	// A stick is held by its lower part, inside the fist; a flat thing at its lower edge, in front of it; anything else in between.
	const long = grip ? grip === "handle" : height > 2.6 * Math.max(width, depth) && Math.max(width, depth) < 0.22, flat = depth < 0.45 * width;
	const y = long ? -1.1 * PIXEL : flat ? -2.1 * PIXEL - depth / 2 : -0.2 * PIXEL - depth / 2, z = at !== undefined ? -at * height : long ? -Math.min(0.16, 0.3 * height) : -Math.min(PIXEL, 0.2 * height);
	const { top } = readStanding(glb), pinch = grip ? grip === "pinch" || grip === "level" : flat && !long && at === undefined && depth < 0.04 && height < 0.26 && width < 0.36;
	return {
		scale, size: [width, height, depth], foot, turn, top: { place: top.place, turn: turnIn(top.turned) }, ...(stands && { parts: partsOf(glb) }),
		...((grip === "palm" || grip === "hang") && { free: { grip, pivot: [foot[0] * scale, foot[1] * scale + height * (at ?? (grip === "palm" ? 0 : 0.97)), foot[2] * scale] as Vec3 } }),
		space: { from: [-width / 2, y - depth / 2, z], to: [width / 2, y + depth / 2, z + height], ...(grip === "handle" && { thick: thickAt(glb, turn, own.from[1] - z / scale) * scale || Math.min(width, depth, 0.06) }), ...(flat && !long && at === undefined && { edge: true }), ...(pinch && { pinch }), ...(grip === "level" && { level: true }), ...(!stands && !flat && !pinch && isRound(glb, turn, own) && { round: true }) },
		// A quarter turn about x takes the file's up to forward, and its front down along the arm.
		offset: [-foot[0] * scale, y + foot[2] * scale, z - foot[1] * scale],
	};
}

/** How thick it is at a height, in the file's own units, both as it is turned; 0 when that cannot be told. */
function thickAt(glb: Uint8Array, turn: readonly number[], height: number): number {
	const all = trianglesOf(glb), from = [Infinity, Infinity], to = [-Infinity, -Infinity];
	for (let i = 0; all && i < all.length; i += 9) {
		const corners = [0, 3, 6].map((corner) => turned(turn, [all[i + corner], all[i + corner + 1], all[i + corner + 2]]));
		for (const [a, b] of [[0, 1], [1, 2], [2, 0]].map((pair) => pair.map((corner) => corners[corner]))) if ((a[1] - height) * (b[1] - height) < 0) {
			const part = (height - a[1]) / (b[1] - a[1]);
			[a[0] + (b[0] - a[0]) * part, a[2] + (b[2] - a[2]) * part].forEach((value, axis) => { from[axis] = Math.min(from[axis], value); to[axis] = Math.max(to[axis], value); });
		}
	}
	return Math.max(0, Math.min(to[0] - from[0], to[1] - from[1]));
}

/** Whether it has no corners, seen from above. */
function isRound(glb: Uint8Array, turn: readonly number[], { from, to }: { from: Vec3; to: Vec3 }): boolean {
	const all = trianglesOf(glb), half = to.map((value, i) => (value - from[i]) / 2 || 1);
	if (!all) return false;
	for (let i = 0; i < all.length; i += 3) { const [x, , z] = turned(turn, [all[i], all[i + 1], all[i + 2]]); if (Math.hypot((x - from[0]) / half[0] - 1, (z - from[2]) / half[2] - 1) > 1.15) return false; }
	return true;
}
