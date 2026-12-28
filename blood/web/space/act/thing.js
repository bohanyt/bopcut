// A thing somebody made elsewhere (a GLB), made ready to be held: how large it is and how it lies
// in a hand, found from its shape. In the file it stands upright, its front to +z, as a person who shows it would hold it.
import { glbJsonRange } from "./glb.js";

import { placeOf, spaceOf, worldsOf } from "./figure.js";
import { PROPS } from "./props.js";
import { trianglesOf } from "./surface.js";
import { LEVEL, turned, turnIn, turnOf } from "./rig.js";

/** Lengths, of the longest side, that are kept: other ones are in other units. */
const HELD = [0.12, 1.6];
/** The longest side of a thing of unknown size: about a phone in a blocky hand. */
const HELD_SIZE = 0.38;
const PIXEL = 1 / 16;

/** How a hand holds something. */
const GRIPS = {
	pinch: "between thumb and fingers, by its side, as a card",
	level: "as pinch, and lying level when it is handed over, the thumb on top, as a book or money",
	edge: "between the fingers, at its lower edge",
	handle: "in the fist, as a stick or a cup's handle",
	palm: "it stands on the open palm",
	hang: "it hangs down from the hand, as a bag or keys",
};

/** Which side of the file is its front, and the turn that brings that side to +z, upright. */
const FRONTS = { front: [0, 0, 0], back: [0, 180, 0], right: [0, -90, 0], left: [0, 90, 0], top: [90, 0, 0] };

const FRONT_NAMES = Object.keys(FRONTS);

/** `size`: how long its longest side is to be, in units. */
export function readOwnThing(glb, { size, grip, front = "front", at } = {}) {
	const { from: start, to: end } = glbJsonRange(glb),
		json = JSON.parse(new TextDecoder().decode(glb.subarray(start, end))),
		lies = spaceOf(glb, end, json, worldsOf(json)),
		turn = turnOf(FRONTS[front][0], FRONTS[front][1], FRONTS[front][2]);
	const ends = lies && [turned(turn, lies.from), turned(turn, lies.to)],
		own = ends && { from: ends[0].map((value, i) => Math.min(value, ends[1][i])), to: ends[0].map((value, i) => Math.max(value, ends[1][i])) };
	const sides = own ? own.to.map((value, i) => value - own.from[i]) : null,
		longest = sides ? Math.max(...sides) : 0;
	if (!own || !sides || !(longest > 0)) throw new Error("the model shows nothing");
	const [least, most] = HELD,
		scale = size ? size / longest : longest >= least && longest <= most ? 1 : HELD_SIZE / longest;
	const [width, height, depth] = sides.map((side) => side * scale),
		foot = [(own.from[0] + own.to[0]) / 2, own.from[1], (own.from[2] + own.to[2]) / 2];
	// A stick is held by its lower part, inside the fist; a flat thing at its lower edge, in front of it; anything else in between.
	const long = grip ? grip === "handle" : height > 2.6 * Math.max(width, depth) && Math.max(width, depth) < 0.22,
		flat = depth < 0.45 * width;
	const y = long ? -1.1 * PIXEL : flat ? -2.1 * PIXEL - depth / 2 : -0.2 * PIXEL - depth / 2,
		z = at !== undefined ? -at * height : long ? -Math.min(0.16, 0.3 * height) : -Math.min(PIXEL, 0.2 * height);
	const roots = json.scenes?.[json.scene ?? 0]?.nodes ?? [],
		only = roots.length === 1 ? worldsOf(json).get(roots[0]) : undefined,
		pinch = grip ? grip === "pinch" || grip === "level" : flat && !long && at === undefined && depth < 0.04 && height < 0.26 && width < 0.36;
	return {
		scale,
		size: [width, height, depth],
		foot,
		turn,
		// Its one top node: a clip turns and grows a model about that.
		top: only ? { place: placeOf(only), turn: turnIn(only) } : { place: [0, 0, 0], turn: LEVEL },
		...((grip === "palm" || grip === "hang") && {
			free: { grip, pivot: [foot[0] * scale, foot[1] * scale + height * (at ?? (grip === "palm" ? 0 : 0.97)), foot[2] * scale] },
		}),
		space: {
			from: [-width / 2, y - depth / 2, z],
			to: [width / 2, y + depth / 2, z + height],
			...(grip === "handle" && { thick: thickAt(glb, turn, own.from[1] - z / scale) * scale || Math.min(width, depth, 0.06) }),
			...(flat && !long && at === undefined && { edge: true }),
			...(pinch && { pinch }),
			...(grip === "level" && { level: true }),
			...(!flat && !pinch && isRound(glb, turn, own) && { round: true }),
		},
		// A quarter turn about x takes the file's up to forward, and its front down along the arm.
		offset: [-foot[0] * scale, y + foot[2] * scale, z - foot[1] * scale],
	};
}

/** How thick it is at a height, in the file's own units, both as it is turned; 0 when that cannot be told. */
function thickAt(glb, turn, height) {
	const all = trianglesOf(glb),
		from = [Infinity, Infinity],
		to = [-Infinity, -Infinity];
	for (let i = 0; all && i < all.length; i += 9) {
		const corners = [0, 3, 6].map((corner) => turned(turn, [all[i + corner], all[i + corner + 1], all[i + corner + 2]]));
		for (const [a, b] of [
			[0, 1],
			[1, 2],
			[2, 0],
		].map((pair) => pair.map((corner) => corners[corner])))
			if ((a[1] - height) * (b[1] - height) < 0) {
				const part = (height - a[1]) / (b[1] - a[1]);
				[a[0] + (b[0] - a[0]) * part, a[2] + (b[2] - a[2]) * part].forEach((value, axis) => {
					from[axis] = Math.min(from[axis], value);
					to[axis] = Math.max(to[axis], value);
				});
			}
	}
	return Math.max(0, Math.min(to[0] - from[0], to[1] - from[1]));
}

/** Whether it has no corners, seen from above. */
function isRound(glb, turn, { from, to }) {
	const all = trianglesOf(glb),
		half = to.map((value, i) => (value - from[i]) / 2 || 1);
	if (!all) return false;
	for (let i = 0; i < all.length; i += 3) {
		const [x, , z] = turned(turn, [all[i], all[i + 1], all[i + 2]]);
		if (Math.hypot((x - from[0]) / half[0] - 1, (z - from[2]) / half[2] - 1) > 1.15) return false;
	}
	return true;
}

const NAME = /^[\p{L}\p{N}_-]{1,40}$/u;
const FIELDS = ["name", "media", "size", "grip", "at", "front"];

/** The `things` of a message, and what is wrong with them. `taken`: the names of everybody and everything there. */
export function readThings(input, taken) {
	if (input === undefined) return { things: [], problems: [] };
	if (!Array.isArray(input)) return { things: [], problems: ["things: a list of {name, media, size?}"] };
	const problems = [];
	const seen = new Set([...taken, ...PROPS].map((name) => name.toLowerCase()));
	const things = input.flatMap((raw, i) => {
		const label = `things[${i}]`;
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
			problems.push(`${label}: an object {name, media, size?}`);
			return [];
		}
		for (const key of Object.keys(raw)) if (key !== "model" && !FIELDS.includes(key)) problems.push(`${label} has no ${key}: it takes ${FIELDS.join(", ")}`);
		const { name, media, model = media, size, grip, at, front } = raw;
		if (typeof name !== "string" || !NAME.test(name)) {
			problems.push(`${label}.name: one word of letters, digits, - or _`);
			return [];
		}
		if (seen.has(name.toLowerCase()))
			problems.push(
				`${label}.name: ${name} is ${PROPS.some((prop) => prop.toLowerCase() === name.toLowerCase()) ? "a thing characters have themselves" : "in this scene already"}. Take another name`,
			);
		seen.add(name.toLowerCase());
		if (typeof model !== "string" || !model) {
			problems.push(`${label}.media: a 3D model of the project's files`);
			return [];
		}
		if (size !== undefined && !(typeof size === "number" && size >= 0.02 && size <= 30))
			problems.push(`${label}.size: how long its longest side is, 0.02 to 30; a person is 1.9 tall, a phone 0.38`);
		if (at !== undefined && !(typeof at === "number" && at >= 0 && at <= 1)) problems.push(`${label}.at: how far up from its foot it is held, 0 to 1`);
		if (grip !== undefined && !Object.hasOwn(GRIPS, grip))
			problems.push(
				`${label}.grip: ${Object.entries(GRIPS)
					.map((each) => `${each[0]} (${each[1]})`)
					.join(", ")}`,
			);
		if (front !== undefined && !FRONT_NAMES.includes(front))
			problems.push(`${label}.front: which side of the file is its front, one of ${FRONT_NAMES.join(", ")}`);
		return [{ name, model, size, grip, at, front }];
	});
	return { things, problems };
}
