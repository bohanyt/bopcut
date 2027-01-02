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
function glb({ nodes, materials, animations = [], images = [], extensionsUsed, extensions, top }) {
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
		extensions,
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
	return fileOf(json, Buffer.concat(parts));
}

const word = (...values) => Buffer.from(Uint32Array.from(values).buffer);

function fileOf(json, numbers) {
	const [text, rest] = [[Buffer.from(JSON.stringify(json)), 32], [numbers, 0]].map(([bytes, filler]) => Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4, filler)]));
	return Buffer.concat([word(0x46546c67, 2, 28 + text.length + rest.length, text.length, 0x4e4f534a), text, word(rest.length, 0x004e4942), rest]);
}

/**
 * A place of one's own: boxes that are named parts, `[name, size, middle]`, and empties, `[name, place]`. Without any it
 * is a hall 10 wide and 8 deep, open to the front and to the sky, with a door in its back wall, a table and a low stage.
 */
export const hall = (parts = HALL, empties = [["Window", [-4.5, 1.5, 1]], ["Corner", [4, 0, 3]]]) =>
	glb({
		nodes: [{ name: "Hall", children: [...parts, ...empties].map((_, i) => i + 1) }, ...parts.map(([name, size, middle]) => ({ name, translation: middle, shapes: [[box(size), 0]] })), ...empties.map(([name, translation]) => ({ name, translation }))],
		materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.7, 0.7, 0.7, 1], metallicFactor: 0 } }],
		top: [0],
	});
const HALL = [
	["Floor", [10, 0.2, 8], [0, -0.1, 0]],
	["WallBack", [10, 3, 0.2], [0, 1.5, -4.1]],
	["WallLeft", [0.2, 3, 8], [-5.1, 1.5, 0]],
	["WallRight", [0.2, 3, 8], [5.1, 1.5, 0]],
	["Door", [1, 2, 0.1], [2, 1, -3.95]],
	["Table", [1.6, 0.8, 0.8], [-3, 0.4, -1]],
	["Stage", [3, 0.4, 2], [0, 0.2, -2.5]],
];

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

/** A small box with a lamp of its own above it. */
export const lamp = () =>
	glb({
		nodes: [{ name: "stand", children: [1], shapes: [[box([0.4, 0.4, 0.4]), 0]] }, { name: "lamp", translation: [0, 1, 0], extensions: { KHR_lights_punctual: { light: 0 } } }],
		materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.3, 0.3, 0.3, 1], metallicFactor: 0 } }],
		extensionsUsed: ["KHR_lights_punctual"],
		extensions: { KHR_lights_punctual: { lights: [{ type: "point", intensity: 20 }] } },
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

const times = ([a, b, c, d], [e, f, g, h]) => [d * e + a * h + b * g - c * f, d * f - a * g + b * h + c * e, d * g + a * f - b * e + c * h, d * h - a * e - b * f - c * g];
const through = (q, v) => times(times(q, [...v, 0]), [-q[0], -q[1], -q[2], q[3]]).slice(0, 3);

/** Where the joints of a made-up person are, from between the feet, each with the one it hangs on: all in one piece at rest, arms and legs straight down. */
const JOINTS = {
	Body: [null, [0, 0.8, 0]],
	Chest: ["Body", [0, 1.05, 0]],
	Head: ["Chest", [0, 1.5, 0]],
	Mouth: ["Head", [0, 1.62, 0.14]],
	ArmR: ["Chest", [-0.3, 1.4, 0]],
	ForearmR: ["ArmR", [-0.3, 1.1, 0]],
	HandR: ["ForearmR", [-0.3, 0.8, 0]],
	ArmL: ["Chest", [0.3, 1.4, 0]],
	ForearmL: ["ArmL", [0.3, 1.1, 0]],
	HandL: ["ForearmL", [0.3, 0.8, 0]],
	LegR: ["Body", [-0.12, 0.76, 0]],
	ShinR: ["LegR", [-0.12, 0.4, 0]],
	LegL: ["Body", [0.12, 0.76, 0]],
	ShinL: ["LegL", [0.12, 0.4, 0]],
};
const LIMBS = {
	Body: [[0.42, 0.3, 0.24], [0, 0.12, 0]],
	Chest: [[0.44, 0.42, 0.26], [0, 0.2, 0]],
	Head: [[0.4, 0.42, 0.4], [0, 0.22, 0]],
	Mouth: [[0.14, 0.05, 0.02], [0, 0, 0]],
	Arm: [[0.13, 0.32, 0.13], [0, -0.15, 0]],
	Forearm: [[0.12, 0.3, 0.12], [0, -0.15, 0]],
	Hand: [[0.12, 0.14, 0.12], [0, -0.07, 0]],
	Leg: [[0.17, 0.38, 0.17], [0, -0.18, 0]],
	Shin: [[0.15, 0.4, 0.15], [0, -0.2, 0]],
};

/**
 * A person made of boxes. `bones`: "straight", where every joint stands as the world does and has its own name, or
 * "odd", as other programs leave them: each joint turned some way of its own, under a name of its own, and the whole
 * file `size` times as large. `holds`: things it has in its right hand, by name.
 */
export function person({ bones = "straight", size = 1, holds = [] } = {}) {
	const names = Object.keys(JOINTS);
	const isOdd = bones === "odd";
	const turnOf = Object.fromEntries(names.map((name, i) => [name, isOdd ? times(turned(35 + 47 * i, 0), times(turned(20 + 61 * i, 1), turned(15 + 83 * i, 2))) : [0, 0, 0, 1]]));
	const back = ([x, y, z, w]) => [-x, -y, -z, w];
	const nodes = names.map((name) => {
		const [on, at] = JOINTS[name];
		const above = on ? turnOf[on] : [0, 0, 0, 1];
		const from = on ? JOINTS[on][1] : [0, 0, 0];
		const children = names.filter((each) => JOINTS[each][0] === name).map((each) => names.indexOf(each) + 1);
		return {
			name: isOdd ? `rig ${name}` : name,
			translation: through(
				back(above),
				at.map((value, i) => (value - from[i]) * size),
			),
			rotation: times(back(above), turnOf[name]),
			children: [...children, names.length + 1 + names.indexOf(name)],
		};
	});
	const skins = names.map((name) => {
		const [wide, at] = LIMBS[name.replace(/[RL]$/, "")];
		return {
			name: `skin of ${name}`,
			rotation: back(turnOf[name]),
			shapes: [
				[
					box(
						wide.map((value) => value * size),
						at.map((value) => value * size),
					),
					name === "Mouth" ? 2 : /^(Leg|Shin)/.test(name) ? 1 : 0,
				],
			],
		};
	});
	const held = holds.map((name) => ({ name, rotation: back(turnOf.HandR), shapes: [[box([0.2, 0.05, 0.36].map((value) => value * size), [0, -0.16 * size, 0.12 * size]), 2]] }));
	nodes[names.indexOf("HandR")].children.push(...held.map((_, i) => 1 + 2 * names.length + i));
	const paint = (r, g, b) => ({ pbrMetallicRoughness: { baseColorFactor: [r, g, b, 1], metallicFactor: 0, roughnessFactor: 0.8 } });
	return glb({ nodes: [{ name: "somebody", children: [1] }, ...nodes, ...skins, ...held], materials: [paint(0.85, 0.6, 0.3), paint(0.2, 0.3, 0.6), paint(0.4, 0.05, 0.05)], top: [0] });
}
/** What the joints of an odd one are called, as "characters" of a script says it. */
export const ODD_PARTS = Object.fromEntries(Object.keys(JOINTS).map((name) => [name, `rig ${name}`]));

/** One that keeps its shapes in another file. */
export const apart = () => Buffer.from(JSON.stringify({ asset: { version: "2.0" }, buffers: [{ uri: "https://example.com/shapes.bin", byteLength: 4 }] }));

/** The corners of a brick, 2 wide and 1 high and deep, three for each triangle: the shape of all the kinds below. */
function brick() {
	const { places, corners } = box([2, 1, 1]);
	return corners.map((corner) => places.slice(corner * 3, corner * 3 + 3));
}
const RED = [204, 26, 26];
const threes = (all) => Array.from({ length: all.length / 3 }, (_, i) => [i * 3, i * 3 + 1, i * 3 + 2]);

function stl() {
	const all = brick();
	const out = Buffer.alloc(84 + (all.length / 3) * 50);
	// Some programs begin this kind as the written one.
	out.write("solid brick");
	out.writeUInt32LE(all.length / 3, 80);
	for (const [i, triangle] of threes(all).entries()) triangle.forEach((corner, k) => all[corner].forEach((n, axis) => out.writeFloatLE(n, 84 + i * 50 + 12 + k * 12 + axis * 4)));
	return out;
}

const ply = (all, hasFaces) =>
	[
		"ply",
		"format ascii 1.0",
		`element vertex ${all.length}`,
		...["x", "y", "z"].map((name) => `property float ${name}`),
		...["red", "green", "blue"].map((name) => `property uchar ${name}`),
		...(hasFaces ? [`element face ${all.length / 3}`, "property list uchar int vertex_indices"] : []),
		"end_header",
		...all.map((place) => [...place, ...RED].join(" ")),
		...(hasFaces ? threes(all).map((each) => ["3", ...each].join(" ")) : []),
		"",
	].join("\n");

/** The points of a scan of the front of the brick. */
const cloud = () => ply(Array.from({ length: 5151 }, (_, i) => [(i % 101) / 50 - 1, Math.floor(i / 101) / 50 - 0.5, 0]), false);

/** A picture that is named and is not in the file is left white. */
const collada = (all) => `<?xml version="1.0"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1"><asset><unit name="meter" meter="1"/><up_axis>Y_UP</up_axis></asset>
<library_images><image id="wood"><init_from>wood.png</init_from></image></library_images>
<library_effects><effect id="look"><profile_COMMON><technique sid="common"><lambert><diffuse><color>${RED.map((c) => c / 255).join(" ")} 1</color></diffuse></lambert></technique></profile_COMMON></effect></library_effects>
<library_materials><material id="red" name="red"><instance_effect url="#look"/></material></library_materials>
<library_geometries><geometry id="brick"><mesh><source id="at"><float_array id="numbers" count="${all.length * 3}">${all.flat().join(" ")}</float_array><technique_common><accessor source="#numbers" count="${all.length}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<vertices id="corners"><input semantic="POSITION" source="#at"/></vertices><triangles material="red" count="${all.length / 3}"><input semantic="VERTEX" source="#corners" offset="0"/><p>${all.map((_, i) => i).join(" ")}</p></triangles></mesh></geometry></library_geometries>
<library_visual_scenes><visual_scene id="all"><node id="brick" name="brick"><instance_geometry url="#brick"><bind_material><technique_common><instance_material symbol="red" target="#red"/></technique_common></bind_material></instance_geometry></node></visual_scene></library_visual_scenes>
<scene><instance_visual_scene url="#all"/></scene></COLLADA>`;

/** In a second the brick goes from where it is to 4 further up. */
const fbx = (all) => `; FBX 7.4.0 project file
FBXHeaderExtension:  {
	FBXHeaderVersion: 1003
	FBXVersion: 7400
}
GlobalSettings:  {
	Version: 1000
	Properties70:  {
		P: "UpAxis", "int", "Integer", "",1
		P: "UnitScaleFactor", "double", "Number", "",1
	}
}
Objects:  {
	Geometry: 100, "Geometry::brick", "Mesh" {
		Vertices: *${all.length * 3} {
			a: ${all.flat().join(",")}
		}
		PolygonVertexIndex: *${all.length} {
			a: ${all.map((_, i) => (i % 3 === 2 ? -i - 1 : i)).join(",")}
		}
		LayerElementMaterial: 0 {
			MappingInformationType: "AllSame"
			ReferenceInformationType: "IndexToDirect"
			Materials: *1 {
				a: 0
			}
		}
	}
	Model: 200, "Model::brick", "Mesh" {
		Version: 232
		Properties70:  {
			P: "Lcl Translation", "Lcl Translation", "", "A",0,0,0
		}
	}
	Material: 300, "Material::red", "" {
		ShadingModel: "phong"
		Properties70:  {
			P: "DiffuseColor", "Color", "", "A",${RED.map((c) => c / 255).join(",")}
		}
	}
	AnimationStack: 400, "AnimStack::rise", "" {
	}
	AnimationLayer: 500, "AnimLayer::base", "" {
	}
	AnimationCurveNode: 600, "AnimCurveNode::T", "" {
		Properties70:  {
			P: "d|X", "Number", "", "A",0
			P: "d|Y", "Number", "", "A",0
			P: "d|Z", "Number", "", "A",0
		}
	}
	AnimationCurve: 700, "AnimCurve::", "" {
		KeyTime: *2 {
			a: 0,46186158000
		}
		KeyValueFloat: *2 {
			a: 0,4
		}
	}
}
Connections:  {
	C: "OO",200,0
	C: "OO",100,200
	C: "OO",300,200
	C: "OO",500,400
	C: "OO",600,500
	C: "OP",600,200, "Lcl Translation"
	C: "OP",700,600, "d|Y"
}
`;

/** The brick packed as Draco writes it when it presses nothing: which corners make a triangle, then where they are. */
function packed() {
	const all = brick();
	const shape = Buffer.concat([
		Buffer.from("DRACO"),
		// Version 2.2, a mesh, one corner after the other, no more about it; so many triangles and corners, as they are.
		Buffer.from([2, 2, 1, 0, 0, 0, all.length / 3, all.length, 1, ...all.keys()]),
		// One set with one thing in it: places, as three floats each, called 0, not pressed.
		Buffer.from([1, 1, 0, 9, 3, 0, 0, 0]),
		Buffer.from(Float32Array.from(all.flat()).buffer),
	]);
	const KHR_draco_mesh_compression = { bufferView: 0, attributes: { POSITION: 0 } };
	return fileOf(
		{
			asset: { version: "2.0" },
			extensionsUsed: ["KHR_draco_mesh_compression"],
			extensionsRequired: ["KHR_draco_mesh_compression"],
			scene: 0,
			scenes: [{ nodes: [0] }],
			nodes: [{ name: "brick", mesh: 0 }],
			meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0, extensions: { KHR_draco_mesh_compression } }] }],
			materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.6, 0.01, 0.01, 1], metallicFactor: 0 } }],
			accessors: [
				{ componentType: 5126, count: all.length, type: "VEC3", min: [-1, -0.5, -0.5], max: [1, 0.5, 0.5] },
				{ componentType: 5121, count: all.length, type: "SCALAR" },
			],
			bufferViews: [{ buffer: 0, byteLength: shape.length }],
			buffers: [{ byteLength: shape.length }],
		},
		shape,
	);
}

/** A red picture of 4 by 4 as a KTX2 file has it that is not pressed. */
function ktx2() {
	const bits = Buffer.concat(Array.from({ length: 16 }, () => Buffer.from([...RED, 255])));
	// What each of the four bytes of a point is: 8 bits from there on, of red, green, blue and how solid it is.
	const samples = [0, 1, 2, 15].map((channel, i) => word((i * 8) | (7 << 16) | (channel << 24), 0, 0, 255));
	const about = Buffer.concat([word(28 + 64, 0, 2 | ((24 + 64) << 16)), Buffer.from([1, 1, 2, 0, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0]), ...samples]);
	const at = 80 + 24 + about.length;
	return Buffer.concat([
		Buffer.from([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]),
		// Red, green, blue and solid in one byte each; one picture in one size.
		word(43, 1, 4, 4, 0, 0, 1, 1, 0),
		word(104, about.length, 0, 0, 0, 0, 0, 0),
		word(at, 0, bits.length, 0, bits.length, 0),
		about,
		bits,
	]);
}

/** The brick with that picture on it. */
function printed() {
	const file = glb({ nodes: [{ name: "brick", shapes: [[box([2, 1, 1]), 0]] }], materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0 } }], images: [ktx2()], extensionsUsed: ["KHR_texture_basisu"], top: [0] });
	const said = file.readUInt32LE(12);
	const json = JSON.parse(file.subarray(20, 20 + said));
	json.images[0].mimeType = "image/ktx2";
	json.textures = [{ extensions: { KHR_texture_basisu: { source: 0 } } }];
	return fileOf({ ...json, extensionsRequired: ["KHR_texture_basisu"] }, file.subarray(28 + said));
}

/** A model in every kind that is not a plain .glb, by the name of its file. All but the scan are the same brick. */
export function bricks() {
	const all = brick();
	const whole = glb({ nodes: [{ name: "brick", shapes: [[box([2, 1, 1]), 0]] }], materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.6, 0.01, 0.01, 1], metallicFactor: 0 } }], top: [0] });
	const said = whole.readUInt32LE(12);
	const json = JSON.parse(whole.subarray(20, 20 + said));
	json.buffers[0].uri = `data:application/octet-stream;base64,${whole.subarray(28 + said).toString("base64")}`;
	return {
		"brick.gltf": JSON.stringify(json),
		"brick.obj": ["mtllib brick.mtl", "o brick", ...all.map((place) => `v ${place.join(" ")}`), ...threes(all).map((each) => `f ${each.map((i) => i + 1).join(" ")}`), ""].join("\n"),
		"brick.stl": stl(),
		"brick.ply": ply(all, true),
		"brick.dae": collada(all),
		"brick.fbx": fbx(all),
		"packed.glb": packed(),
		"printed.glb": printed(),
		"scan.ply": cloud(),
	};
}
