// A space that is on the timeline already, seen as a stage: who and what stands where, how large, and from where the
// camera looks. A stage has its front where the camera of the scene is, its middle between the people, and one person of
// it is as large as a person: whoever acts there has the same numbers in every scene.

import * as THREE from "three";
import { add, minus, size, turnIn, turned, turnOf, unit } from "./rig.js";
import { partName } from "./glb.js";
import { grownTrunk } from "./trunk.js";

/** Degrees somebody may lean and still act. */
const LEANS = 12;
/** What of the scene cannot be told apart from the room it is in, in a person's units. */
const LARGEST = 7;
/** Things that are told about, the nearest ones. */
const MOST_THINGS = 30;
/** How far from a thing one stops in front of it. */
const BESIDE = 0.5;
/** Places to go to, seen from the camera: from the middle of the people, in units. */
const WAYS = { left: [-1.3, 0], right: [1.3, 0], front: [0, 1.3], back: [0, -1.3], "far-left": [-4, 0], "far-right": [4, 0] };

const level = ([x, , z]) => [x, 0, z];
const headingOf = ([x, , z]) => (Math.atan2(x, z) * 180) / Math.PI;
const through = (matrix, place) => new THREE.Vector3(...place).applyMatrix4(matrix).toArray();

/**
 * Where somebody stands: the place between their feet, which way they look, how large they are made, and whether they
 * sit or lean. `matrix` brings the places of their file into the scene (units, y up); `partAt(name)` is where a part of
 * the file is there now.
 */
export function standsOf({ figure, matrix, partAt, sits }) {
	const { came, stands } = figure;
	const turn = turnIn(matrix.elements);
	const up = turned(turn, [0, 1, 0]);
	const legs = ["R", "L"].flatMap((side) => {
		const [hip, knee] = [`Leg${side}`, `Shin${side}`].map(
			(joint) => stands.has(joint) && partAt(partName(figure.file.nodes[stands.get(joint).index].name ?? "")),
		);
		return hip && knee ? [unit(minus(knee, hip))] : [];
	});
	return {
		ground: through(matrix, came.ground),
		heading: headingOf(turned(turn, turned(turnOf(0, -came.turned, 0), [0, 0, 1]))),
		scale: matrix.getMaxScaleOnAxis() / came.size,
		leans: up[1] < Math.cos((LEANS * Math.PI) / 180),
		sits: sits ?? legs.some((leg) => leg[1] > -0.5),
	};
}

/**
 * The stage for these people. `people`: each `{ name, stands }`; `around`: what else is in the scene, `{ name, box,
 * matrix, parts }` with the box of its file, or a flat clip with its `place` alone; `parts`: the boxes of its named
 * parts, when somebody does something to one; `spots`: places its file names for whoever acts there, `{ x, z, turned,
 * looks }` in its own units, as a building has them; `read(grown)`: it as a place (`readPlace` in own-place.js). `eyeAt(second)`: where the camera is, and `seen`, the second at which it
 * says where the front is.
 */
export function stageOf(people, around, { eyeAt, seen }) {
	const scale = people.reduce((sum, { stands }) => sum + stands.scale, 0) / people.length;
	const middle = level(people.reduce((sum, { stands }) => add(sum, stands.ground, 1 / people.length), [0, 0, 0]));
	const looks = minus(eyeAt(seen), middle);
	const front = Math.hypot(looks[0], looks[2]) > 0.3 * scale ? headingOf(looks) : 0;
	const where = { turned: front, x: middle[0] / scale, z: middle[2] / scale };
	const onStage = (place) => turned(turnOf(0, -front, 0), minus(place, middle)).map((each) => each / scale);

	const spots = {};
	const points = {};
	const feet = people.map(({ stands }) => onStage(stands.ground));
	const floor = Math.min(...feet.map(([, y]) => y));
	people.forEach(({ name, stands }, i) => {
		const [x, y, z] = feet[i];
		spots[name] = { x, y, z, turned: ((((stands.heading - front) % 360) + 540) % 360) - 180, ...(stands.sits && { sit: true }) };
	});

	const places = [];
	const things = around.flatMap((each) => {
		const { name, box, matrix, parts, place } = each;
		const cornersOf = ({ from, to }) =>
			Array.from({ length: 8 }, (_, corner) =>
				onStage(
					through(
						matrix,
						[0, 1, 2].map((i) => ((corner >> i) & 1 ? to : from)[i]),
					),
				),
			);
		const corners = box ? cornersOf(box) : [onStage(place)];
		const least = [0, 1, 2].map((i) => Math.min(...corners.map((corner) => corner[i])));
		const most = [0, 1, 2].map((i) => Math.max(...corners.map((corner) => corner[i])));
		const holds = ([x, , z]) => x > least[0] && x < most[0] && z > least[2] && z < most[2];
		// What all of them stand on or in is the place itself.
		const isLarge = Math.max(...most.map((side, i) => side - least[i])) > LARGEST;
		if (isLarge || feet.every(holds)) {
			if (box && feet.some(holds)) places.push(each);
			return [];
		}
		const [x, z] = [(least[0] + most[0]) / 2, (least[2] + most[2]) / 2];
		const off = (foot) => Math.hypot(foot[0] - x, foot[2] - z);
		const near = feet.filter((foot) => !holds(foot)).sort((a, b) => off(a) - off(b))[0];
		const away = off(near) || 1;
		const to = [(near[0] - x) / away, 0, (near[2] - z) / away];
		const half = [(most[0] - least[0]) / 2, 0, (most[2] - least[2]) / 2];
		// To where the way to whoever is nearest leaves its box.
		const out = Math.min(...[0, 2].map((i) => (Math.abs(to[i]) > 1e-6 ? half[i] / Math.abs(to[i]) : Number.POSITIVE_INFINITY)));
		const point = {
			x: x + to[0] * out,
			y: Math.max(least[1], Math.min(most[1], floor + 1.15, least[1] + (most[1] - least[1]) * 0.7)),
			z: z + to[2] * out,
			front: to,
		};
		if (parts && box) {
			const sides = [
				[1, 0, 0],
				[-1, 0, 0],
				[0, 0, 1],
				[0, 0, -1],
			];
			const turn = turnIn(matrix.elements);
			const own = sides.map((side) => level(turned(turnOf(0, -front, 0), turned(turn, side)))).filter((side) => size(side) > 0.5);
			point.parts = Object.fromEntries([...parts].map(([part, each]) => [part, partOf(cornersOf(each), corners, own.map(unit), to)]));
		}
		return [{ name, away, point }];
	});
	things.sort((a, b) => a.away - b.away);
	for (const { name, point } of things.slice(0, MOST_THINGS)) {
		points[name] = point;
		spots[name] = { x: point.x + point.front[0] * BESIDE, z: point.z + point.front[2] * BESIDE };
	}
	for (const { matrix, spots: own } of around) for (const [name, spot] of Object.entries(own ?? {})) spots[name] ??= spotOf(spot, matrix, onStage, front);
	const own = places.flatMap(({ name, matrix, spots: named, read }) => {
		// A building says itself where people stand in it.
		if (Object.keys(named ?? {}).length || !read) return [];
		const found = read(matrix.getMaxScaleOnAxis() / scale);
		for (const [spot, each] of Object.entries(found.spots)) spots[spot] ??= spotOf(each, matrix, onStage, front);
		return [{ ...found, name, matrix, back: matrix.clone().invert() }];
	});
	/** A place on the stage as the file of a place has it, and the other way round. */
	const within = ({ back }, [x, y, z]) => through(back, add(turned(turnOf(0, front, 0), [x * scale, y * scale, z * scale]), middle));
	const ground = own.find(({ floorAt }) => floorAt);
	/** How high the floor is at a place, for whoever comes from `level`. */
	const floorAt =
		ground &&
		((x, z, level) => {
			const [ownX, ownY, ownZ] = within(ground, [x, level, z]);
			return onStage(through(ground.matrix, [ownX, ground.floorAt(ownX, ownZ, ownY), ownZ]))[1];
		});
	const isInside = (x, z) =>
		own.every((each) => {
			const [ownX, , ownZ] = within(each, [x, 0, z]);
			return !each.walls || (Math.abs(ownX) < each.walls.side && ownZ > each.walls.back);
		});
	const centre = feet.reduce((sum, foot) => add(sum, foot, 1 / feet.length), [0, 0, 0]);
	for (const [name, [x, z]] of Object.entries(WAYS)) if (isInside(centre[0] + x, centre[2] + z)) spots[name] ??= { x: centre[0] + x, z: centre[2] + z };
	const eye = (time) => {
		const [x, y, z] = onStage(eyeAt(time));
		return { x, y, z };
	};
	return { spots, points, where, scale, eye, ...(floorAt && { floorAt }), places: own.map(({ name, spots: named }) => ({ name, spots: Object.keys(named) })) };
}

/** A place that a file names, on the stage: where one stands there, which way one looks, and at what. */
function spotOf({ x, z, y, turned: heading, looks }, matrix, onStage, front) {
	const at = onStage(through(matrix, [x, y ?? 0, z]));
	const way = turned(turnIn(matrix.elements), turned(turnOf(0, heading ?? 0, 0), [0, 0, 1]));
	const seen = looks && onStage(through(matrix, [looks.x, looks.y, looks.z]));
	return {
		x: at[0],
		z: at[2],
		...(heading !== undefined && { turned: ((((headingOf(way) - front) % 360) + 540) % 360) - 180 }),
		...(seen && { looks: { x: seen[0], y: seen[1], z: seen[2] } }),
	};
}

/** The front of a part: on the side it is nearest to, of those that look to somebody. */
function partOf(own, all, sides, to) {
	const reach = (corners, side) => Math.max(...corners.map((corner) => corner[0] * side[0] + corner[2] * side[2]));
	const wide = (side) =>
		reach(all, side) +
			reach(
				all,
				side.map((each) => -each),
			) || 1;
	const good = (side) => side[0] * to[0] + side[2] * to[2] - (2 * (reach(all, side) - reach(own, side))) / wide(side);
	return frontOfBox(own, [...sides].sort((a, b) => good(b) - good(a))[0] ?? to);
}

/** A character as large as it is beside the others of the scene. */
export function sized(own, share) {
	if (share === 1) return own;
	const grown = (place) => place.map((each) => each * share);
	const digit = ({ joints, thick }) => ({ joints: joints.map(grown), thick: thick * share });
	const { rig, legs, skull } = own;
	const { pinch, digits } = rig;
	const of = pinch?.of;
	return {
		...own,
		neck: own.neck * share,
		hips: own.hips * share,
		head: Math.max(0.6, own.head * share),
		rig: {
			...rig,
			hand: rig.hand * share,
			...(rig.finger && { finger: grown(rig.finger) }),
			...(rig.palm !== undefined && { palm: rig.palm * share }),
			...(rig.trunk && { trunk: grownTrunk(rig.trunk, share) }),
			...(pinch && {
				pinch: {
					...pinch,
					at: grown(pinch.at),
					...(of && {
						of: {
							finger: of.finger.map(grown),
							thumb: of.thumb.map(grown),
							thick: of.thick * share,
							...(of.skin && { skin: of.skin.map(grown) }),
							...(of.palm !== undefined && { palm: of.palm * share }),
						},
					}),
				},
			}),
			...(digits && {
				digits: {
					palm: digits.palm.map(grown),
					...(digits.thumb && { thumb: digit(digits.thumb) }),
					fingers: Object.fromEntries(Object.entries(digits.fingers).map(([name, each]) => [name, digit(each)])),
				},
			}),
			joints: Object.fromEntries(Object.entries(rig.joints).map(([name, joint]) => [name, { ...joint, at: grown(joint.at) }])),
		},
		...(legs && {
			legs: {
				...legs,
				...Object.fromEntries(
					["R", "L"].map((side) => [side, { hip: grown(legs[side].hip), upper: legs[side].upper * share, lower: legs[side].lower * share }]),
				),
			},
		}),
		...(skull && { skull: { from: grown(skull.from), to: grown(skull.to) } }),
	};
}

/** The middle of the side of a box that looks to `front`, by its corners. */
function frontOfBox(corners, front) {
	const middle = [0, 1, 2].map((i) => (Math.min(...corners.map((corner) => corner[i])) + Math.max(...corners.map((corner) => corner[i]))) / 2);
	const out = Math.max(...corners.map((corner) => (corner[0] - middle[0]) * front[0] + (corner[2] - middle[2]) * front[2]));
	return { x: middle[0] + front[0] * out, y: middle[1], z: middle[2] + front[2] * out, front };
}
