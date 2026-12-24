// A thing somebody made elsewhere (a GLB), made ready to be held or to stand in a scene: how large it is and how it lies
// in a hand, found from its shape. In the file it stands upright, its front to +z, as a person who shows it would hold it.
import { glbJsonRange } from "./bones";
import type { Space } from "./blocky-props";
import { type Gltf, spaceOf, type Vec3, worldsOf } from "./own-character";

/** Lengths, of the longest side, that are kept: other ones are in other units. */
const HELD = [0.12, 1.6] as const, STANDS = [0.12, 12] as const;
/** The longest side of a thing of unknown size: about a phone in a blocky hand, and as tall as a person. */
const HELD_SIZE = 0.38, STANDS_SIZE = 1.8;
const PIXEL = 1 / 16;

export type OwnThing = {
	/** What its own size is multiplied by. */
	scale: number;
	/** The space it takes in a hand (see propBoxes: x to the holder's left, y up along the hanging arm, z forward), and what is added to a place in the file, scaled and turned a quarter about x, to get there. */
	space: Space; offset: Vec3;
	/** Its width, height and depth, in units; and the middle of its foot, in the file's own units. */
	size: Vec3; foot: Vec3;
};

/** `size`: how long its longest side is to be, in units; `stands`: it is not held. */
export function readOwnThing(glb: Uint8Array, { size, stands = false }: { size?: number; stands?: boolean } = {}): OwnThing {
	const { from: start, to: end } = glbJsonRange(glb), json = JSON.parse(new TextDecoder().decode(glb.subarray(start, end))) as Gltf, own = spaceOf(glb, end, json, worldsOf(json));
	const sides = own ? own.to.map((value, i) => value - own.from[i]) as Vec3 : null, longest = sides ? Math.max(...sides) : 0;
	if (!own || !sides || !(longest > 0)) throw new Error("the model shows nothing");
	const [least, most] = stands ? STANDS : HELD, scale = size ? size / longest : longest >= least && longest <= most ? 1 : (stands ? STANDS_SIZE : HELD_SIZE) / longest;
	const [width, height, depth] = sides.map((side) => side * scale), foot: Vec3 = [(own.from[0] + own.to[0]) / 2, own.from[1], (own.from[2] + own.to[2]) / 2];
	// A stick is held by its lower part, inside the fist; a flat thing at its lower edge, in front of it; anything else in between.
	const long = height > 2.6 * Math.max(width, depth) && Math.max(width, depth) < 0.22, flat = depth < 0.45 * width;
	const y = long ? -1.1 * PIXEL : flat ? -2.1 * PIXEL - depth / 2 : -0.2 * PIXEL - depth / 2, z = long ? -Math.min(0.16, 0.3 * height) : -Math.min(PIXEL, 0.2 * height);
	return {
		scale, size: [width, height, depth], foot,
		space: { from: [-width / 2, y - depth / 2, z], to: [width / 2, y + depth / 2, z + height] },
		// A quarter turn about x takes the file's up to forward, and its front down along the arm.
		offset: [-foot[0] * scale, y + foot[2] * scale, z - foot[1] * scale],
	};
}
