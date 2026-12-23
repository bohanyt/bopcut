// A blocky character as a GLB, built from a skin picture in the common 64 × 64 box layout (or the
// older 64 × 32 one, whose left limbs reuse the right ones): head 8 × 8 × 8, body 8 × 12 × 4, arms 4 (or 3, slim) × 12 × 4 and legs 4 × 12 × 4
// pixels, each with its outer layer (hat, jacket, sleeves, trousers) a little larger and see-through
// where the skin is. The parts are named nodes with their pivots at the neck, shoulders and hips, so
// they move on their own (`part.<name>.*`) and can be posed in the preview. One pixel of the skin is
// 1/16 of a unit; the feet stand at 0 and the character faces +z (toward the camera). The skin is
// embedded as it is and sampled at its nearest texel, so pixels stay crisp.

type Vec3 = [number, number, number];
/** A box in skin pixels: its size, its place (min corner) in the part's space, and where its unwrap starts on the skin. */
type Box = { size: Vec3; min: Vec3; uv: [number, number]; inflate?: number; outer?: boolean };
type Part = { name: string; parent?: string; pivot: Vec3; boxes: Box[] };

const PX = 1 / 16;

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
	return [
		{ name: "Body", pivot: [0, 12, 0], boxes: [body, ...layer(body, [16, 32], 0.25)] },
		{ name: "Head", parent: "Body", pivot: [0, 24, 0], boxes: [head, { ...head, uv: [32, 0], inflate: 0.5, outer: true }] },
		{ name: "ArmR", parent: "Body", pivot: [-4 - arm / 2, 22, 0], boxes: [armR, ...layer(armR, [40, 32], 0.25)] },
		{ name: "ArmL", parent: "Body", pivot: [4 + arm / 2, 22, 0], boxes: [armL, ...layer(armL, [48, 48], 0.25)] },
		{ name: "LegR", pivot: [-2, 12, 0], boxes: [legR, ...layer(legR, [0, 32], 0.25)] },
		{ name: "LegL", pivot: [2, 12, 0], boxes: [legL, ...layer(legL, [0, 48], 0.25)] },
	];
}

/**
 * One box's faces with the box unwrap: top and bottom above, then right, front, left and back side by
 * side. Positions are relative to `origin` (the part's pivot), in units.
 */
function boxFaces(box: Box, origin: Vec3, texture: { width: number; height: number }, out: { pos: number[]; normal: number[]; uv: number[]; idx: number[] }): void {
	const [w, h, d] = box.size;
	const grow = box.inflate ?? 0;
	const lo = box.min.map((value, i) => (value - grow - origin[i]) * PX) as Vec3;
	const hi = box.min.map((value, i) => (value + box.size[i] + grow - origin[i]) * PX) as Vec3;
	const [u, v] = box.uv;
	const uvOf = (x: number, y: number): [number, number] => [x / texture.width, y / texture.height];
	// Each face: four corners (as [x, y, z] picks of lo/hi) and the skin rectangle's matching corners.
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
	const [x0, y0, z0] = lo;
	const [x1, y1, z1] = hi;
	// Corners in order: bottom-left, bottom-right, top-right, top-left as the face is seen from outside.
	face([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [u + d, v + d, w, h], [0, 0, 1]); // front (+z)
	face([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [u + 2 * d + w, v + d, w, h], [0, 0, -1]); // back (-z)
	face([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [u, v + d, d, h], [-1, 0, 0]); // right side (-x)
	face([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [u + d + w, v + d, d, h], [1, 0, 0]); // left side (+x)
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
	const pivots = new Map(parts.map((part) => [part.name, part.pivot]));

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
	const nodes: Record<string, unknown>[] = [{ name: "Character", children: [] as number[] }];
	const nodeIndex = new Map<string, number>();

	for (const part of parts) {
		const primitives = [false, true].flatMap((outer) => {
			const boxes = part.boxes.filter((box) => !!box.outer === outer);
			if (!boxes.length) return [];
			const geometry = { pos: [] as number[], normal: [] as number[], uv: [] as number[], idx: [] as number[] };
			for (const box of boxes) boxFaces(box, part.pivot, size, geometry);
			const pos = new Float32Array(geometry.pos);
			const min = [0, 1, 2].map((axis) => Math.min(...geometry.pos.filter((_, i) => i % 3 === axis)));
			const max = [0, 1, 2].map((axis) => Math.max(...geometry.pos.filter((_, i) => i % 3 === axis)));
			const posView = addView(new Uint8Array(pos.buffer), 34962);
			const normalView = addView(new Uint8Array(new Float32Array(geometry.normal).buffer), 34962);
			const uvView = addView(new Uint8Array(new Float32Array(geometry.uv).buffer), 34962);
			const idxView = addView(new Uint8Array(new Uint16Array(geometry.idx).buffer), 34963);
			accessors.push({ bufferView: posView, componentType: 5126, count: pos.length / 3, type: "VEC3", min, max });
			accessors.push({ bufferView: normalView, componentType: 5126, count: pos.length / 3, type: "VEC3" });
			accessors.push({ bufferView: uvView, componentType: 5126, count: geometry.uv.length / 2, type: "VEC2" });
			accessors.push({ bufferView: idxView, componentType: 5123, count: geometry.idx.length, type: "SCALAR" });
			return [{ attributes: { POSITION: accessors.length - 4, NORMAL: accessors.length - 3, TEXCOORD_0: accessors.length - 2 }, indices: accessors.length - 1, material: outer ? 1 : 0 }];
		});
		meshes.push({ name: part.name, primitives });
		const parentPivot = part.parent ? pivots.get(part.parent)! : [0, 0, 0];
		nodeIndex.set(part.name, nodes.length);
		nodes.push({ name: part.name, mesh: meshes.length - 1, translation: part.pivot.map((value, i) => (value - parentPivot[i]) * PX), children: [] as number[] });
	}
	for (const part of parts) {
		const parent = part.parent ? nodes[nodeIndex.get(part.parent)!] : nodes[0];
		(parent.children as number[]).push(nodeIndex.get(part.name)!);
	}
	for (const node of nodes) if (!(node.children as number[]).length) delete node.children;

	const image = addView(skin);
	const gltf = {
		asset: { version: "2.0", generator: "bopcut blocky character" },
		scene: 0, scenes: [{ nodes: [0] }], nodes, meshes, accessors,
		// Not unlit: the lights of a 3D scene, and the shadows on the character itself, need a lit material.
		materials: [
			{ name: "Skin", pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 1 }, alphaMode: "MASK", alphaCutoff: 0.5 },
			{ name: "Outer layer", pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 1 }, alphaMode: "MASK", alphaCutoff: 0.5, doubleSided: true },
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
