import { afterAll, beforeAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { makeBuilding } from "@/agent/building";
import { glbJsonRange } from "@/model3d/bones";
import { readLitematic } from "./building";
import { brightest, buildingGlb } from "./building-glb";
import { findMinecraft, looksOf, readPack } from "./jar";
import { MADE_GAME, madeJar, madeLitematic, madePicture } from "./made-up";
import { blockFaces } from "./shapes";

const looks = looksOf("made up", [readPack(madeJar(MADE_GAME))]);
const block = (name: string, props: Record<string, string> = {}) => ({ name, props, key: name });
const one = (it: string) => readLitematic(madeLitematic({ all: { size: [1, 1, 1], block: () => it } }));
let folder = "";
beforeAll(async () => { folder = await fs.mkdtemp(path.join(tmpdir(), "made-up-")); });
afterAll(() => fs.rm(folder, { recursive: true, force: true }));

test("a Litematica file is read block by block, regions put together, numbers that lie over the end of a word too", () => {
	// Seven kinds of blocks and air take three bits each, so every 21st or 22nd lies over the end of a word.
	const kinds = Array.from({ length: 6 }, (_, i) => `minecraft:kind_${i}`);
	const building = readLitematic(madeLitematic({
		main: { at: [10, 5, 10], size: [7, 3, 5], block: (x, y, z) => ((x + y + z) % 7 ? kinds[(x + y + z) % 7 - 1] : null), entities: 2 },
		// Drawn towards the west and north from its corner: it lies from 7 to 9 and from 8 to 9.
		annex: { at: [9, 5, 9], size: [-3, 1, -2], block: (x, _, z) => (x === 0 && z === 0 ? "minecraft:brick[facing=east,lit=true]" : null) },
	}, "Tower"));
	expect(building).toMatchObject({ size: [10, 3, 7], name: "Tower", mobs: 2 });
	for (const [x, y, z] of [[0, 0, 0], [1, 0, 0], [6, 0, 4], [3, 2, 1], [6, 2, 4], [5, 1, 3]]) expect(building.at(x + 3, y, z + 2)?.name ?? null).toBe((x + y + z) % 7 ? `kind_${(x + y + z) % 7 - 1}` : null);
	expect(building.at(0, 0, 0)).toEqual({ name: "brick", props: { facing: "east", lit: "true" }, key: "brick[facing=east,lit=true]" });
	expect(building.at(-1, 0, 0)).toBeNull();
	let seen = 0;
	building.each(() => { seen++; });
	expect(seen).toBe(building.count);
	expect(() => readLitematic(new TextEncoder().encode("a letter"))).toThrow("This is no building from Litematica");
	const small = { size: [1, 1, 1] as [number, number, number], block: () => "minecraft:brick" };
	expect(() => readLitematic(madeLitematic({ all: small }).subarray(0, 40))).toThrow("This is no building from Litematica");
	expect(() => readLitematic(madeLitematic({ here: small, there: { ...small, at: [2000, 300, 2000] } }))).toThrow("too large: 2001 × 301 × 2001 blocks");
});

test("a block's looks come from its state: a turned slab, parts that hold, a picture over another", () => {
	const top = blockFaces(looks, block("half", { type: "top" }), 0)!;
	expect(Math.min(...top.flatMap(({ corners }) => corners.map(([, y]) => y)))).toBeCloseTo(0.5);
	expect(top.find(({ side }) => side === "up")?.hidden).toBe("up");
	// The post alone, with an arm to the east, and one to the south that "low" or "tall" in the west ask for too.
	expect(blockFaces(looks, block("post"), 0)).toHaveLength(1);
	expect(blockFaces(looks, block("post", { east: "true" }), 0)!.map(({ hidden }) => hidden)).toEqual([null, "east"]);
	expect(blockFaces(looks, block("post", { west: "tall" }), 0)!.map(({ hidden }) => hidden)).toEqual([null, "south"]);
	expect(blockFaces(looks, block("moss"), 0)!.map(({ layers }) => layers.map(({ picture, tint }) => `${picture} ${tint}`))).toEqual(Array(6).fill(["block/brick null", "block/over 0"]));
	expect(blockFaces(looks, block("never_seen"), 0)).toBeNull();
	// A chest has no model file: its lid, its box and its lock are built.
	expect(blockFaces(looks, block("chest", { facing: "west" }), 0)).toHaveLength(18);
});

test("only faces that can be seen are in the model, glass beside glass is one pane, and a lamp shines", () => {
	const made = (size: [number, number, number], at: (x: number, y: number, z: number) => string | null) => buildingGlb(readLitematic(madeLitematic({ all: { size, block: at } })), looks);
	expect(made([1, 1, 1], () => "minecraft:brick").faces).toBe(6);
	expect(made([3, 3, 3], () => "minecraft:brick").faces).toBe(54);
	expect(made([2, 1, 1], () => "minecraft:gem_glass").faces).toBe(10);
	// The brick beside glass is seen through it, the glass's own side against the brick is not.
	expect(made([2, 1, 1], (x) => (x ? "minecraft:gem_glass" : "minecraft:brick")).faces).toBe(11);
	// Water lower than its block, with the block of the same above it full.
	expect(made([1, 2, 1], () => "minecraft:water").faces).toBe(10);
	const lit = made([3, 1, 1], (x) => (x === 1 ? "minecraft:redstone_lamp[lit=true]" : x ? "minecraft:never_seen" : "minecraft:brick"));
	expect(lit).toMatchObject({ lamps: 1, left: { never_seen: 1 } });
	const { from, to } = glbJsonRange(lit.glb.subarray(0, 20)), json = JSON.parse(new TextDecoder().decode(lit.glb.subarray(from, to)));
	expect(json.extensions.KHR_lights_punctual.lights).toHaveLength(1);
	expect(json.nodes[1].translation).toEqual([0, 0.6, 0]);
	expect(json.materials.filter(({ emissiveTexture }: { emissiveTexture?: unknown }) => emissiveTexture)).toHaveLength(1);
	expect(json.materials.every(({ alphaMode }: { alphaMode?: unknown }) => !alphaMode)).toBe(true);
	expect(json.meshes[0].primitives[0].attributes.COLOR_0).toBeDefined();
	expect(() => buildingGlb(one("minecraft:never_seen"), looks)).toThrow("Nothing of this building can be shown");
	expect(brightest(Array.from({ length: 40 }, (_, i) => ({ at: [i * 9, 0, 0], color: "#ffffff", level: 14 }))).length).toBeLessThanOrEqual(12);
});

test("the newest game on the computer is found, a resource pack comes before it, and nothing else is opened", async () => {
	const versions = path.join(folder, "home", ".minecraft", "versions"), jar = madeJar(MADE_GAME, 1_100_000);
	for (const [version, body] of [["1.9.4", jar], ["1.20.10", jar], ["1.20.9", jar], ["1.21", new Uint8Array(20)], ["1.22-fabric", jar]] as const) {
		await fs.mkdir(path.join(versions, version), { recursive: true });
		await fs.writeFile(path.join(versions, version, `${version}.jar`), body);
	}
	const home = path.join(folder, "home"), env = { APPDATA: path.join(folder, "none") };
	expect((await findMinecraft({ env, home }))?.version).toBe("1.20.10");
	expect(await findMinecraft({ env, home: path.join(folder, "none") })).toBeNull();
	expect(await findMinecraft({ env: { BOPENCUT_MINECRAFT: path.join(folder, "gone.jar") }, home })).toBeNull();
	const pack = readPack(madeJar({ "textures/block/brick.png": madePicture(() => [1, 2, 3, 255], 2) }));
	expect(looksOf("both", [pack, readPack(jar)]).picture("block/brick")).toMatchObject({ width: 2 });
	expect(() => readPack(new Uint8Array(100))).toThrow("no zip file");
});

test("make_building saves the model and says what it could not show, or what is missing", async () => {
	const files = path.join(folder, "files"), game = path.join(folder, "made.jar");
	await fs.mkdir(files);
	await fs.writeFile(game, madeJar(MADE_GAME));
	await fs.writeFile(path.join(files, "hut.litematic"), madeLitematic({ all: { size: [2, 2, 2], block: (x, y) => (y ? (x ? "minecraft:never_seen" : null) : "minecraft:brick"), entities: 1 } }));
	const env = { BOPENCUT_MINECRAFT: game }, made = await makeBuilding({ name: "hut", file: "hut.litematic", replace: false }, files, env);
	expect(made).toMatchObject({ model: "models/hut.glb", looks: "Minecraft made", size: { wide: 2, high: 2, deep: 2 }, blocks: 6, left: "2 never_seen", asset: { path: "models/hut.glb", type: "model", name: "hut" } });
	expect(made.entities).toContain("1 left out");
	expect((await fs.stat(path.join(files, "models", "hut.glb"))).size).toBe(made.bytes);
	await expect(makeBuilding({ name: "hut", file: "hut.litematic", replace: false }, files, env)).rejects.toThrow("Pass replace: true");
	await expect(makeBuilding({ name: "b", file: "hut.litematic", replace: false }, files, { BOPENCUT_MINECRAFT: path.join(folder, "gone.jar") })).rejects.toThrow("was not found on this computer");
});
