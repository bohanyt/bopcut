// Writes the models of these checks as .glb files, from numbers: a dice with a colour on each side, and a toy crane
// that moves. Nothing here comes from a file of anybody.

import zlib from "node:zlib";

/** A box around `at`, with hard edges, or only some of its sides: +x, -x, +y, -y, +z, -z. */
function box([w, h, d], at = [0, 0, 0], sides = [0, 1, 2, 3, 4, 5]) {
	const [places, normals, uvs, corners] = [[], [], [], []];
	for (const side of sides) {
		const axis = side >> 1;
		const sign = side % 2 ? -1 : 1;
		const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
		const first = places.length / 3;
		for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
			const place = [0, 0, 0];
			place[axis] = sign;
			place[u] = a * sign;
			place[v] = b;
			places.push(...place.map((p, i) => at[i] + (p * [w, h, d][i]) / 2));
			normals.push(...[0, 1, 2].map((i) => (i === axis ? sign : 0)));
			uvs.push((a + 1) / 2, (1 - b) / 2);
		}
		corners.push(first, first + 1, first + 2, first, first + 2, first + 3);
	}
	return { places, normals, uvs, corners };
}

/** A ball of `rings` × `rings` × 2 sides with soft normals. */
function ball(radius, rings = 24) {
	const [places, normals, corners] = [[], [], []];
	for (let i = 0; i <= rings; i++)
		for (let k = 0; k <= rings * 2; k++) {
			const [down, round] = [(Math.PI * i) / rings, (Math.PI * k) / rings];
			const n = [Math.sin(down) * Math.sin(round), Math.cos(down), Math.sin(down) * Math.cos(round)];
			normals.push(...n);
			places.push(...n.map((x) => x * radius));
			if (i < rings && k < rings * 2) {
				const [a, b] = [i * (rings * 2 + 1) + k, (i + 1) * (rings * 2 + 1) + k];
				corners.push(a, b, b + 1, a, b + 1, a + 1);
			}
		}
	return { places, normals, corners };
}

/** A small picture as PNG: rows of colours, with an opacity or without. */
export function png(rows) {
	const chunk = (name, data) => {
		const body = Buffer.concat([Buffer.from(name), data]);
		const out = Buffer.alloc(body.length + 8);
		out.writeUInt32BE(data.length, 0);
		body.copy(out, 4);
		out.writeUInt32BE(zlib.crc32(body), body.length + 4);
		return out;
	};
	const head = Buffer.alloc(13);
	head.writeUInt32BE(rows[0].length, 0);
	head.writeUInt32BE(rows.length, 4);
	head.set([8, rows[0][0].length === 4 ? 6 : 2, 0, 0, 0], 8);
	const data = Buffer.concat(rows.map((row) => Buffer.from([0, ...row.flat()])));
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(data)), chunk("IEND", Buffer.alloc(0))]);
}

/** The bytes of a .glb. `nodes[i].shapes` is a list of `[shape, material]`; animations name nodes by their place. */
function glb({ nodes, materials, animations = [], images = [], extensionsUsed, top }) {
	const [parts, bufferViews, accessors] = [[], [], []];
	let size = 0;
	const add = (bytes) => {
		const all = Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4)]);
		parts.push(all);
		bufferViews.push({ buffer: 0, byteOffset: size, byteLength: bytes.length });
		size += all.length;
		return bufferViews.length - 1;
	};
	const numbers = (values, type, wide, { isIndex = false, limits = false } = {}) => {
		const a = { bufferView: add(Buffer.from((isIndex ? Uint32Array : Float32Array).from(values).buffer)), componentType: isIndex ? 5125 : 5126, count: values.length / wide, type };
		if (limits) for (const [name, pick] of [["min", Math.min], ["max", Math.max]]) a[name] = Array.from({ length: wide }, (_, i) => Math.fround(values.filter((__, k) => k % wide === i).reduce((x, y) => pick(x, y))));
		return accessors.push(a) - 1;
	};
	const meshes = [];
	const written = nodes.map(({ shapes, ...node }) => {
		if (shapes)
			node.mesh =
				meshes.push({
					primitives: shapes.map(([shape, material]) => ({
						attributes: { POSITION: numbers(shape.places, "VEC3", 3, { limits: true }), NORMAL: numbers(shape.normals, "VEC3", 3), ...(shape.uvs && { TEXCOORD_0: numbers(shape.uvs, "VEC2", 2) }) },
						indices: numbers(shape.corners, "SCALAR", 1, { isIndex: true }),
						material,
					})),
				}) - 1;
		return node;
	});
	const json = {
		asset: { version: "2.0" },
		extensionsUsed,
		scene: 0,
		scenes: [{ nodes: top }],
		nodes: written,
		meshes,
		materials,
		...(animations.length && {
			animations: animations.map(({ name, channels }) => ({
				name,
				samplers: channels.map(({ times, values, wide }) => ({ input: numbers(times, "SCALAR", 1, { limits: true }), output: numbers(values, wide === 4 ? "VEC4" : "VEC3", wide), interpolation: "LINEAR" })),
				channels: channels.map(({ node, path }, sampler) => ({ sampler, target: { node, path } })),
			})),
		}),
		...(images.length && { images: images.map((bytes) => ({ bufferView: add(bytes), mimeType: "image/png" })), textures: images.map((_, source) => ({ source })) }),
	};
	json.accessors = accessors;
	json.bufferViews = bufferViews;
	json.buffers = [{ byteLength: size }];
	const text = Buffer.from(JSON.stringify(json));
	const said = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]);
	const word = (...values) => Buffer.from(Uint32Array.from(values).buffer);
	return Buffer.concat([word(0x46546c67, 2, 28 + said.length + size, said.length, 0x4e4f534a), said, word(size, 0x004e4942), ...parts]);
}

/** What is seen of each side of the dice: right, left, top, bottom, front, back. */
export const SIDES = { right: [0, 255, 0], left: [255, 255, 0], top: [0, 0, 255], bottom: [255, 0, 255], front: [255, 0, 0], back: [0, 255, 255] };

/** A box of 1 with a colour on each side that no light changes. It stands off the middle, 3 to the right. */
export const dice = () =>
	glb({
		nodes: [{ name: "dice", translation: [3, 0, 0], shapes: [0, 1, 2, 3, 4, 5].map((side) => [box([1, 1, 1], [0, 0, 0], [side]), side]) }],
		materials: Object.values(SIDES).map((c) => ({ pbrMetallicRoughness: { baseColorFactor: [...c.map((x) => x / 255), 1], metallicFactor: 0 }, extensions: { KHR_materials_unlit: {} } })),
		extensionsUsed: ["KHR_materials_unlit"],
		top: [0],
	});

/** A white ball, for light and shadow. */
export const plainBall = () => glb({ nodes: [{ name: "ball", shapes: [[ball(1), 0]] }], materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.8, 0.8, 0.8, 1], metallicFactor: 0, roughnessFactor: 1 } }], top: [0] });

const turned = (degrees, axis) => [0, 1, 2].map((i) => (i === axis ? Math.sin((degrees * Math.PI) / 360) : 0)).concat(Math.cos((degrees * Math.PI) / 360));

/**
 * A toy crane: a foot with a chequered plate, a mast that turns ("swing": 90 degrees in 2 s), an arm on it that goes up
 * ("lift": 30 degrees in 1 s), and a ball that hangs from the arm.
 */
export function crane() {
	const paint = (r, g, b, roughnessFactor = 0.6) => ({ pbrMetallicRoughness: { baseColorFactor: [r, g, b, 1], metallicFactor: 0, roughnessFactor } });
	const chequers = png(Array.from({ length: 8 }, (_, y) => Array.from({ length: 8 }, (__, x) => ((x + y) % 2 ? [60, 60, 70] : [235, 230, 215]))));
	return glb({
		nodes: [
			{ name: "crane", children: [1, 2] },
			{ name: "foot", shapes: [[box([2.4, 0.3, 2.4], [0, 0.15, 0]), 0]] },
			{ name: "mast", translation: [0, 0.3, 0], children: [3], shapes: [[box([0.36, 2, 0.36], [0, 1, 0]), 1], [box([0.7, 0.24, 0.7], [0, 0.12, 0]), 2]] },
			{ name: "arm", translation: [0, 1.9, 0], children: [4], shapes: [[box([1.9, 0.26, 0.26], [0.7, 0, 0]), 1], [box([0.5, 0.5, 0.5], [-0.35, 0, 0]), 2]] },
			{ name: "rope", translation: [1.5, 0, 0], children: [5], shapes: [[box([0.05, 0.7, 0.05], [0, -0.35, 0]), 2]] },
			{ name: "load", translation: [0, -0.9, 0], shapes: [[ball(0.28), 3]] },
		],
		materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.9 } }, paint(0.95, 0.55, 0.05), paint(0.05, 0.12, 0.2), paint(0.75, 0.05, 0.08, 0.25)],
		images: [chequers],
		animations: [
			{ name: "swing", channels: [{ node: 2, path: "rotation", times: [0, 1, 2], values: [0, 45, 90].flatMap((d) => turned(d, 1)), wide: 4 }] },
			{ name: "lift", channels: [{ node: 3, path: "rotation", times: [0, 1], values: [0, 30].flatMap((d) => turned(d, 2)), wide: 4 }] },
		],
		top: [0],
	});
}

/** One that keeps its shapes in another file. */
export const apart = () => Buffer.from(JSON.stringify({ asset: { version: "2.0" }, buffers: [{ uri: "https://example.com/shapes.bin", byteLength: 4 }] }));
