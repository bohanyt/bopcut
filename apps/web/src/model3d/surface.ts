// The surface of a model as numbers, for telling whether a finger is on a thing, beside it or in it: the skin of a hand,
// bone by bone, and the triangles of a thing. Read from the file alone, without three.js.
import { glbJsonRange } from "./bones";
import { type Gltf, reader, type Vec3, worldsOf } from "./own-character";

/** Skin that goes with one bone: some of its points, in the space of that bone, as numbers x, y, z. */
export type Skin = { node: number; points: Float32Array };
type Matrix = readonly number[];
const through = (m: Matrix, [x, y, z]: Vec3): Vec3 => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
const jsonOf = (glb: Uint8Array): { json: Gltf; end: number } => { const { from, to } = glbJsonRange(glb); return { json: JSON.parse(new TextDecoder().decode(glb.subarray(from, to))) as Gltf, end: to }; };

/** Points at most of one bone: enough to know where its skin is. */
const POINTS = 150;
/** Faces of a mesh under which they are looked at between their corners too. */
const SPARSE = 6000;
/** Every so many of them, spread over all of it. */
function some(points: number[]): Float32Array {
	const many = points.length / 3;
	if (many <= POINTS) return Float32Array.from(points);
	// The outermost ones along each axis stay, as the end of a finger is what touches.
	const kept = new Set<number>(Array.from({ length: POINTS - 6 }, (_, i) => Math.floor((i * many) / (POINTS - 6))));
	for (const axis of [0, 1, 2]) for (const sign of [1, -1]) { let best = 0; for (let i = 1; i < many; i++) if (sign * points[i * 3 + axis] > sign * points[best * 3 + axis]) best = i; kept.add(best); }
	return Float32Array.from([...kept].flatMap((i) => points.slice(i * 3, i * 3 + 3)));
}

/** The skin of the bones in `nodes`, each point with the bone that moves it most. */
export function skinOf(glb: Uint8Array, nodes: ReadonlySet<number>): Skin[] {
	const { json, end } = jsonOf(glb), found = new Map<number, number[]>(), put = (node: number, place: Vec3) => { const list = found.get(node); if (list) list.push(...place); else found.set(node, [...place]); };
	for (const [index, { mesh, skin }] of (json.nodes ?? []).entries()) {
		const bones = skin === undefined ? undefined : json.skins?.[skin], binds = bones && reader(glb, end, json, bones.inverseBindMatrices);
		if (bones ? !bones.joints.some((joint) => nodes.has(joint)) : !nodes.has(index)) continue;
		for (const primitive of json.meshes?.[mesh ?? -1]?.primitives ?? []) {
			const { attributes = {}, indices } = primitive as { attributes?: Record<string, number>; indices?: number }, [places, joints, weights] = [attributes.POSITION, attributes.JOINTS_0, attributes.WEIGHTS_0].map((each) => reader(glb, end, json, each));
			if (!places || (bones && (!joints || !weights || joints.count < places.count || weights.count < places.count))) continue;
			const known: ({ node: number; at: Vec3 } | undefined)[] = [], keep = (item: number, node: number, at: Vec3) => { known[item] = { node, at }; put(node, at); };
			for (let item = 0; item < places.count; item++) {
				const place: Vec3 = [places.at(item, 0), places.at(item, 1), places.at(item, 2)];
				if (!bones) { keep(item, index, place); continue; }
				let most = 0, nth = -1;
				for (let i = 0; i < 4; i++) if (weights!.at(item, i) > most) { most = weights!.at(item, i); nth = joints!.at(item, i); }
				const node = bones.joints[nth];
				if (nodes.has(node)) keep(item, node, binds ? through(Array.from({ length: 16 }, (_, i) => binds.at(nth, i)), place) : place);
			}
			// A hand of few and large faces touches with the middle of one.
			const order = indices === undefined ? undefined : reader(glb, end, json, indices), many = order === null ? 0 : (order?.count ?? places.count);
			if (many / 3 < SPARSE) for (let i = 0; i + 2 < many; i += 3) {
				const [a, b, c] = [i, i + 1, i + 2].map((corner) => known[order ? order.at(corner, 0) : corner]);
				if (a && b && c && a.node === b.node && b.node === c.node) for (const [p, q, r] of [[1, 1, 1], [3, 3, 0], [0, 3, 3], [3, 0, 3], [4, 1, 1], [1, 4, 1], [1, 1, 4]]) put(a.node, a.at.map((value, axis) => (value * p + b.at[axis] * q + c.at[axis] * r) / (p + q + r)) as Vec3);
			}
		}
	}
	return [...found].map(([node, points]) => ({ node, points: some(points) }));
}

/** Triangles at most of a thing that is looked at this closely. */
const TRIANGLES = 60_000;
/** All triangles of a thing as its file has it, nine numbers each; null when they are stored in a way this does not read, or too many. */
export function trianglesOf(glb: Uint8Array): Float32Array | null { const all: number[] = []; return trianglesInto(glb, () => all) && all.length ? Float32Array.from(all) : null; }
/** The triangles of each of these nodes, of those that this reads. */
export function trianglesOfEach(glb: Uint8Array, nodes: ReadonlySet<number>): Map<number, Float32Array> {
	const found = new Map<number, number[]>();
	return trianglesInto(glb, (index) => { if (!nodes.has(index)) return undefined; const own: number[] = []; found.set(index, own); return own; }) ? new Map([...found].map(([index, own]) => [index, Float32Array.from(own)])) : new Map();
}
function trianglesInto(glb: Uint8Array, into: (node: number) => number[] | undefined): boolean {
	const { json, end } = jsonOf(glb);
	for (const [index, world] of worldsOf(json)) {
		const { mesh, skin } = json.nodes![index];
		const all = mesh === undefined ? undefined : into(index);
		if (mesh === undefined || !all) continue;
		if (skin !== undefined) return false;
		for (const primitive of json.meshes?.[mesh]?.primitives ?? []) {
			const { attributes = {}, indices, mode = 4 } = primitive as { attributes?: Record<string, number>; indices?: number; mode?: number }, places = reader(glb, end, json, attributes.POSITION), order = indices === undefined ? undefined : reader(glb, end, json, indices);
			if (mode !== 4 || !places || order === null) return false;
			const many = order?.count ?? places.count;
			if (all.length / 9 + many / 3 > TRIANGLES) return false;
			for (let i = 0; i + 2 < many; i += 3) for (const corner of [i, i + 1, i + 2]) { const item = order ? order.at(corner, 0) : corner; all.push(...through(world, [places.at(item, 0), places.at(item, 1), places.at(item, 2)])); }
		}
	}
	return true;
}

/** Cells along the longest side. */
const CELLS = 24;
/** Fewer triangles than this are all looked at. */
const FEW = 200;
/** A surface that is asked how far something is from it. */
export class Surface {
	readonly from: Vec3; readonly to: Vec3;
	private readonly cell: number; private readonly many: Vec3;
	private readonly near = new Map<number, number[]>();
	constructor(private readonly triangles: Float32Array) {
		const from: Vec3 = [Infinity, Infinity, Infinity], to: Vec3 = [-Infinity, -Infinity, -Infinity];
		triangles.forEach((value, i) => { from[i % 3] = Math.min(from[i % 3], value); to[i % 3] = Math.max(to[i % 3], value); });
		this.from = from; this.to = to;
		this.cell = Math.max(...to.map((value, i) => value - from[i])) / CELLS || 1;
		this.many = to.map((value, i) => Math.floor((value - from[i]) / this.cell) + 1) as Vec3;
		for (let at = 0; at < triangles.length; at += 9) {
			const range = [0, 1, 2].map((axis) => { const own = [triangles[at + axis], triangles[at + 3 + axis], triangles[at + 6 + axis]]; return [this.cellOf(Math.min(...own), axis), this.cellOf(Math.max(...own), axis)]; });
			this.cells(range, (key) => { const list = this.near.get(key); if (list) list.push(at); else this.near.set(key, [at]); });
		}
	}
	private cellOf(value: number, axis: number): number { return Math.min(this.many[axis] - 1, Math.max(0, Math.floor((value - this.from[axis]) / this.cell))); }
	private cells(range: readonly (readonly number[])[], each: (key: number) => void): void {
		for (let x = range[0][0]; x <= range[0][1]; x++) for (let y = range[1][0]; y <= range[1][1]; y++) for (let z = range[2][0]; z <= range[2][1]; z++) each((x * this.many[1] + y) * this.many[2] + z);
	}
	/** How far a point is from it, `most` when it is further. */
	distance(point: Vec3, most: number): number {
		if (point.some((value, axis) => value < this.from[axis] - most || value > this.to[axis] + most)) return most;
		let best = most * most;
		if (this.triangles.length < FEW * 9) { for (let at = 0; at < this.triangles.length; at += 9) best = Math.min(best, squareTo(point, this.triangles, at)); return Math.sqrt(best); }
		const seen = new Set<number>();
		this.cells([0, 1, 2].map((axis) => [this.cellOf(point[axis] - most, axis), this.cellOf(point[axis] + most, axis)]), (key) => {
			for (const at of this.near.get(key) ?? []) if (!seen.has(at)) { seen.add(at); best = Math.min(best, squareTo(point, this.triangles, at)); }
		});
		return Math.sqrt(best);
	}
	/** Whether a point is inside of what it encloses, seen along two of its sides; never for a surface that is open there. */
	inside(point: Vec3): boolean {
		if (point.some((value, axis) => value <= this.from[axis] || value >= this.to[axis])) return false;
		return [0, 1].every((axis) => {
			const [b, c] = [(axis + 1) % 3, (axis + 2) % 3], seen = new Set<number>(), range = [0, 0, 0].map((_, i) => (i === axis ? [0, this.many[i] - 1] : [this.cellOf(point[i], i), this.cellOf(point[i], i)]));
			let [before, behind] = [0, 0];
			// A hair aside, so that it does not go through an edge that two triangles share.
			const [p, q] = [point[b] + this.cell * 1.3e-4, point[c] + this.cell * 2.7e-4];
			this.cells(range, (key) => {
				for (const at of this.near.get(key) ?? []) {
					if (seen.has(at)) continue;
					seen.add(at);
					const t = this.triangles, [x0, y0, x1, y1, x2, y2] = [t[at + b], t[at + c], t[at + 3 + b], t[at + 3 + c], t[at + 6 + b], t[at + 6 + c]], area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
					if (Math.abs(area) < 1e-14) continue;
					const u = ((p - x0) * (y2 - y0) - (x2 - x0) * (q - y0)) / area, v = ((x1 - x0) * (q - y0) - (p - x0) * (y1 - y0)) / area;
					if (u < 0 || v < 0 || u + v > 1) continue;
					if (t[at + axis] + u * (t[at + 3 + axis] - t[at + axis]) + v * (t[at + 6 + axis] - t[at + axis]) > point[axis]) behind++; else before++;
				}
			});
			return before % 2 === 1 && behind % 2 === 1;
		});
	}
}

/** The square of how far a point is from the triangle at `at`. */
function squareTo([x, y, z]: Vec3, t: Float32Array, at: number): number {
	const ab: Vec3 = [t[at + 3] - t[at], t[at + 4] - t[at + 1], t[at + 5] - t[at + 2]], ac: Vec3 = [t[at + 6] - t[at], t[at + 7] - t[at + 1], t[at + 8] - t[at + 2]], ap: Vec3 = [x - t[at], y - t[at + 1], z - t[at + 2]];
	const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], [d1, d2] = [dot(ab, ap), dot(ac, ap)], [bb, cc, bc] = [dot(ab, ab), dot(ac, ac), dot(ab, ac)];
	const off = (v: number, w: number) => (ap[0] - ab[0] * v - ac[0] * w) ** 2 + (ap[1] - ab[1] * v - ac[1] * w) ** 2 + (ap[2] - ab[2] * v - ac[2] * w) ** 2, clamp = (value: number) => Math.min(1, Math.max(0, value));
	const whole = bb * cc - bc * bc;
	if (whole > 1e-20) { const v = (cc * d1 - bc * d2) / whole, w = (bb * d2 - bc * d1) / whole; if (v >= 0 && w >= 0 && v + w <= 1) return off(v, w); }
	// Its nearest place is on one of the three sides.
	const side = bb + cc - 2 * bc, s = clamp(side > 1e-20 ? (d2 - d1 + bb - bc) / side : 0);
	return Math.min(off(clamp(bb > 1e-20 ? d1 / bb : 0), 0), off(0, clamp(cc > 1e-20 ? d2 / cc : 0)), off(1 - s, s));
}
