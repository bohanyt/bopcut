import { expect, test } from "bun:test";
import { buildBlockyCharacter } from "./blocky-character";
import { drawSkin } from "./draw-skin";
import { emptyGeometry, GlbWriter } from "./glb-writer";
import { isGlb, reader, readOwnCharacter } from "./own-character";

type Node = { name?: string; children?: number[]; mesh?: number; skin?: number; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] };
const jsonOf = (glb: Uint8Array) => JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + new DataView(glb.buffer, glb.byteOffset).getUint32(12, true))));

type V = [number, number, number];
type Q = [number, number, number, number];
const turn = ([x, y, z, w]: Q, [a, b, c]: V): V => {
	const t = [2 * (y * c - z * b), 2 * (z * a - x * c), 2 * (x * b - y * a)];
	return [a + w * t[0] + y * t[2] - z * t[1], b + w * t[1] + z * t[0] - x * t[2], c + w * t[2] + x * t[1] - y * t[0]];
};
const times = ([a, b, c, d]: Q, [e, f, g, h]: Q): Q => [d * e + a * h + b * g - c * f, d * f - a * g + b * h + c * e, d * g + a * f - b * e + c * h, d * h - a * e - b * f - c * g];
const back = ([x, y, z, w]: Q): Q => [-x, -y, -z, w];

/**
 * Somebody with the arms spread, in centimetres, seen from behind, whose bones each lie another way, as a 3D program
 * writes them. A small box hangs on each bone.
 */
function rig(names: Record<string, string> = {}): Uint8Array {
	const bones: [string, string | null, V, Q][] = [
		["Body", null, [0, 90, 0], [0.5, 0.5, 0.5, 0.5]], ["Head", "Body", [0, 150, 0], [Math.SQRT1_2, 0, 0, Math.SQRT1_2]],
		// It looks to -z, so its right is at +x.
		["ArmR", "Body", [20, 140, 0], [0, 0, Math.SQRT1_2, Math.SQRT1_2]], ["ForearmR", "ArmR", [50, 140, 0], [0, Math.SQRT1_2, 0, Math.SQRT1_2]], ["HandR", "ForearmR", [75, 140, 0], [0, 0, 0, 1]],
		["ArmL", "Body", [-20, 140, 0], [0.5, -0.5, 0.5, 0.5]], ["LegR", "Body", [10, 90, 0], [1, 0, 0, 0]], ["ShinR", "LegR", [10, 45, 0], [0, 0, 0, 1]], ["LegL", "Body", [-10, 90, 0], [0, 0, 0, 1]],
	];
	const file = new GlbWriter(), geometry = emptyGeometry();
	for (const [x, y, z] of [[-1, 0, -1], [1, 0, -1], [0, 180, 1]]) { geometry.pos.push(x, y, z); geometry.normal.push(0, 0, 1); geometry.uv.push(0, 0); }
	geometry.idx.push(0, 1, 2);
	const nodes: Node[] = [{ name: "Armature", children: [] }];
	for (const [name, on, place, turned] of bones) {
		const above = on ? bones.findIndex(([each]) => each === on) : -1, [from, by] = above < 0 ? [[0, 0, 0] as V, [0, 0, 0, 1] as Q] : [bones[above][2], bones[above][3]];
		nodes.push({ name: names[name] ?? name, translation: turn(back(by), place.map((value, i) => value - from[i]) as V), rotation: times(back(by), turned), children: [] });
		nodes[above < 0 ? 0 : above + 1].children!.push(nodes.length - 1);
	}
	nodes.push({ name: "Skin", mesh: 0 });
	return file.finish({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0, nodes.length - 1] }], nodes, meshes: [{ name: "Head", primitives: [file.primitive(geometry, 0)] }], materials: [{ name: "One" }], animations: [{ channels: [], samplers: [] }] });
}

/** Where each named node of a file is, down to the first one that is turned. */
function standing(glb: Uint8Array) {
	const json = jsonOf(glb), nodes = json.nodes as Node[], places: Record<string, V> = {};
	const walk = (index: number, [x, y, z]: V) => {
		const node = nodes[index], [a, b, c] = node.translation ?? [0, 0, 0], here: V = [x + a, y + b, z + c];
		if (node.matrix || node.rotation) return;
		if (node.name) places[node.name] = here.map((value) => Math.round(value * 1000) / 1000 + 0) as V;
		for (const child of node.children ?? []) walk(child, here);
	};
	for (const root of json.scenes[json.scene].nodes) walk(root, [0, 0, 0]);
	return { json, places };
}

test("numbers that are packed or in another file are not read as they lie", () => {
	const glb = rig(), end = 20 + new DataView(glb.buffer, glb.byteOffset).getUint32(12, true), read = (change: (json: { buffers: object[]; bufferViews: object[] }) => void) => { const json = jsonOf(glb); change(json); return reader(glb, end, json, 0); };
	expect(read(() => {})).not.toBeNull();
	expect(read(({ bufferViews }) => { Object.assign(bufferViews[0], { buffer: 1, extensions: { EXT_meshopt_compression: { buffer: 0 } } }); })).toBeNull();
	expect(read(({ bufferViews }) => { Object.assign(bufferViews[0], { extensions: { KHR_meshopt_compression: { buffer: 0 } } }); })).toBeNull();
	expect(read(({ buffers }) => { Object.assign(buffers[0], { uri: "rig.bin" }); })).toBeNull();
});

test("a rig from a 3D program stands as a blocky character does: facing the camera, arms down, in units", () => {
	const own = readOwnCharacter(rig()), { json, places } = standing(own.build());
	expect(own.missing).toEqual(["ForearmL", "ShinL", "Mouth"]);
	// Its head is 30 cm high, less than a blocky one.
	expect([own.neck, own.hips, own.head]).toEqual([expect.closeTo(1.5), expect.closeTo(0.9), 1]);
	expect(places).toMatchObject({ Character: [0, 0, 0], Body: [0, 0.9, 0], Head: [0, 1.5, 0], ArmR: [-0.2, 1.4, 0], ForearmR: [-0.2, 1.1, 0], HandR: [-0.2, 0.85, 0], ArmL: [0.2, 1.4, 0], LegR: [-0.1, 0.9, 0], ShinR: [-0.1, 0.45, 0] });
	// The joints have the names alone, and nothing else moves them.
	const names = json.nodes.map(({ name }: Node) => name);
	for (const name of ["Head", "ArmR", "ShinR"]) expect(names.filter((each: string) => each === name)).toHaveLength(1);
	expect(json.meshes[0].name).toBe("Head_of_file");
	expect(json.animations).toBeUndefined();
	// The hand's own bone: turned with the arm, and small.
	const hand = json.nodes[json.nodes.find(({ name }: Node) => name === "HandR").children[0]] as Node;
	expect(Math.hypot(...hand.matrix!.slice(0, 3))).toBeCloseTo(0.01);
	// It pointed along the arm in the file (to the picture's left once it faces the camera): now it points down.
	expect(hand.matrix!.slice(0, 3).map((value) => Math.round(value * 1000) / 1000 + 0)).toEqual([0, -0.01, 0]);
});

/** The spread rig with a node called ShoulderR: its arm hangs on it, or it lies on the arm as something worn does. */
function shouldered(worn: boolean): Uint8Array {
	const glb = rig(), json = jsonOf(glb), nodes = json.nodes as Node[], body = nodes.find(({ name }) => name === "Body")!, arm = nodes.findIndex(({ name }) => name === "ArmR"), at = nodes.push({ name: "ShoulderR", ...(!worn && { children: [arm] }) }) - 1;
	if (worn) nodes[arm].children!.push(at);
	else body.children = body.children!.map((child) => (child === arm ? at : child));
	return new GlbWriter().finish({ ...json, meshes: [], nodes: nodes.map(({ mesh: _, ...node }) => node) } as never);
}

test("an arm hangs on its collarbone, and what is only worn on a shoulder is none", () => {
	const [bone, worn] = [false, true].map((each) => readOwnCharacter(shouldered(each)));
	expect(bone.rig.joints.ShoulderR?.on).toBe("Body");
	expect(bone.rig.joints.ArmR?.on).toBe("ShoulderR");
	expect(standing(bone.build()).places.ArmR).toEqual(standing(worn.build()).places.ArmR);
	expect([worn.rig.joints.ShoulderR, worn.rig.joints.ArmR?.on, worn.joints.has("ShoulderR")]).toEqual([undefined, "Body", false]);
});

test("joints under other names are told with parts, and a model that cannot act says what it has", () => {
	const named = rig({ Head: "mixamorig:Head", ArmR: "Right Arm", ArmL: "Left Arm" });
	expect(() => readOwnCharacter(named)).toThrow("none of its parts is called Head, ArmR or ArmL");
	expect(() => readOwnCharacter(named)).toThrow("mixamorigHead");
	const own = readOwnCharacter(named, { Head: "mixamorig:Head", ArmR: "Right_Arm", ArmL: "Left Arm" });
	expect([...own.joints]).toEqual(expect.arrayContaining(["Head", "ArmR", "ArmL"]));
	expect(() => readOwnCharacter(named, { Head: "Skull" })).toThrow("Head: the model has no Skull. Its names: Armature, Body");
	expect(() => readOwnCharacter(named, { Head: "Body", Body: "Body" })).toThrow("Head: Body is another joint already");
	const file = new GlbWriter();
	expect(() => readOwnCharacter(file.finish({ asset: { version: "2.0" }, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [] }] }))).toThrow("one piece without bones");
});

test("one that stands right already keeps its place and size, and gets what it holds", () => {
	const blocky = buildBlockyCharacter(drawSkin({})), own = readOwnCharacter(blocky);
	expect(isGlb(blocky)).toBe(true);
	expect(own.missing).toEqual([]);
	const plain = standing(own.build()), before = standing(blocky);
	for (const name of ["Head", "ArmR", "ForearmL", "HandR", "ShinL", "Mouth", "BrowL"]) plain.places[name].forEach((value, i) => expect(value).toBeCloseTo(before.places[name][i], 2));
	const held = own.build(["Cup"]), { json } = standing(held), hand = json.nodes.find(({ name }: Node) => name === "HandR") as Node;
	const cup = json.nodes[hand.children!.at(-1)!] as Node;
	expect(cup.name).toBe("Cup");
	// Its shape is read from behind the file's own data.
	const made = standing(buildBlockyCharacter(drawSkin({}), { props: ["Cup"] })).json, shape = (all: ReturnType<typeof jsonOf>, mesh: number) => all.meshes[mesh].primitives.map((each: { attributes: { POSITION: number }; material: number }) => [all.accessors[each.attributes.POSITION].min, all.materials[each.material].pbrMetallicRoughness.baseColorFactor]);
	expect(shape(json, cup.mesh!)).toEqual(shape(made, made.nodes.find(({ name }: Node) => name === "Cup").mesh));
	const last = json.bufferViews.at(-1);
	expect(last.byteOffset + last.byteLength).toBeLessThanOrEqual(json.buffers[0].byteLength);
	expect(held.length).toBe(28 + new DataView(held.buffer).getUint32(12, true) + json.buffers[0].byteLength);
});

test("a mouth for a feeling waits inside the head, and the one it has at rest stays as it is", () => {
	const nodes: Node[] = [
		{ name: "Head", translation: [0, 1.5, 0], children: [3, 4, 5, 6] }, { name: "ArmR", translation: [-0.3, 1.4, 0] }, { name: "ArmL", translation: [0.3, 1.4, 0] },
		{ name: "Mouth", translation: [0, 0.1, 0.14] }, { name: "Mouth_Smile", translation: [0, 0.1, 0.2] }, { name: "Mouth_Grin", translation: [0, 0.1, 0.14] }, { name: "Eye.R", translation: [-0.09, 0.2, 0.18], children: [7] }, { name: "Pupil.R", translation: [0, 0, 0.01] },
	];
	const own = readOwnCharacter(new GlbWriter().finish({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0, 1, 2] }], nodes }));
	expect([...own.joints].filter((name) => /Mouth|Pupil/.test(name)).sort()).toEqual(["Mouth", "Mouth_Grin", "Mouth_Smile", "PupilR"]);
	expect(own.rest).toBe("Mouth_Smile");
	const out = jsonOf(own.build()), joint = (name: string) => (out.nodes as Node[]).find((node) => node.name === name)!;
	expect(joint("Mouth_Grin").translation![2]).toBeCloseTo(0.14, 5);
	// Half as tall: made as tall as the others, it brings its mouth forward twice as far with the same number.
	const small = nodes.map((node) => ({ ...node, translation: node.translation!.map((value) => value / 2) })), half = jsonOf(readOwnCharacter(new GlbWriter().finish({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0, 1, 2] }], nodes: small })).build());
	const list = half.nodes as Node[], at = list.findIndex(({ name }) => name === "Mouth_Grin"), above = list.find(({ children }) => children?.includes(at))!;
	expect([above.scale, above.translation![2]]).toEqual([[2, 2, 2], expect.closeTo(0.14, 5)]);
	expect(joint("PupilR").translation).toEqual([-0.09, 0.2, 0.19].map((value) => expect.closeTo(value, 5)));
	// Its own name goes to the joint, so an animation moves that and nothing else.
	expect((out.nodes as Node[]).filter(({ name }) => name === "Mouth_Grin")).toHaveLength(1);
	expect(joint("Mouth_Smile").translation![2]).toBeCloseTo(0.2, 5);
});

test("the fingers of a hand are joints of their own, and what it holds lies in them", () => {
	const nodes: Node[] = [
		{ name: "Head", translation: [0, 1.5, 0] }, { name: "ArmR", translation: [-0.3, 1.4, 0], children: [3] }, { name: "ArmL", translation: [0.3, 1.4, 0], children: [12] },
		{ name: "ForearmR", translation: [0, -0.3, 0], children: [4] }, { name: "HandR", translation: [0, -0.3, 0], children: [5, 10] }, { name: "Fingers.R", children: [6, 8] },
		{ name: "Index1.R", translation: [0, -0.06, 0.02], children: [7] }, { name: "Index2.R", translation: [0, -0.04, 0] }, { name: "Pinky1.R", translation: [0, -0.06, -0.02], children: [9] }, { name: "Pinky2.R", translation: [0, -0.03, 0] },
		{ name: "Thumb1.R", translation: [0, -0.02, 0.04], children: [11] }, { name: "Thumb2.R", translation: [0, -0.02, 0.01] },
		{ name: "HandL", translation: [0, -0.6, 0], children: [13] }, { name: "Mitten_Fingers", translation: [0, -0.05, 0] },
	];
	const own = readOwnCharacter(new GlbWriter().finish({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0, 1, 2] }], nodes }));
	expect([...own.joints].filter((name) => /Thumb|Index|Pinky|Fingers/.test(name)).sort()).toEqual(["FingersL", "IndexR", "IndexR2", "PinkyR", "PinkyR2", "ThumbR", "ThumbR2"]);
	expect(own.rig.fingers).toBe(true);
	const { json, places } = standing(own.build(["Phone"]));
	// Each finger turns where it does in the file.
	expect(places.IndexR2).toEqual([-0.3, 0.7, 0.02]);
	// The phone has its near edge at the palm and stands across the fingers, not in the middle of the hand.
	expect(places.Phone[0]).toBeGreaterThan(-0.3 + 0.1);
	expect(places.Phone[1]).toBeLessThan(0.8);
	expect((json.nodes as Node[]).filter(({ name }) => name === "Phone")).toHaveLength(1);
});

test("the end of the index finger is found on its surface, also when that was made with the arm in another pose", () => {
	const file = new GlbWriter(), finger = emptyGeometry(), boots = emptyGeometry(), point = (into: typeof finger, place: V) => { into.pos.push(...place); into.normal.push(0, 0, 1); into.uv.push(0, 0); into.idx.push(into.idx.length); };
	// Made with the arm out to the side: the finger lies along -x there, and its end is 0.07 from its joint. One point more is of the hand alone.
	for (const place of [[-0.9, 1.4, 0.02], [-0.97, 1.39, 0.02], [-2, 1.4, 0]] as V[]) point(finger, place);
	for (const place of [[-0.1, 0, 0], [0.1, 0, 0], [0, 0.1, 0]] as V[]) point(boots, place);
	const nodes: Node[] = [
		{ name: "Head", translation: [0, 1.5, 0] }, { name: "ArmR", translation: [-0.3, 1.4, 0], children: [3] }, { name: "ArmL", translation: [0.3, 1.4, 0] },
		{ name: "ForearmR", translation: [0, -0.3, 0], children: [4] }, { name: "HandR", translation: [0, -0.3, 0], children: [5] }, { name: "Index1.R", translation: [0, -0.06, 0.02], children: [6] }, { name: "Index2.R", translation: [0, -0.04, 0] },
		{ name: "Boots", mesh: 1 }, { name: "Skin", mesh: 0, skin: 0 },
	];
	const meshes = [{ primitives: [file.primitive(finger, 0, [1, 1, 0])] }, { primitives: [file.primitive(boots, 0)] }], inverse = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 1.4, 0.9, -0.02, 1];
	const own = readOwnCharacter(file.finish({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0, 1, 2, 7, 8] }], nodes, meshes, skins: [{ joints: [4, 5], inverseBindMatrices: file.floats([...inverse, ...inverse], "MAT4") }], materials: [{ name: "One" }] }));
	expect(own.rig.finger).toEqual([0.01, -0.13, 0.02].map((value) => expect.closeTo(value, 3)) as unknown as V);
	expect(readOwnCharacter(buildBlockyCharacter(drawSkin({}))).rig.finger).toBeUndefined();
});

test("a skirt around both legs is noticed, and the head is as wide as its hair", () => {
	/** Two rows of points under the hips; `share`: how far those on each side follow the other leg. */
	const dressed = (share: number) => {
		const file = new GlbWriter(), skirt = emptyGeometry(), hair = emptyGeometry(), follows: number[] = [];
		const point = (into: typeof skirt, place: V) => { into.pos.push(...place); into.normal.push(0, 0, 1); into.uv.push(0, 0); into.idx.push(into.idx.length); };
		// Seen from the first bone of each skin, where the file has no matrices for it.
		for (const y of [-0.2, -0.6, -0.8]) for (const left of [0, 1]) { point(skirt, [left * 0.2, y, 0.1]); follows.push(left ? 1 - share : share); }
		for (const place of [[-0.4, 0, -0.3], [0.4, 0.7, 0.35], [0, 0.2, 0]] as V[]) point(hair, place);
		const nodes: Node[] = [
			{ name: "Head", translation: [0, 1.5, 0], children: [7] }, { name: "ArmR", translation: [-0.3, 1.4, 0] }, { name: "ArmL", translation: [0.3, 1.4, 0] },
			{ name: "LegR", translation: [-0.1, 0.9, 0], children: [5] }, { name: "LegL", translation: [0.1, 0.9, 0], children: [6] }, { name: "ShinR", translation: [0, -0.45, 0] }, { name: "ShinL", translation: [0, -0.45, 0] },
			{ name: "Hair", translation: [0, 0, 0] }, { name: "Cloth", mesh: 0, skin: 0 }, { name: "Locks", mesh: 1, skin: 1 },
		];
		const meshes = [{ primitives: [file.primitive(skirt, 0, follows)] }, { primitives: [file.primitive(hair, 0, [0, 0, 0])] }];
		return readOwnCharacter(file.finish({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0, 1, 2, 3, 4, 8, 9] }], nodes, meshes, skins: [{ joints: [3, 4] }, { joints: [0, 7] }], materials: [{ name: "One" }] }));
	};
	const skirt = dressed(0.4), trousers = dressed(0);
	expect([skirt.legs?.skirt, trousers.legs?.skirt]).toEqual([true, undefined]);
	expect(trousers.skull!.from).toEqual([-0.4, 0, -0.3].map((value) => expect.closeTo(value, 2)) as unknown as V);
	expect(trousers.skull!.to).toEqual([0.4, 0.7, 0.35].map((value) => expect.closeTo(value, 2)) as unknown as V);
});
