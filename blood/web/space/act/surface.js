// The surface of a model as numbers, for telling whether a finger is on a thing, beside it or in it: the skin of a hand,
// bone by bone, and the triangles of a thing. Read from the file alone, without three.js.
import { glbJsonRange } from "./glb.js";
import { reader, worldsOf } from "./figure.js";

const through = (m, [x, y, z]) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
const jsonOf = (glb) => {
	const { from, to } = glbJsonRange(glb);
	return { json: JSON.parse(new TextDecoder().decode(glb.subarray(from, to))), end: to };
};

/** Points at most of one bone: enough to know where its skin is. */
const POINTS = 150;
/** Faces of a mesh under which they are looked at between their corners too. */
const SPARSE = 6000;
/** Every so many of them, spread over all of it. */
function some(points) {
	const many = points.length / 3;
	if (many <= POINTS) return Float32Array.from(points);
	// The outermost ones along each axis stay, as the end of a finger is what touches.
	const kept = new Set(Array.from({ length: POINTS - 6 }, (_, i) => Math.floor((i * many) / (POINTS - 6))));
	for (const axis of [0, 1, 2])
		for (const sign of [1, -1]) {
			let best = 0;
			for (let i = 1; i < many; i++) if (sign * points[i * 3 + axis] > sign * points[best * 3 + axis]) best = i;
			kept.add(best);
		}
	return Float32Array.from([...kept].flatMap((i) => points.slice(i * 3, i * 3 + 3)));
}

/** The skin of the bones in `nodes`, each point with the bone that moves it most. */
export function skinOf(glb, nodes) {
	const { json, end } = jsonOf(glb),
		found = new Map(),
		put = (node, place) => {
			const list = found.get(node);
			if (list) list.push(...place);
			else found.set(node, [...place]);
		};
	for (const [index, { mesh, skin }] of (json.nodes ?? []).entries()) {
		const bones = skin === undefined ? undefined : json.skins?.[skin],
			binds = bones && reader(glb, end, json, bones.inverseBindMatrices);
		if (bones ? !bones.joints.some((joint) => nodes.has(joint)) : !nodes.has(index)) continue;
		for (const primitive of json.meshes?.[mesh ?? -1]?.primitives ?? []) {
			const { attributes = {}, indices } = primitive,
				[places, joints, weights] = [attributes.POSITION, attributes.JOINTS_0, attributes.WEIGHTS_0].map((each) => reader(glb, end, json, each));
			if (!places || (bones && (!joints || !weights || joints.count < places.count || weights.count < places.count))) continue;
			const known = [],
				keep = (item, node, at) => {
					known[item] = { node, at };
					put(node, at);
				};
			for (let item = 0; item < places.count; item++) {
				const place = [places.at(item, 0), places.at(item, 1), places.at(item, 2)];
				if (!bones) {
					keep(item, index, place);
					continue;
				}
				let most = 0,
					nth = -1;
				for (let i = 0; i < 4; i++)
					if (weights.at(item, i) > most) {
						most = weights.at(item, i);
						nth = joints.at(item, i);
					}
				const node = bones.joints[nth];
				if (nodes.has(node))
					keep(
						item,
						node,
						binds
							? through(
									Array.from({ length: 16 }, (_, i) => binds.at(nth, i)),
									place,
								)
							: place,
					);
			}
			// A hand of few and large faces touches with the middle of one.
			const order = indices === undefined ? undefined : reader(glb, end, json, indices),
				many = order === null ? 0 : (order?.count ?? places.count);
			if (many / 3 < SPARSE)
				for (let i = 0; i + 2 < many; i += 3) {
					const [a, b, c] = [i, i + 1, i + 2].map((corner) => known[order ? order.at(corner, 0) : corner]);
					if (a && b && c && a.node === b.node && b.node === c.node)
						for (const [p, q, r] of [
							[1, 1, 1],
							[3, 3, 0],
							[0, 3, 3],
							[3, 0, 3],
							[4, 1, 1],
							[1, 4, 1],
							[1, 1, 4],
						])
							put(
								a.node,
								a.at.map((value, axis) => (value * p + b.at[axis] * q + c.at[axis] * r) / (p + q + r)),
							);
				}
		}
	}
	return [...found].map(([node, points]) => ({ node, points: some(points) }));
}

/** Triangles at most of a thing that is looked at this closely. */
const TRIANGLES = 60_000;
/** The triangles of each of these nodes, of those that this reads. */
export function trianglesOfEach(glb, nodes) {
	const found = new Map();
	return trianglesInto(glb, (index) => {
		if (!nodes.has(index)) return undefined;
		const own = [];
		found.set(index, own);
		return own;
	})
		? new Map([...found].map(([index, own]) => [index, Float32Array.from(own)]))
		: new Map();
}
/** All triangles of a thing as its file has it, nine numbers each; null when they are stored in a way this does not read, or too many. */
export function trianglesOf(glb) {
	const all = [];
	return trianglesInto(glb, () => all) && all.length ? Float32Array.from(all) : null;
}

function trianglesInto(glb, into) {
	const { json, end } = jsonOf(glb);
	for (const [index, world] of worldsOf(json)) {
		const { mesh, skin } = json.nodes[index];
		const all = mesh === undefined ? undefined : into(index);
		if (mesh === undefined || !all) continue;
		if (skin !== undefined) return false;
		for (const primitive of json.meshes?.[mesh]?.primitives ?? []) {
			const { attributes = {}, indices, mode = 4 } = primitive,
				places = reader(glb, end, json, attributes.POSITION),
				order = indices === undefined ? undefined : reader(glb, end, json, indices);
			if (mode !== 4 || !places || order === null) return false;
			const many = order?.count ?? places.count;
			if (all.length / 9 + many / 3 > TRIANGLES) return false;
			for (let i = 0; i + 2 < many; i += 3)
				for (const corner of [i, i + 1, i + 2]) {
					const item = order ? order.at(corner, 0) : corner;
					all.push(...through(world, [places.at(item, 0), places.at(item, 1), places.at(item, 2)]));
				}
		}
	}
	return true;
}
