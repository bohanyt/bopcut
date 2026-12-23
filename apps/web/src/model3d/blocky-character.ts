// A blocky character as a GLB, built from a skin picture in the common 64 × 64 box layout (or the
// older 64 × 32 one, whose left limbs reuse the right ones): head 8 × 8 × 8, body 8 × 12 × 4, arms 4 (or 3, slim) × 12 × 4 and legs 4 × 12 × 4
// pixels, each with its outer layer (hat, jacket, sleeves, trousers) a little larger and see-through
// where the skin is. The parts are named nodes with their pivots at the neck, shoulders and hips, so
// they move on their own (`part.<name>.*`) and can be posed in the preview. The body, arms and legs bend
// at a second joint in their middle (Chest, Forearm…, Shin…): their boxes are cut into rows that follow
// both. One pixel of the skin is 1/16 of a unit; the feet stand at 0 and the character faces +z (toward
// the camera). The skin is embedded as it is and sampled at its nearest texel, so pixels stay crisp.
// The head also carries a mouth, eyelids and brows, plain shapes that wait inside it: moved forward by
// FACE_FORWARD they show on the face.
import { type Rgb, findFace, readSkin } from "./skin-face";

type Vec3 = [number, number, number];
/** A box in skin pixels: its size, its place (min corner) in the part's space, and where its unwrap starts on the skin. */
type Box = { size: Vec3; min: Vec3; uv: [number, number]; inflate?: number; outer?: boolean };
/** Where a part bends: the joint below or above its own, at a height in skin pixels, over so many pixels both ways. */
type Bend = { name: string; y: number; reach: number; /** The joint moves what is above it (the chest), not below. */ up?: boolean };
type Part = { name: string; parent?: string; pivot: Vec3; boxes: Box[]; bend?: Bend };

const PX = 1 / 16;
/** How far `part.Mouth`, `part.Eyelids` and the brows come forward (positionZ) to show. */
export const FACE_FORWARD = PX;
/** Rows a part that bends is cut into: two per skin pixel. */
const ROWS = 24;

/** The width and height of a PNG, from its header; null when the bytes are not a PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
	const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
	if (bytes.length < 24 || signature.some((value, i) => bytes[i] !== value)) return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** Whether a PNG's chunks run whole from its header to its end and include picture data (a header alone does not). */
export function pngIsWhole(bytes: Uint8Array): boolean {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let pixels = false;
	for (let offset = 8; offset + 12 <= bytes.length;) {
		const length = view.getUint32(offset);
		const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
		const end = offset + 12 + length;
		if (end > bytes.length) return false;
		if (type === "IDAT") pixels = true;
		if (type === "IEND") return pixels;
		offset = end;
	}
	return false;
}

/** The parts of the character: boxes in absolute skin pixels (feet at y 0), pivots where they turn. */
export function blockyParts({ slim = false, legacy = false }: { slim?: boolean; legacy?: boolean } = {}): Part[] {
	const arm = slim ? 3 : 4;
	const layer = (box: Box, uv: [number, number], inflate: number): Box[] => legacy ? [] : [{ ...box, uv, inflate, outer: true }];
	const head: Box = { size: [8, 8, 8], min: [-4, 24, -4], uv: [0, 0] };
	const body: Box = { size: [8, 12, 4], min: [-4, 12, -2], uv: [16, 16] };
	// The character's right side is at -x (on the viewer's left when it faces the camera).
	const armR: Box = { size: [arm, 12, 4], min: [-4 - arm, 12, -2], uv: [40, 16] };
	const armL: Box = { size: [arm, 12, 4], min: [4, 12, -2], uv: legacy ? [40, 16] : [32, 48] };
	const legR: Box = { size: [4, 12, 4], min: [-4, 0, -2], uv: [0, 16] };
	const legL: Box = { size: [4, 12, 4], min: [0, 0, -2], uv: legacy ? [0, 16] : [16, 48] };
	const elbow = (name: string): Bend => ({ name, y: 18, reach: 1.6 }), knee = (name: string): Bend => ({ name, y: 6, reach: 1.6 });
	return [
		{ name: "Body", pivot: [0, 12, 0], boxes: [body, ...layer(body, [16, 32], 0.25)], bend: { name: "Chest", y: 18, reach: 3.2, up: true } },
		{ name: "Head", parent: "Chest", pivot: [0, 24, 0], boxes: [head, { ...head, uv: [32, 0], inflate: 0.5, outer: true }] },
		{ name: "ArmR", parent: "Chest", pivot: [-4 - arm / 2, 22, 0], boxes: [armR, ...layer(armR, [40, 32], 0.25)], bend: elbow("ForearmR") },
		{ name: "ArmL", parent: "Chest", pivot: [4 + arm / 2, 22, 0], boxes: [armL, ...layer(armL, [48, 48], 0.25)], bend: elbow("ForearmL") },
		{ name: "LegR", pivot: [-2, 12, 0], boxes: [legR, ...layer(legR, [0, 32], 0.25)], bend: knee("ShinR") },
		{ name: "LegL", pivot: [2, 12, 0], boxes: [legL, ...layer(legL, [0, 48], 0.25)], bend: knee("ShinL") },
	];
}

type Geometry = { pos: number[]; normal: number[]; uv: number[]; idx: number[] };

/**
 * One box's faces with the box unwrap: top and bottom above, then right, front, left and back side by
 * side. Positions are relative to `origin` (the part's pivot), in units. The sides are cut into `rows`.
 */
function boxFaces(box: Box, origin: Vec3, texture: { width: number; height: number }, out: Geometry, rows = 1): void {
	const [w, h, d] = box.size;
	const grow = box.inflate ?? 0;
	const lo = box.min.map((value, i) => (value - grow - origin[i]) * PX) as Vec3;
	const hi = box.min.map((value, i) => (value + box.size[i] + grow - origin[i]) * PX) as Vec3;
	const [u, v] = box.uv;
	const uvOf = (x: number, y: number): [number, number] => [x / texture.width, y / texture.height];
	// Each face: four corners and the skin rectangle's matching corners.
	// Corners in order: bottom-left, bottom-right, top-right, top-left as the face is seen from outside.
	const face = (corners: Vec3[], rect: [number, number, number, number], normal: Vec3) => {
		const [rx, ry, rw, rh] = rect;
		const base = out.pos.length / 3;
		const texCorners: [number, number][] = [[rx, ry + rh], [rx + rw, ry + rh], [rx + rw, ry], [rx, ry]];
		corners.forEach((corner, i) => {
			out.pos.push(...corner);
			out.normal.push(...normal);
			out.uv.push(...uvOf(...texCorners[i]));
		});
		out.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
	};
	/** A side from (x, z) `a` to `b`, in rows from the top. */
	const side = (a: [number, number], b: [number, number], [rx, ry, rw, rh]: [number, number, number, number], normal: Vec3) => {
		for (let row = 0; row < rows; row++) {
			const top = hi[1] + ((lo[1] - hi[1]) * row) / rows, bottom = hi[1] + ((lo[1] - hi[1]) * (row + 1)) / rows;
			face([[a[0], bottom, a[1]], [b[0], bottom, b[1]], [b[0], top, b[1]], [a[0], top, a[1]]], [rx, ry + (rh * row) / rows, rw, rh / rows], normal);
		}
	};
	const [x0, y0, z0] = lo;
	const [x1, y1, z1] = hi;
	side([x0, z1], [x1, z1], [u + d, v + d, w, h], [0, 0, 1]); // front (+z)
	side([x1, z0], [x0, z0], [u + 2 * d + w, v + d, w, h], [0, 0, -1]); // back (-z)
	side([x0, z0], [x0, z1], [u, v + d, d, h], [-1, 0, 0]); // right side (-x)
	side([x1, z1], [x1, z0], [u + d + w, v + d, d, h], [1, 0, 0]); // left side (+x)
	face([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], [u + d, v, w, d], [0, 1, 0]); // top: its lower edge meets the front
	face([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [u + d + w, v, w, d], [0, -1, 0]); // bottom
}

/** The character as GLB bytes, from a skin PNG (64 × 64, or 64 × 32 for the older layout). */
export function buildBlockyCharacter(skin: Uint8Array, { slim = false }: { slim?: boolean } = {}): Uint8Array {
	const size = pngSize(skin);
	if (!size) throw new Error("the skin must be a PNG");
	if (size.width !== 64 || (size.height !== 64 && size.height !== 32)) throw new Error(`the skin must be 64 × 64 (or 64 × 32), not ${size.width} × ${size.height}`);
	if (!pngIsWhole(skin)) throw new Error("the skin PNG is cut off or has no picture data");
	const parts = blockyParts({ slim, legacy: size.height === 32 });
	const pivots = new Map<string, Vec3>(parts.flatMap(({ name, pivot, bend }): [string, Vec3][] => [[name, pivot], ...(bend ? [[bend.name, [pivot[0], bend.y, pivot[2]]] as [string, Vec3]] : [])]));

	const chunks: Uint8Array[] = [];
	const views: { byteOffset: number; byteLength: number; target?: number }[] = [];
	let offset = 0;
	const addView = (bytes: Uint8Array, target?: number) => {
		views.push({ byteOffset: offset, byteLength: bytes.byteLength, ...(target ? { target } : {}) });
		chunks.push(bytes);
		offset += Math.ceil(bytes.byteLength / 4) * 4;
		return views.length - 1;
	};
	const accessors: Record<string, unknown>[] = [];
	const meshes: Record<string, unknown>[] = [];
	const skins: Record<string, unknown>[] = [];
	const nodes: { name?: string; mesh?: number; skin?: number; translation?: number[]; children?: number[] }[] = [];
	const nodeIndex = new Map<string, number>();
	const addNode = (node: (typeof nodes)[number], parent?: string) => {
		nodes.push(node);
		if (node.name) nodeIndex.set(node.name, nodes.length - 1);
		if (parent) (nodes[nodeIndex.get(parent)!].children ??= []).push(nodes.length - 1);
	};
	/** A named joint at its pivot, in its parent's space. */
	const addJoint = (name: string, at: Vec3, parent: string, mesh?: number) => {
		const from = pivots.get(parent) ?? [0, 0, 0];
		addNode({ name, ...(mesh === undefined ? {} : { mesh }), translation: at.map((value, i) => (value - from[i]) * PX) }, parent);
	};
	const floats = (values: readonly number[], type: "SCALAR" | "VEC2" | "VEC3" | "VEC4" | "MAT4", size: number, more: object = {}, target = 34962) => {
		accessors.push({ bufferView: addView(new Uint8Array(new Float32Array(values).buffer), target), componentType: 5126, count: values.length / size, type, ...more });
		return accessors.length - 1;
	};
	const primitive = ({ pos, normal, uv, idx }: Geometry, material: number, joints?: { weights: number[] }) => {
		const stored = [...new Float32Array(pos)], along = (axis: number) => stored.filter((_, i) => i % 3 === axis);
		const attributes: Record<string, number> = {
			POSITION: floats(pos, "VEC3", 3, { min: [0, 1, 2].map((axis) => Math.min(...along(axis))), max: [0, 1, 2].map((axis) => Math.max(...along(axis))) }),
			NORMAL: floats(normal, "VEC3", 3), TEXCOORD_0: floats(uv, "VEC2", 2),
		};
		if (joints) {
			accessors.push({ bufferView: addView(new Uint8Array(joints.weights.flatMap(() => [0, 1, 0, 0])), 34962), componentType: 5121, count: joints.weights.length, type: "VEC4" });
			attributes.JOINTS_0 = accessors.length - 1;
			attributes.WEIGHTS_0 = floats(joints.weights.flatMap((second) => [1 - second, second, 0, 0]), "VEC4", 4);
		}
		accessors.push({ bufferView: addView(new Uint8Array(new Uint16Array(idx).buffer), 34963), componentType: 5123, count: idx.length, type: "SCALAR" });
		return { attributes, indices: accessors.length - 1, material };
	};

	addNode({ name: "Character" });
	const skinned: { mesh: number; skin: number }[] = [];
	for (const { name, parent = "Character", pivot, boxes, bend } of parts) {
		const primitives = [false, true].flatMap((outer) => {
			const layer = boxes.filter((box) => !!box.outer === outer);
			if (!layer.length) return [];
			const geometry: Geometry = { pos: [], normal: [], uv: [], idx: [] };
			// What bends is stored where it stands; the joints move it from there.
			for (const box of layer) boxFaces(box, bend ? [0, 0, 0] : pivot, size, geometry, bend ? ROWS : 1);
			const weights = bend && geometry.pos.filter((_, i) => i % 3 === 1).map((y) => {
				const below = Math.min(1, Math.max(0, (bend.y + bend.reach - y / PX) / (2 * bend.reach))), soft = below * below * (3 - 2 * below);
				return bend.up ? 1 - soft : soft;
			});
			return [primitive(geometry, outer ? 1 : 0, weights && { weights })];
		});
		// The mesh of a part that bends has no name: the joints are the parts.
		meshes.push(bend ? { primitives } : { name, primitives });
		addJoint(name, pivot, parent, bend ? undefined : meshes.length - 1);
		if (!bend) continue;
		addJoint(bend.name, pivots.get(bend.name)!, name);
		const inverse = [name, bend.name].flatMap((joint) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...pivots.get(joint)!.map((value) => -value * PX), 1]);
		skins.push({ inverseBindMatrices: floats(inverse, "MAT4", 16, {}, 0), joints: [nodeIndex.get(name), nodeIndex.get(bend.name)], skeleton: nodeIndex.get(name) });
		skinned.push({ mesh: meshes.length - 1, skin: skins.length - 1 });
		// The wrist, for what the character holds.
		if (name.startsWith("Arm")) addJoint(name.replace("Arm", "Hand"), [pivot[0], 13, pivot[2]], bend.name);
	}
	for (const node of skinned) addNode(node, "Character");

	// The face, for a skin whose picture can be read.
	const materials: Record<string, unknown>[] = [];
	const picture = readSkin(skin), face = picture && findFace(picture);
	if (face) {
		const neck = pivots.get("Head")!, inside = 3.1;
		/** A flat shape on the face: rectangles in squares of the face around its middle, one color. */
		const shape = (name: string, middle: [number, number], rects: [number, number, number, number][], color: Rgb) => {
			const geometry: Geometry = { pos: [], normal: [], uv: [], idx: [] };
			for (const [x, y, w, h] of rects) {
				const base = geometry.pos.length / 3;
				for (const [cx, cy] of [[x, y + h], [x + w, y + h], [x + w, y], [x, y]]) {
					geometry.pos.push((cx - middle[0]) * PX, (middle[1] - cy) * PX, 0);
					geometry.normal.push(0, 0, 1);
					geometry.uv.push(0, 0);
				}
				geometry.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
			}
			const linear = color.map((value) => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
			materials.push({ name, pbrMetallicRoughness: { baseColorFactor: [...linear, 1], metallicFactor: 0, roughnessFactor: 1 } });
			meshes.push({ name, primitives: [primitive(geometry, materials.length + 1)] });
			addJoint(name, [neck[0] - 4 + middle[0], neck[1] + 8 - middle[1], neck[2] + inside], "Head", meshes.length - 1);
		};
		const dark = (color: Rgb, share: number) => color.map((value) => value * share) as Rgb;
		const { row, rows, left, right, columns } = face.eyes;
		shape("Mouth", [4, face.mouth], [[3, face.mouth - 0.6, 2, 1.2]], [74, 20, 24]);
		shape("Eyelids", [4, row + rows / 2], [left, right].map((x): [number, number, number, number] => [x, row, columns, rows]), dark(face.skin, 0.86));
		// The character's right is on the viewer's left.
		for (const [name, x] of [["BrowR", left], ["BrowL", right]] as const) shape(name, [x + columns / 2, row - 0.35], [[x - 0.15, row - 0.7, columns + 0.3, 0.7]], dark(face.hair, 0.6));
	}

	const image = addView(skin);
	const gltf = {
		asset: { version: "2.0", generator: "bopcut blocky character" },
		scene: 0, scenes: [{ nodes: [0] }], nodes, meshes, skins, accessors,
		// Not unlit: the lights of a 3D scene, and the shadows on the character itself, need a lit material.
		materials: [
			{ name: "Skin", pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 1 }, alphaMode: "MASK", alphaCutoff: 0.5 },
			{ name: "Outer layer", pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 1 }, alphaMode: "MASK", alphaCutoff: 0.5, doubleSided: true },
			...materials,
		],
		// Nearest sampling: the skin's pixels stay crisp.
		samplers: [{ magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 }],
		textures: [{ source: 0, sampler: 0 }],
		images: [{ bufferView: image, mimeType: "image/png" }],
		buffers: [{ byteLength: offset }],
		bufferViews: views.map((view) => ({ buffer: 0, ...view })),
	};
	const bin = new Uint8Array(offset);
	for (const [i, chunk] of chunks.entries()) bin.set(chunk, views[i].byteOffset);
	const pad = (bytes: Uint8Array, fill: number) => {
		const out = new Uint8Array(Math.ceil(bytes.length / 4) * 4).fill(fill);
		out.set(bytes);
		return out;
	};
	const json = pad(new TextEncoder().encode(JSON.stringify(gltf)), 0x20);
	const data = pad(bin, 0);
	const glb = new Uint8Array(12 + 8 + json.length + 8 + data.length);
	const view = new DataView(glb.buffer);
	view.setUint32(0, 0x46546c67, true);
	view.setUint32(4, 2, true);
	view.setUint32(8, glb.length, true);
	view.setUint32(12, json.length, true);
	view.setUint32(16, 0x4e4f534a, true);
	glb.set(json, 20);
	view.setUint32(20 + json.length, data.length, true);
	view.setUint32(24 + json.length, 0x004e4942, true);
	glb.set(data, 28 + json.length);
	return glb;
}
