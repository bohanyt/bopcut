import { afterAll, beforeAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { makeBuilding } from "@/agent/building";
import { glbJsonRange } from "@/model3d/bones";
import { areasOf, onStage, setOf } from "./areas";
import { readBuilding } from "./building";
import { brightest, buildingGlb } from "./building-glb";
import { findMinecraft, looksOf, readPack } from "./jar";
import { MADE_GAME, madeHouse, madeJar, madeLitematic, madePicture, madeSchem, madeStructure } from "./made-up";
import { gunzipSync, gzipSync } from "node:zlib";
import { blockFaces } from "./shapes";

const looks = looksOf("made up", [readPack(madeJar(MADE_GAME))]);
const block = (name: string, props: Record<string, string> = {}) => ({ name, props, key: name });
const one = (it: string) => readBuilding(madeLitematic({ all: { size: [1, 1, 1], block: () => it } }));
let folder = "";
beforeAll(async () => { folder = await fs.mkdtemp(path.join(tmpdir(), "made-up-")); });
afterAll(() => fs.rm(folder, { recursive: true, force: true }));

test("a Litematica file is read block by block, regions put together, numbers that lie over the end of a word too", () => {
	// Seven kinds of blocks and air take three bits each, so every 21st or 22nd lies over the end of a word.
	const kinds = Array.from({ length: 6 }, (_, i) => `minecraft:kind_${i}`);
	const building = readBuilding(madeLitematic({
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
	expect(() => readBuilding(new TextEncoder().encode("a letter"))).toThrow("This is no building from Minecraft");
	const small = { size: [1, 1, 1] as [number, number, number], block: () => "minecraft:brick" };
	expect(() => readBuilding(madeLitematic({ all: small }).subarray(0, 40))).toThrow("This is no building from Minecraft");
	expect(() => readBuilding(madeLitematic({ here: small, there: { ...small, at: [2000, 300, 2000] } }))).toThrow("too large: 2001 × 301 × 2001 blocks");
});

test("WorldEdit's .schem and the structure block's .nbt give the same building as Litematica's file", () => {
	// 150 kinds, so that some numbers take two bytes; a corner of air, and a block with a state.
	const made = { size: [6, 5, 7] as [number, number, number], entities: 3, block: (x: number, y: number, z: number) => (x + y + z === 0 ? null : x === 5 && y === 4 ? "minecraft:oak_door[facing=east,half=lower]" : `minecraft:kind_${(x + 6 * (z + 7 * y)) % 150}`) };
	const blocksOf = (bytes: Uint8Array) => { const building = readBuilding(bytes), all: string[] = []; building.each(({ key }, x, y, z) => all.push(`${x} ${y} ${z} ${key}`)); return { size: building.size, count: building.count, mobs: building.mobs, all }; };
	const wanted = blocksOf(madeLitematic({ all: made }));
	expect(wanted).toMatchObject({ size: [6, 5, 7], count: 209, mobs: 3 });
	expect(wanted.all).toContain("5 4 0 oak_door[facing=east,half=lower]");
	for (const bytes of [madeSchem(made), madeSchem(made, { version: 2 }), madeStructure(made), madeStructure(made, 2)]) expect(blocksOf(bytes)).toEqual(wanted);
	expect(readBuilding(madeSchem(made, { name: "Tower" })).name).toBe("Tower");
	// Not every file numbers its blocks from 0.
	expect(blocksOf(madeSchem(made, { first: 5000 }))).toEqual(wanted);
});

test("a building that cannot be read says why: other data, cut short, blocks that do not fill it, one from an old game", () => {
	const small = { size: [2, 2, 2] as [number, number, number], block: () => "minecraft:brick" };
	const changed = (file: Uint8Array, from: string, to: string) => { const bytes = gunzipSync(file); bytes.write(to, bytes.indexOf(from), "latin1"); return gzipSync(bytes); };
	expect(() => readBuilding(changed(madeStructure(small), "size", "sise"))).toThrow("This is no building from Minecraft: it holds no blocks.");
	expect(() => readBuilding(madeSchem(small).subarray(0, 60))).toThrow("This is no building from Minecraft");
	expect(() => readBuilding(madeSchem({ ...small, size: [0, 2, 2] }))).toThrow("This building is damaged: it has no size.");
	expect(() => readBuilding(changed(madeSchem(small, { version: 2 }), "\u0000\u0005Width\u0000\u0002", "\u0000\u0005Width\u0000\u0009"))).toThrow("This building is damaged: its blocks do not fill it.");
	expect(() => readBuilding(changed(madeStructure(small), "\u0000\u0005state\u0000\u0000\u0000\u0000", "\u0000\u0005state\u0000\u0000\u0000\u0009"))).toThrow("its blocks do not fill it");
	expect(() => readBuilding(madeSchem(small, { version: 0 }))).toThrow("This building is from before Minecraft 1.13");
	// Version 3 without its list of blocks is damaged, not old.
	expect(() => readBuilding(changed(madeSchem(small), "Palette", "Pilette"))).toThrow("its blocks do not fill it");
	// A small file that says it is huge is refused before room is made for it.
	const huge = changed(madeSchem(small, { version: 2 }), "\u0000\u0006Height\u0000\u0002", "\u0000\u0006Height\u0070\u0000");
	expect(() => readBuilding(huge)).toThrow("its blocks do not fill it");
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
	const made = (size: [number, number, number], at: (x: number, y: number, z: number) => string | null) => buildingGlb(readBuilding(madeLitematic({ all: { size, block: at } })), looks);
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

test("people can act before the door of a building and in its room, with nothing between them and the camera", () => {
	const house = readBuilding(madeHouse()), [front, inside, ...more] = areasOf(house, looks);
	expect(more).toHaveLength(0);
	// Before the door, which is behind them, on the field.
	expect(front).toMatchObject({ name: "front", inside: false, faces: "south", ground: { y: 1, block: { name: "brick" } } });
	const [doorX, , doorZ] = onStage(front, [7.5, 1, 9.5]);
	expect(Math.abs(doorX)).toBeLessThanOrEqual(2);
	expect(doorZ).toBeLessThan(-2);
	expect(front.at[1]).toBe(1);
	expect(inside).toMatchObject({ name: "inside", inside: true, floor: 34 });
	expect(inside.what).toContain("chest");
	expect(Object.keys(inside.spots)).toEqual(expect.arrayContaining(["left", "middle", "right", "chest", "door", "off-left"]));
	// Every spot in the room is on its floor, and whoever stands at the chest is beside it.
	const [dx, dz] = { south: [0, 1], north: [0, -1], east: [1, 0], west: [-1, 0] }[inside.faces], place = ({ x, z }: { x: number; z: number }) => [inside.at[0] + x * dz + z * dx, inside.at[2] - x * dx + z * dz];
	for (const [name, spot] of Object.entries(inside.spots)) if (!name.startsWith("off-")) { const [x, z] = place(spot); expect(x > 4 && x < 11 && z > 4 && z < 9 && !(x < 5 && z < 5)).toBe(true); }
	const [x, z] = place(inside.spots.chest);
	expect(Math.hypot(x - 4.5, z - 4.5)).toBeLessThan(1.1);
	// Whoever looks at the chest looks at the chest, not at where one stands beside it.
	const chest = inside.spots.chest.looks!, [chestX, chestZ] = place(chest);
	expect(Math.hypot(chestX - 4.5, chestZ - 4.5)).toBeLessThan(0.1);
	expect(chest.y).toBe(0.5);
	// The front knows how high the building is; a room does not.
	expect(front.rises).toBeGreaterThan(2);
	expect(inside.rises).toBeUndefined();
	// The wall on the camera's side is gone, its floor is not.
	const set = setOf(house, inside);
	set.each((_, ...at) => { const [, y, near] = onStage(inside, at.map((each) => each + 0.5) as [number, number, number]); expect(y > 0 && near > inside.front).toBe(false); });
	expect(set.at(7, 0, 14)?.name).toBe("brick");
	const { glb, solids } = buildingGlb(house, looks, inside), { from, to } = glbJsonRange(glb.subarray(0, 20)), json = JSON.parse(new TextDecoder().decode(glb.subarray(from, to)));
	expect(json.nodes[0].rotation).toHaveLength(4);
	expect(solids.length).toBeGreaterThan(1);
	// The field goes on around it, out to the sky.
	expect(Math.max(...json.meshes[0].primitives.map(({ attributes }: { attributes: { POSITION: number } }) => json.accessors[attributes.POSITION].max[0]))).toBeGreaterThan(40);
	// A block in the air has no room, and still somewhere to stand before it.
	expect(areasOf(one("minecraft:brick"), looks)).toMatchObject([{ name: "front" }]);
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
	expect(made.areas.front).toContain("Spots: left, middle, right");
	expect(made.act).toContain('the scene place "hut.litematic"');
	expect((await fs.stat(path.join(files, "models", "hut.glb"))).size).toBe(made.bytes);
	await expect(makeBuilding({ name: "hut", file: "hut.litematic", replace: false }, files, env)).rejects.toThrow("Pass replace: true");
	await expect(makeBuilding({ name: "b", file: "hut.litematic", replace: false }, files, { BOPENCUT_MINECRAFT: path.join(folder, "gone.jar") })).rejects.toThrow("was not found on this computer");
});
