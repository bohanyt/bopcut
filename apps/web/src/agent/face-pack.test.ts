import { afterAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { buildBlockyCharacter } from "@/model3d/blocky-character";
import { drawSkin } from "@/model3d/draw-skin";
import { maskFace, stickersOf } from "@/model3d/face-mask";
import { FACE_FORWARD } from "@/model3d/blocky-character";
import { readOwnCharacter } from "@/model3d/own-character";
import { makeCharacter } from "./character";
import { readFacePack } from "./face-pack";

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
	const made = await makeCharacter({ name: "ann-masked", file: "models/ann.glb", face: "basic", replace: false }, root) as { model: string; face: { eyes: string[]; mouths: string[]; extras: string[] } };
	expect(made.face.eyes).toEqual(expect.arrayContaining(["open", "angry", "closed", "happy"]));
	expect(made.face.mouths).toEqual(expect.arrayContaining(["smile", "talk", "open", "angry"]));
	const glb = new Uint8Array(await fs.readFile(path.join(root, made.model))), nodes = nodesOf(glb), own = readOwnCharacter(glb);
	const depth = (name: string) => nodes.find((node) => node.name === name)!.translation![2];
	for (const side of ["R", "L"]) expect(depth(`Eye${side}`) - depth(`Eye${side}_angry`)).toBeCloseTo(FACE_FORWARD, 2);
	expect(depth("Mouth_Smile")).toBeGreaterThan(depth("Mouth_Open"));
	// The character's right is at -x, and one look has its own pupil, a closed one none.
	expect(nodes.find(({ name }) => name === "EyeR")!.translation![0]).toBeLessThan(0);
	expect(own.stickers).toMatchObject({ eyes: { angry: "own", closed: "none" }, extras: ["blush", "tears", "sweat"] });
	expect(own.missing).toEqual([]);
	// No part is there twice, so an animation moves the one that is seen.
	const named = nodes.flatMap(({ name }) => (name && /^(Eye|Pupil|Mouth|Extra|Lid)/.test(name) ? [name] : []));
	expect(named.filter((name, i) => named.indexOf(name) !== i)).toEqual([]);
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
