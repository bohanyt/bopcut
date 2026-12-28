// What a camera can see: how large the models of a scene really are, which of them hide a place from a camera, and
// which a camera would go through on its way. For the messages of `model`; see answer.js.

import * as THREE from "three";
import { Surface } from "./act/own-place.js";
import { Look } from "./look.js";
import { copyOf, pose } from "./model.js";
import { atMoment, sceneOf } from "./scene.js";
import { animationClock, isModel, modelOf } from "./settings.js";
import { standModel } from "./stand.js";

/** A line stops this far before what it goes to, in units: what is looked at does not hide itself. */
const SHORT = 0.03;
/** More triangles than this in one model are not all looked at: every so many of them are. */
const MOST = 400000;

/** The models that are seen at a second of the scene, as they stand there: `use(clip, holder)`, in units, y up. */
async function eachModel(look, second, wants, use) {
	const frame = look.frame(second);
	const { things, moments } = sceneOf(frame, isModel);
	const { unit } = look;
	const count = new Map();
	for (const { layer, places } of things) {
		if (!isModel(layer) || !wants(layer.clip)) continue;
		const { model: file } = await look.file(layer.name);
		const nth = count.get(file) ?? 0;
		count.set(file, nth + 1);
		const settings = modelOf(layer.settings.all());
		const holder = standModel(pose(copyOf(file, nth), settings, animationClock(settings, layer.seconds ?? 0)), atMoment(places, 0, moments), settings, frame, unit);
		holder.updateMatrixWorld(true);
		use(layer.clip, holder);
		holder.clear();
	}
}

/** The triangles of what is shown of a model, nine numbers each, and the box around them. */
function solidOf(clip, holder) {
	const out = [];
	const place = new THREE.Vector3();
	const box = new THREE.Box3();
	const visit = (object) => {
		if (!object.visible) return;
		const at = object.isMesh && object.geometry.attributes.position;
		if (at) {
			const index = object.geometry.index;
			const many = Math.floor((index ? index.count : at.count) / 3);
			const step = Math.max(1, Math.ceil(many / MOST));
			for (let i = 0; i < many; i += step)
				for (let k = 0; k < 3; k++) {
					// Bones and shapes that change count as they stand.
					object.getVertexPosition(index ? index.getX(i * 3 + k) : i * 3 + k, place).applyMatrix4(object.matrixWorld);
					box.expandByPoint(place);
					out.push(place.x, place.y, place.z);
				}
		}
		for (const child of object.children) visit(child);
	};
	visit(holder);
	return { clip, box, surface: new Surface(Float32Array.from(out)) };
}

/** The first of these that the straight line from one place to another goes through. */
function between(solids, a, b) {
	const way = b.clone().sub(a);
	const long = way.length();
	if (long < 1e-6) return undefined;
	const ray = new THREE.Ray(a, way.divideScalar(long));
	const met = new THREE.Vector3();
	return solids.find(({ box, surface }) => {
		if (box.isEmpty() || !(box.containsPoint(a) || (ray.intersectBox(box, met) && met.distanceTo(a) <= long))) return false;
		return surface.meets([a.x, a.y, a.z], [b.x, b.y, b.z]) !== undefined;
	});
}

/** The name that comes most often. */
const mostOf = (names) => {
	const count = new Map();
	for (const name of names) count.set(name, (count.get(name) ?? 0) + 1);
	return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
};

/**
 * `{ "car": [x, y, z, x, y, z] }`: the least and the most of the box around each of these clips at a second of the
 * scene, in its pixels, y down.
 */
export async function boxesIn({ things, from }, given) {
	const look = new Look(given);
	const { unit } = look;
	const out = {};
	try {
		await eachModel(look, from, (clip) => things.includes(clip), (clip, holder) => {
			const box = new THREE.Box3().setFromObject(holder, true);
			if (box.isEmpty()) return;
			out[clip] = [box.min.x, -box.max.y, box.min.z, box.max.x, -box.min.y, box.max.z].map((value) => Math.round((value / unit) * 10) / 10);
		});
	} finally {
		look.free();
	}
	return out;
}

/**
 * Which of `marks` each camera of `eyes` does not see, and what hides most of them: `[["0100", "crane"], …]`, 1 for one
 * that is hidden. A mark is `[second, x, y, z, whose]`, and after that the middle and the half sizes of the box it lies
 * in, when what is in that box does not count. `whose` 1 is a mark on one of the clips in `own`, which hide none of
 * these. The clips in `people` never count: `model` knows where they are.
 */
export async function clearOf({ eyes, marks, own = [], people = [] }, given) {
	const look = new Look(given);
	const { unit } = look;
	const place = ([x, y, z]) => new THREE.Vector3(x * unit, -y * unit, z * unit);
	const at = eyes.map(place);
	const found = at.map(() => marks.map(() => ""));
	try {
		for (const second of new Set(marks.map(([second]) => second))) {
			const solids = [];
			await eachModel(look, second, (clip) => !people.includes(clip), (clip, holder) => solids.push(solidOf(clip, holder)));
			const others = solids.filter(({ clip }) => !own.includes(clip));
			for (const [m, mark] of marks.entries()) {
				if (mark[0] !== second) continue;
				const seen = place(mark.slice(1, 4));
				const room = mark.length > 5 ? new THREE.Box3().setFromCenterAndSize(place(mark.slice(5, 8)), new THREE.Vector3(...mark.slice(8, 11)).multiplyScalar(2 * unit)) : null;
				for (const [e, eye] of at.entries()) {
					const way = eye.clone().sub(seen);
					const long = way.length();
					if (long < 1e-6) continue;
					way.divideScalar(long);
					const begin = seen.clone().addScaledVector(way, Math.min(long / 2, (room ? outOf(room, seen, way) : 0) + SHORT));
					found[e][m] = between(mark[4] ? others : solids, begin, eye)?.clip ?? "";
				}
			}
		}
	} finally {
		look.free();
	}
	return found.map((names) => [names.map((name) => (name ? 1 : 0)).join(""), mostOf(names.filter(Boolean))]);
}

/** How far it is from a place in a box to its side, going one way. */
function outOf(box, at, way) {
	const far = ["x", "y", "z"].map((axis) => (Math.abs(way[axis]) < 1e-9 ? Infinity : ((way[axis] > 0 ? box.max : box.min)[axis] - at[axis]) / way[axis]));
	return Math.max(0, Math.min(...far));
}

/** How often each way, a row of places, goes through something, and through what most: `[[2, "crane"], [0, ""]]`. */
export async function waysOf({ ways, people = [], from }, given) {
	const look = new Look(given);
	const { unit } = look;
	const solids = [];
	try {
		await eachModel(look, from, (clip) => !people.includes(clip), (clip, holder) => solids.push(solidOf(clip, holder)));
	} finally {
		look.free();
	}
	return ways.map((way) => {
		const places = way.map(([x, y, z]) => new THREE.Vector3(x * unit, -y * unit, z * unit));
		const met = places.slice(1).flatMap((place, i) => between(solids, places[i], place)?.clip ?? []);
		return [met.length, mostOf(met)];
	});
}
