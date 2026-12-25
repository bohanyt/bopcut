import { afterAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { buildBlockyCharacter } from "@/model3d/blocky-character";
import { drawSkin } from "@/model3d/draw-skin";
import { maskFace, stickersOf } from "@/model3d/face-mask";
import { FACE_FORWARD } from "@/model3d/blocky-character";
import { emptyGeometry, GlbWriter } from "@/model3d/glb-writer";
import { readOwnCharacter } from "@/model3d/own-character";
import { makeCharacter } from "./character";
import { readFacePack } from "./face-pack";
import { stickersOfCharacter } from "./face-pick";

const root = await fs.mkdtemp(path.join(tmpdir(), "bopcut-faces-"));
afterAll(() => fs.rm(root, { recursive: true, force: true }));
type Node = { name?: string; translation?: number[]; children?: number[]; mesh?: number; extras?: { pupil?: string } };
const nodesOf = (glb: Uint8Array) => (JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + new DataView(glb.buffer, glb.byteOffset).getUint32(12, true)))) as { nodes: Node[] }).nodes;
const character = buildBlockyCharacter(drawSkin({}));
const dot = (color: string) => { const canvas = createCanvas(16, 8), context = canvas.getContext("2d"); context.fillStyle = color; context.fillRect(0, 0, 8, 8); return canvas.toBuffer("image/png"); };
async function packed(name: string, json: object, files: Record<string, Uint8Array> = { "a.png": dot("#f00"), "b.png": dot("#00f") }) {
	const folder = path.join(root, "faces", name);
	await fs.mkdir(folder, { recursive: true });
	await fs.writeFile(path.join(folder, "pack.json"), JSON.stringify(json));
	for (const [file, bytes] of Object.entries(files)) await fs.writeFile(path.join(folder, file), bytes);
}

test("the built-in pack puts a whole face on a character, each look waiting inside the head", async () => {
	await fs.mkdir(path.join(root, "models"), { recursive: true });
	await fs.writeFile(path.join(root, "models", "ann.glb"), character);
	const made = await makeCharacter({ name: "ann-masked", file: "models/ann.glb", face: "basic", replace: false }, root) as { model: string; parts: string[]; face: { eyes: string[]; mouths: string[]; extras: string[] } };
	expect(made.face.eyes).toEqual(expect.arrayContaining(["open", "angry", "closed", "happy"]));
	expect(made.face.mouths).toEqual(expect.arrayContaining(["smile", "talk", "open", "angry"]));
	expect(made.parts).toEqual(expect.arrayContaining(["Head", "ArmR", "EyeR"]));
	expect(made.parts.filter((part) => /_angry|_of_file|Extra_/.test(part))).toEqual([]);
	const glb = new Uint8Array(await fs.readFile(path.join(root, made.model))), nodes = nodesOf(glb), own = readOwnCharacter(glb);
	const depth = (name: string) => nodes.find((node) => node.name === name)!.translation![2];
	for (const side of ["R", "L"]) expect(depth(`Eye${side}`) - depth(`Eye${side}_angry`)).toBeCloseTo(FACE_FORWARD, 2);
	expect(depth("Mouth_Smile")).toBeGreaterThan(depth("Mouth_Open"));
	// The character's right is at -x, and one look has its own pupil, a closed one none.
	expect(nodes.find(({ name }) => name === "EyeR")!.translation![0]).toBeLessThan(0);
	expect(own.stickers).toMatchObject({ eyes: { angry: "own", closed: "none" }, extras: ["blush", "tears", "sweat"] });
	expect(own.missing).toEqual([]);
	// Written once more for an animation, it has the same to pick from.
	const again = readOwnCharacter(own.build(["Cup"]));
	expect(stickersOfCharacter(again)).toEqual(stickersOfCharacter(own));
	// No part is there twice, so an animation moves the one that is seen.
	const named = nodes.flatMap(({ name }) => (name && /^(Eye|Pupil|Mouth|Extra|Lid)/.test(name) ? [name] : []));
	expect(named.filter((name, i) => named.indexOf(name) !== i)).toEqual([]);
});

test("the face it had goes, whatever its parts are called, and the new mouth lies where the old one was", async () => {
	const file = new GlbWriter(), plate = (w: number, h: number, z: number) => { const shape = emptyGeometry(); for (const [x, y] of [[-w, -h], [w, -h], [w, h], [-w, h]]) { shape.pos.push(x, y, z); shape.normal.push(0, 0, 1); shape.uv.push(0, 0); } shape.idx.push(0, 1, 2, 0, 2, 3); return { primitives: [file.primitive(shape, 0)] }; };
	const meshes = [plate(0.3, 0.3, 0), plate(0.08, 0.02, 0), plate(0.3, 0.3, -0.2)], nodes = [{ name: "Head", translation: [0, 1.5, 0], children: [3, 4, 5, 6] }, { name: "ArmR", translation: [-0.3, 1.4, 0] }, { name: "ArmL", translation: [0.3, 1.4, 0] }, { mesh: 0, translation: [0, 0.3, 0.2] }, { name: "Smile", mesh: 1, translation: [0, 0.12, 0.21] }, { name: "LashR", mesh: 1, translation: [-0.1, 0.3, 0.21] }, { name: "Mouth", mesh: 1, translation: [0, 0.12, 0.1], children: [7] }, { name: "Cavity", mesh: 2 }];
	const own = readOwnCharacter(file.finish({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0, 1, 2] }], nodes, meshes, materials: [{}] })), { glb, hid } = maskFace(own.build(), (await readFacePack("basic", root)).pack);
	expect(hid.sort()).toEqual(["LashR", "Mouth", "Smile"]);
	const made = nodesOf(glb), named = (name: string) => made.find((node) => node.name === name);
	expect([named("Smile"), named("LashR")]).toEqual([undefined, undefined]);
	// On the flat face, as the eyes are, not in the cavity behind it.
	expect(named("Mouth_Smile")!.translation![2]).toBeCloseTo(named("EyeR")!.translation![2], 5);
});

test("the new eyes lie where the old ones were, also with lids and lashes in front of them", async () => {
	const file = new GlbWriter(), plate = (w: number, h: number) => { const shape = emptyGeometry(); for (const [x, y] of [[-w, -h], [w, -h], [w, h], [-w, h]]) { shape.pos.push(x, y, 0); shape.normal.push(0, 0, 1); shape.uv.push(0, 0); } shape.idx.push(0, 1, 2, 0, 2, 3); return { primitives: [file.primitive(shape, 0)] }; };
	const meshes = [plate(0.3, 0.3), plate(0.04, 0.03)], parts = [["EyeR", -0.17, 0.21], ["EyeL", 0.17, 0.21], ["EyelidR", -0.17, 0.22], ["Eye_lashR", -0.17, 0.23]] as const;
	const nodes = [{ name: "Head", translation: [0, 1.5, 0], children: [3, 4, 5, 6, 7] }, { name: "ArmR", translation: [-0.3, 1.4, 0] }, { name: "ArmL", translation: [0.3, 1.4, 0] }, { mesh: 0, translation: [0, 0.3, 0.2] }, ...parts.map(([name, x, z]) => ({ name, mesh: 1, translation: [x, 0.4, z] }))];
	const own = readOwnCharacter(file.finish({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0, 1, 2] }], nodes, meshes, materials: [{}] })), made = nodesOf(maskFace(own.build(), (await readFacePack("basic", root)).pack).glb);
	// Measured in the file's own size, which the reader changes.
	const at = (name: string) => made.find((node) => node.name === name)!.translation!, placed = (name: string) => at(name).map((value) => (value / at("ArmL")[0]) * 0.3);
	for (const [name, x] of [["EyeR", -0.17], ["EyeL", 0.17]] as const) {
		expect(placed(name)[0]).toBeCloseTo(x, 3);
		expect(placed(name)[1]).toBeCloseTo(0.4, 3);
	}
});

test("a pack of one's own is a folder with pictures; what it lacks comes from the built-in one", async () => {
	await packed("mine", { stickers: [{ file: "a.png", slot: "eye", look: "open", side: "R", style: "dad", size: [0.8, 0.4], pupil: false }, { file: "b.png", slot: "eye", look: "open", size: [0.8, 0.4] }, { file: "b.png", slot: "mouth", look: "smile", size: [0.9, 0.3] }] });
	const { pack, style } = await readFacePack("mine/dad", root), chosen = stickersOf(pack, style), eye = (side: string) => chosen.find((each) => each.slot === "eye" && each.look === "open" && each.side === side)!;
	// The style's own right eye; the left one from the stickers without a style, mirrored as it is drawn for the right.
	expect([Buffer.from(eye("R").png).equals(dot("#f00")), Buffer.from(eye("L").png).equals(dot("#00f")), eye("L").mirrored]).toEqual([true, true, true]);
	expect(chosen.filter(({ slot, look }) => slot === "mouth" && look === "smile")).toHaveLength(1);
	expect(chosen.some(({ slot, look }) => slot === "eye" && look === "angry")).toBe(true);
	const { looks } = maskFace(readOwnCharacter(character).build(), pack, { style });
	expect(looks.eye).toEqual(expect.arrayContaining(["open", "angry", "closed"]));
	await packed("alone", { only: true, stickers: [{ file: "a.png", slot: "eye", look: "open", size: [0.8, 0.4] }] });
	expect((await readFacePack("alone", root)).pack.stickers).toHaveLength(1);
});

test("a mistake in a pack is told with its place, and one that is not there with those that are", async () => {
	await packed("wrong", { stickers: [{ file: "c.png", slot: "eyes", look: "open", size: [80, 40], colour: "red" }] });
	expect(readFacePack("wrong", root)).rejects.toThrow(/stickers\[0\] has no colour.*stickers\[0\]\.slot: eye, pupil, brow, mouth, extra.*size: \[width, height\].*c\.png is not there/);
	expect(readFacePack("basik", root)).rejects.toThrow(/did you mean basic\?.*mine/);
	expect(readFacePack("mine/mum", root)).rejects.toThrow(/no style mum\. Pick one of dad/);
	expect(readFacePack("../x", root)).rejects.toThrow(/no pack/);
	expect(makeCharacter({ name: "ann-2", file: "models/ann.glb", face: "basic", hide: ["Horn"], replace: false }, root)).rejects.toThrow(/no part called Horn/);
	expect(makeCharacter({ name: "ann-2", file: "models/ann.glb", replace: false }, root)).rejects.toThrow(/Pass face too, such as basic/);
});
