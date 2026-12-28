// A body moves joints that hang straight and turn about the same axes in everybody. A file has bones of its own: turned
// any way, spread arms, legs that hang on the hips. Here the movement is told in the bones of the file, so that its
// clip is keyframed and the file stays as it is.

import * as THREE from "three";
import { partName } from "./glb.js";
import { RATE, thin } from "./body.js";
import { nearestAngles } from "./rig.js";

const AXES = ["X", "Y", "Z"];
const RADIANS = Math.PI / 180;
/** How far from what is meant a straight line between two keyframes may go: degrees, and units of the file. */
const OFF = { rotation: 0.65, position: 0.002 };
/** Moments a second at which a pose is told in other bones. A straight way between two poses is a bent one there. */
const GRID = 2 * RATE;
const UP = new THREE.Vector3(0, 1, 0);

const matrixOf = ({ matrix, translation = [0, 0, 0], rotation = [0, 0, 0, 1], scale = [1, 1, 1] }) =>
	matrix
		? new THREE.Matrix4().fromArray(matrix)
		: new THREE.Matrix4().compose(new THREE.Vector3(...translation), new THREE.Quaternion(...rotation), new THREE.Vector3(...scale));
const turnOf = (degrees) => new THREE.Quaternion().setFromEuler(new THREE.Euler(...degrees.map((each) => each * RADIANS)));
const anglesOf = (turn) => {
	const { x, y, z } = new THREE.Euler().setFromQuaternion(turn);
	return [x, y, z].map((each) => each / RADIANS);
};
const rounded = (value) => Math.round(value * 1000) / 1000;

/** What a setting is at a second, by its keyframes in order of time. */
function valueAt(keys, time, rest) {
	if (!keys?.length) return rest;
	const next = keys.findIndex((key) => key.time > time + 1e-6);
	if (next === 0) return keys[0].value;
	const last = keys.at(next === -1 ? -1 : next - 1);
	if (next === -1 || last.interpolation === "hold") return last.value;
	return last.value + ((keys[next].value - last.value) * (time - last.time)) / (keys[next].time - last.time);
}

/**
 * The keyframes of the parts of a file for those of the joints that `play` answers, as a map from a setting to its rows
 * `{ time, value, interpolation }`. `figure` is the character as its file has it, `length` that of the scene,
 * and at the seconds `still` a hit lands: the frames before and after stay as they are.
 */
export function partKeys(keys, figure, { length, still = [] }) {
	const { nodes, worlds, placed } = figure.file;
	const { stands } = figure;
	const rows = new Map();
	const add = (path, key) => rows.set(path, [...(rows.get(path) ?? []), key]);
	const paths = new Map();
	for (const key of keys) paths.set(key.path, [...(paths.get(key.path) ?? []), key]);

	const base = new THREE.Matrix4().fromArray(placed);
	const parents = new Map(nodes.flatMap((node, index) => (node.children ?? []).map((child) => [child, index])));
	const jointOf = new Map([...stands].map(([name, { index }]) => [index, name]));
	/** The joint of the file above a node, and what lies between the two. */
	const aboveOf = (index) => {
		const between = new THREE.Matrix4();
		for (let at = parents.get(index); at !== undefined; at = parents.get(at)) {
			if (jointOf.has(at)) return { above: jointOf.get(at), between };
			between.premultiply(matrixOf(nodes[at]));
		}
		return { between: between.premultiply(base) };
	};
	const turnedBack = (name) => new THREE.Matrix4().fromArray(stands.get(name).turned);
	const joints = new Map(
		[...stands].map(([name, { index, place, turned, on, deep }]) => {
			const from = new THREE.Vector3(...place);
			if (on) from.sub(new THREE.Vector3(...stands.get(on).place)).applyMatrix4(turnedBack(on));
			const own = new THREE.Matrix4().multiplyMatrices(base, new THREE.Matrix4().fromArray(worlds.get(index))).setPosition(0, 0, 0);
			own.premultiply(new THREE.Matrix4().fromArray(turned)).premultiply(new THREE.Matrix4().makeScale(1 / deep, 1 / deep, 1 / deep));
			const rest = { place: new THREE.Vector3(), turn: new THREE.Quaternion(), scale: new THREE.Vector3() };
			matrixOf(nodes[index]).decompose(rest.place, rest.turn, rest.scale);
			const inTheWay = new THREE.Matrix4().makeTranslation(from).scale(new THREE.Vector3(deep, deep, deep));
			return [name, { ...aboveOf(index), on, own, rest, inTheWay, part: partName(nodes[index].name ?? "") }];
		}),
	);

	const settingsOf = (name) => {
		const [turns, places] = ["rotation", "position"].map((what) => AXES.map((axis) => paths.get(`part.${name}.${what}${axis}`)));
		return { turns, places, at: (all, time) => all.map((each) => valueAt(each, time, 0)) };
	};
	const said = new Map([...joints.keys()].map((name) => [name, settingsOf(name)]));

	/** Where every joint is on a frame, and what that is in the bones of the file: the change from how each is stored. */
	const poseAt = (time, only) => {
		const [joint3, node3] = [new Map(), new Map()];
		const changes = new Map();
		for (const [name, { on, own, inTheWay }] of joints) {
			const { turns, places, at } = said.get(name);
			const [turn, place] =
				only && only !== name
					? [
							[0, 0, 0],
							[0, 0, 0],
						]
					: [at(turns, time), at(places, time)];
			const joint = inTheWay.clone().multiply(new THREE.Matrix4().compose(new THREE.Vector3(...place), turnOf(turn), new THREE.Vector3(1, 1, 1)));
			if (on) joint.premultiply(joint3.get(on));
			joint3.set(name, joint);
			node3.set(name, joint.clone().multiply(own));
		}
		for (const [name, { above, between, rest }] of joints) {
			const parent = above ? node3.get(above).clone().multiply(between) : between.clone();
			const [place, turn, scale] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()];
			parent.invert().multiply(node3.get(name)).decompose(place, turn, scale);
			changes.set(name, { place: place.sub(rest.place).toArray(), turn: rest.turn.clone().invert().multiply(turn) });
		}
		return changes;
	};

	// A bone that turns as its joint does takes the keyframes as they are; so does whatever is no joint.
	const isSame = new Map();
	const isFixed = new Map();
	for (const [name, { above, on }] of joints) {
		isFixed.set(name, above === on);
		const test = said.get(name);
		const own = { ...test };
		said.set(name, { ...test, at: (all) => (all === test.turns ? [20, 30, -40] : [0.01, 0.02, 0.03]) });
		const { place, turn } = poseAt(0, name).get(name);
		said.set(name, own);
		isSame.set(name, above === on && turn.angleTo(turnOf([20, 30, -40])) < 1e-4 && place.every((each, i) => Math.abs(each - [0.01, 0.02, 0.03][i]) < 1e-5));
	}
	const known = (path) => /^part\.([^.]+)\.(.+)$/.exec(path) ?? [];
	for (const [path, list] of paths) {
		const [, name, what] = known(path);
		if (!name) continue;
		const joint = joints.get(name);
		if (!joint) for (const key of list) add(path, key);
		else if (isSame.get(name) || !/^(rotation|position)/.test(what)) for (const key of list) add(`part.${joint.part}.${what}`, key);
	}
	const others = [...joints.keys()].filter((name) => !isSame.get(name));
	if (!others.length) return rows;

	// What waits inside the head jumps out of it: at the moments that are said, and nowhere between them.
	for (const name of others.filter((each) => isFixed.get(each))) {
		const { places } = said.get(name);
		const { part } = joints.get(name);
		const all = places.flatMap((list) => list ?? []);
		for (const time of [...new Set(all.map((key) => key.time))].sort((a, b) => a - b)) {
			const { place } = poseAt(time, name).get(name);
			const isJump = all.some((key) => key.time === time && key.interpolation === "hold");
			AXES.forEach((axis, i) => add(`part.${part}.position${axis}`, { time, value: rounded(place[i]), ...(isJump && { interpolation: "hold" }) }));
		}
	}
	const frames = Math.max(1, Math.round(length * GRID)) + 1;
	const turns = new Map(others.map((name) => [name, []]));
	const places = new Map(others.map((name) => [name, []]));
	for (let i = 0; i < frames; i++) {
		const now = poseAt(Math.min(length, i / GRID));
		for (const name of others) {
			const { place, turn } = now.get(name);
			turns.get(name).push(nearestAngles(anglesOf(turn), turns.get(name).at(-1) ?? [0, 0, 0]));
			places.get(name).push(place);
		}
	}
	const kept = still.map((time) => Math.round(time * GRID)).filter((i) => i > 0 && i < frames - 1);
	const write = (path, values, off, digits) => {
		if (values.every((value) => Math.abs(value) < off / 4)) return;
		for (const i of [...new Set([...thin(values, off), ...kept])].sort((a, b) => a - b))
			add(path, { time: Math.round(Math.min(length, i / GRID) * 1e4) / 1e4, value: Math.round(values[i] * digits) / digits });
	};
	for (const name of others) {
		const { part } = joints.get(name);
		AXES.forEach((axis, i) => {
			write(
				`part.${part}.rotation${axis}`,
				turns.get(name).map((each) => each[i]),
				OFF.rotation,
				1e3,
			);
			if (!isFixed.get(name))
				write(
					`part.${part}.position${axis}`,
					places.get(name).map((each) => each[i]),
					OFF.position / figure.came.size,
					1e5,
				);
		});
	}
	return rows;
}

/**
 * The keyframes of the clip itself, from those of a character that stands with the place between its feet on its clip.
 * `at`: where the clip is now, in pixels, and how it is turned about the way up; `ground` and `heading`: where
 * somebody stands there, in units, and which way they look; `unit`: a pixel in units.
 */
export function clipKeys(keys, { at, ground, heading, unit, length }) {
	const list = (path) => keys.filter((key) => key.path === path).sort((a, b) => a.time - b.time);
	const [x, y, z] = AXES.map((axis) => list(`transform.position${axis}`));
	const turns = list("rotationY");
	const first = [ground[0] / unit, -ground[1] / unit, ground[2] / unit];
	const off = [at.x - first[0], at.y - first[1], at.z - first[2]];
	const rows = new Map();
	const turn = (time) => valueAt(turns, time, heading) - heading;
	if (turns.length)
		rows.set(
			"transform.rotateY",
			turns.map((key) => ({ ...key, value: rounded(at.turnY + key.value - heading) })),
		);
	if (y.length)
		rows.set(
			"transform.positionY",
			y.map((key) => ({ ...key, value: rounded(key.value + off[1]) })),
		);
	// A clip whose middle is not between the feet goes round them when they turn.
	const isCentred = Math.hypot(off[0], off[2]) < 0.5 || !turns.some((key) => Math.abs(key.value - heading) > 0.01);
	if (isCentred) {
		for (const [axis, all, i] of [
			["X", x, 0],
			["Z", z, 2],
		])
			if (all.length)
				rows.set(
					`transform.position${axis}`,
					all.map((key) => ({ ...key, value: rounded(key.value + off[i]) })),
				);
		return rows;
	}
	const frames = Math.max(1, Math.round(length * RATE)) + 1;
	const places = Array.from({ length: frames }, (_, i) => {
		const time = Math.min(length, i / RATE);
		const round = new THREE.Vector3(off[0], 0, off[2]).applyAxisAngle(UP, turn(time) * RADIANS);
		return [valueAt(x, time, first[0]) + round.x, valueAt(z, time, first[2]) + round.z];
	});
	["X", "Z"].forEach((axis, i) => {
		const values = places.map((each) => each[i]);
		rows.set(
			`transform.position${axis}`,
			thin(values, 0.8).map((frame) => ({ time: Math.round(Math.min(length, frame / RATE) * 1e4) / 1e4, value: rounded(values[frame]) })),
		);
	});
	return rows;
}

/** The keyframes as a clip has them that starts `from` seconds into the scene and lasts `length`: rows of a second of the clip, a value, and `"hold"` for one that jumps. */
export function rowsOfClip(keys, from, length, rest) {
	const inside = keys.filter(({ time }) => time > from + 1e-4 && time < from + length - 1e-4);
	const at = (time) => {
		const last = keys.findLast((key) => key.time <= time + 1e-4);
		if (!last && keys[0].interpolation === "hold" && rest !== undefined) return { interpolation: "hold", value: rest };
		const now = last ?? keys[0];
		return typeof now.value === "number" ? { ...now, value: rounded(valueAt(keys, time, now.value)) } : now;
	};
	const last = at(from + length);
	const rows = [
		{ ...at(from), time: 0 },
		...inside.map((key) => ({ ...key, time: Math.round((key.time - from) * 1e4) / 1e4 })),
		...(last.interpolation === "hold" ? [] : [{ ...last, time: length }]),
	];
	const isStill = rows.every(({ value }) => value === rows[0].value);
	return (isStill ? rows.slice(0, 1) : rows).map(({ time, value, interpolation }) => [time, value, ...(interpolation === "hold" ? ["hold"] : [])]);
}
