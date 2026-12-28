// Buildings saved in Minecraft: read block by block, drawn with the game's own looks, and used as places to act in. All
// blocks and the game itself are made up (made-blocks.mjs).
//   node --test blood/server/tests/blocks.test.mjs
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { gunzipSync, gzipSync } from "node:zlib";
import { areasOf, inBuilding, onStage, setOf } from "../blocks/areas.js";
import { Bake, waysOut } from "../blocks/bake.js";
import { readBuilding } from "../blocks/building.js";
import { findMinecraft, looksOf, readPack } from "../blocks/looks.js";
import { brightest, buildingGlb } from "../blocks/model.js";
import { blockFaces } from "../blocks/shapes.js";
import { buildingModel, isBuilding } from "../buildings.js";
import { MADE_GAME, madeHouse, madeJar, madeLitematic, madePicture, madeSchem, madeStructure } from "./made-blocks.mjs";
import { tempRoot } from "./setup.mjs";

const looks = looksOf("made up", [readPack(madeJar(MADE_GAME))]);
const block = (name, props = {}) => ({ name, props, key: name });
const one = (it) => readBuilding(madeLitematic({ all: { size: [1, 1, 1], block: () => it } }));
const near = (a, b, off, what) => assert.ok(Math.abs(a - b) < off, `${what ?? "off"}: ${a} and ${b}`);
const sum = (color) => color.reduce((all, each) => all + each, 0);
/** A model file: its JSON, and the bytes one of its lists of numbers has. */
function read(glb) {
	const long = new DataView(glb.buffer, glb.byteOffset).getUint32(12, true);
	const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + long)));
	const bytes = (index) => {
		const { byteOffset = 0, byteLength } = json.bufferViews[json.accessors[index].bufferView];
		return glb.subarray(28 + long + byteOffset, 28 + long + byteOffset + byteLength);
	};
	return { json, bytes };
}

test("a Litematica file is read block by block, regions put together, numbers that lie over the end of a word too", () => {
	// Six kinds of blocks and air take three bits each, so every 21st or 22nd lies over the end of a word.
	const kindAt = (x, y, z) => ((x + y + z) % 7 ? `kind_${((x + y + z) % 7) - 1}` : null);
	const building = readBuilding(
		madeLitematic(
			{
				main: { at: [10, 5, 10], size: [7, 3, 5], block: (x, y, z) => kindAt(x, y, z) && `minecraft:${kindAt(x, y, z)}`, entities: 2 },
				// Drawn towards the west and north from its corner: it lies from 7 to 9 and from 8 to 9.
				annex: { at: [9, 5, 9], size: [-3, 1, -2], block: (x, _, z) => (x === 0 && z === 0 ? "minecraft:brick[facing=east,lit=true]" : null) },
			},
			"Tower",
		),
	);
	assert.deepEqual([building.size, building.name, building.mobs], [[10, 3, 7], "Tower", 2]);
	for (const [x, y, z] of [[0, 0, 0], [1, 0, 0], [6, 0, 4], [3, 2, 1], [6, 2, 4], [5, 1, 3]]) assert.equal(building.at(x + 3, y, z + 2)?.name ?? null, kindAt(x, y, z));
	assert.deepEqual(building.at(0, 0, 0), { name: "brick", props: { facing: "east", lit: "true" }, key: "brick[facing=east,lit=true]" });
	assert.equal(building.at(-1, 0, 0), null);
	let seen = 0;
	building.each(() => seen++);
	assert.equal(seen, building.count);
	assert.throws(() => readBuilding(new TextEncoder().encode("a letter")), /^Error: This is no building from Minecraft/);
	const small = { size: [1, 1, 1], block: () => "minecraft:brick" };
	assert.throws(() => readBuilding(madeLitematic({ all: small }).subarray(0, 40)), /This is no building from Minecraft/);
	assert.throws(() => readBuilding(madeLitematic({ here: small, there: { ...small, at: [2000, 300, 2000] } })), /too large: 2001 × 301 × 2001 blocks/);
});

test("WorldEdit's .schem and the structure block's .nbt give the same building as Litematica's file", () => {
	// 150 kinds, so that some numbers take two bytes; a corner of air, and a block with a state.
	const made = {
		size: [6, 5, 7],
		entities: 3,
		block: (x, y, z) => (x + y + z === 0 ? null : x === 5 && y === 4 ? "minecraft:oak_door[facing=east,half=lower]" : `minecraft:kind_${(x + 6 * (z + 7 * y)) % 150}`),
	};
	const blocksOf = (bytes) => {
		const building = readBuilding(bytes);
		const all = [];
		building.each(({ key }, x, y, z) => all.push(`${x} ${y} ${z} ${key}`));
		return { size: building.size, count: building.count, mobs: building.mobs, all };
	};
	const wanted = blocksOf(madeLitematic({ all: made }));
	assert.deepEqual([wanted.size, wanted.count, wanted.mobs], [[6, 5, 7], 209, 3]);
	assert.ok(wanted.all.includes("5 4 0 oak_door[facing=east,half=lower]"));
	for (const bytes of [madeSchem(made), madeSchem(made, { version: 2 }), madeStructure(made), madeStructure(made, 2)]) assert.deepEqual(blocksOf(bytes), wanted);
	assert.equal(readBuilding(madeSchem(made, { name: "Tower" })).name, "Tower");
	// Not every file numbers its blocks from 0.
	assert.deepEqual(blocksOf(madeSchem(made, { first: 5000 })), wanted);
	assert.ok(["a.litematic", "b.SCHEM", "c.schematic", "d.nbt"].every(isBuilding) && !isBuilding("nbt.glb"));
});

test("a building that cannot be read says why: other data, cut short, blocks that do not fill it, one from an old game", () => {
	const small = { size: [2, 2, 2], block: () => "minecraft:brick" };
	const changed = (file, from, to) => {
		const bytes = gunzipSync(file);
		bytes.write(to, bytes.indexOf(from), "latin1");
		return gzipSync(bytes);
	};
	const fails = (bytes, why) => assert.throws(() => readBuilding(bytes), why);
	fails(changed(madeStructure(small), "size", "sise"), /This is no building from Minecraft: it holds no blocks\./);
	fails(madeSchem(small).subarray(0, 60), /This is no building from Minecraft/);
	fails(madeSchem({ ...small, size: [0, 2, 2] }), /This building is damaged: it has no size\./);
	fails(changed(madeSchem(small, { version: 2 }), "\u0000\u0005Width\u0000\u0002", "\u0000\u0005Width\u0000\u0009"), /This building is damaged: its blocks do not fill it\./);
	fails(changed(madeStructure(small), "\u0000\u0005state\u0000\u0000\u0000\u0000", "\u0000\u0005state\u0000\u0000\u0000\u0009"), /its blocks do not fill it/);
	// A number that the list of a .litematic does not have is no air.
	const cells = "BlockStates\u0000\u0000\u0000\u0001\u0000\u0000\u0000\u0000\u0000\u0000U";
	fails(changed(madeLitematic({ all: small }), `${cells}U`, `${cells}W`), /its blocks do not fill it/);
	fails(madeSchem(small, { version: 0 }), /This building is from before Minecraft 1\.13/);
	// Version 3 without its list of blocks is damaged, not old.
	fails(changed(madeSchem(small), "Palette", "Pilette"), /its blocks do not fill it/);
	// A small file that says it is huge is refused before room is made for it.
	fails(changed(madeSchem(small, { version: 2 }), "\u0000\u0006Height\u0000\u0002", "\u0000\u0006Height\u0070\u0000"), /its blocks do not fill it/);
});

test("a block's looks come from its state: a turned slab, parts that hold, a picture over another", () => {
	const top = blockFaces(looks, block("half", { type: "top" }), 0);
	near(Math.min(...top.flatMap(({ corners }) => corners.map(([, y]) => y))), 0.5, 0.005);
	assert.equal(top.find(({ side }) => side === "up")?.hidden, "up");
	// The post alone, with an arm to the east, and one to the south that "low" or "tall" in the west ask for too.
	const hidden = (props) => blockFaces(looks, block("post", props), 0).map((face) => face.hidden);
	assert.deepEqual([hidden(), hidden({ east: "true" }), hidden({ west: "tall" })], [[null], [null, "east"], [null, "south"]]);
	assert.deepEqual(blockFaces(looks, block("moss"), 0).map(({ layers }) => layers.map(({ picture, tint }) => `${picture} ${tint}`)), Array(6).fill(["block/brick null", "block/over 0"]));
	assert.equal(blockFaces(looks, block("never_seen"), 0), null);
	// A chest has no model file: its lid, its box and its lock are built.
	assert.equal(blockFaces(looks, block("chest", { facing: "west" }), 0).length, 18);
});

test("only faces that can be seen are in the model, glass beside glass is one pane, and a lamp shines", () => {
	const made = (size, at) => buildingGlb(readBuilding(madeLitematic({ all: { size, block: at } })), looks);
	assert.equal(made([1, 1, 1], () => "minecraft:brick").faces, 6);
	assert.equal(made([3, 3, 3], () => "minecraft:brick").faces, 54);
	assert.equal(made([2, 1, 1], () => "minecraft:gem_glass").faces, 10);
	// The brick beside glass is seen through it, the glass's own side against the brick is not.
	assert.equal(made([2, 1, 1], (x) => (x ? "minecraft:gem_glass" : "minecraft:brick")).faces, 11);
	// Water lower than its block, with the block of the same above it full.
	assert.equal(made([1, 2, 1], () => "minecraft:water").faces, 10);
	const lit = made([3, 1, 1], (x) => (x === 1 ? "minecraft:redstone_lamp[lit=true]" : x ? "minecraft:never_seen" : "minecraft:brick"));
	assert.deepEqual([lit.lamps, lit.left], [1, { never_seen: 1 }]);
	const { json } = read(lit.glb);
	assert.equal(json.extensions.KHR_lights_punctual.lights.length, 1);
	assert.deepEqual(json.nodes[1].translation, [0, 0.6, 0]);
	assert.equal(json.materials.filter(({ emissiveTexture }) => emissiveTexture).length, 1);
	assert.ok(json.materials.every(({ alphaMode }) => !alphaMode));
	assert.notEqual(json.meshes[0].primitives[0].attributes.COLOR_0, undefined);
	assert.throws(() => buildingGlb(one("minecraft:never_seen"), looks), /Nothing of this building can be shown/);
	assert.ok(brightest(Array.from({ length: 40 }, (_, i) => ({ at: [i * 9, 0, 0], color: "#ffffff", level: 14 }))).length <= 12);
});

test("people can act before the door of a building and in its room, with nothing between them and the camera", () => {
	const house = readBuilding(madeHouse());
	const [front, inside, ...more] = areasOf(house, looks);
	assert.equal(more.length, 0);
	// Before the door, which is behind them, on the field.
	assert.deepEqual([front.name, front.inside, front.faces, front.ground.y, front.ground.block.name, front.at[1]], ["front", false, "south", 1, "brick", 1]);
	const [doorX, , doorZ] = onStage(front, [7.5, 1, 9.5]);
	assert.ok(Math.abs(doorX) <= 2 && doorZ < -2, `the door at ${doorX}, ${doorZ}`);
	assert.deepEqual([inside.name, inside.inside, inside.floor], ["inside", true, 34]);
	assert.match(inside.what, /chest/);
	assert.ok(["left", "middle", "right", "chest", "door", "off-left"].every((name) => Object.hasOwn(inside.spots, name)), Object.keys(inside.spots).join());
	// Every spot in the room is on its floor, and whoever stands at the chest is beside it.
	const place = ({ x, z }) => {
		const [px, , pz] = inBuilding(inside, [x, 0, z]);
		return [px, pz];
	};
	for (const [name, spot] of Object.entries(inside.spots)) {
		if (name.startsWith("off-")) continue;
		const [x, z] = place(spot);
		assert.ok(x > 4 && x < 11 && z > 4 && z < 9 && !(x < 5 && z < 5), `${name} at ${x}, ${z}`);
	}
	const [x, z] = place(inside.spots.chest);
	assert.ok(Math.hypot(x - 4.5, z - 4.5) < 1.1);
	// Whoever looks at the chest looks at the chest, not at where one stands beside it.
	const { looks: chest } = inside.spots.chest;
	const [chestX, chestZ] = place(chest);
	assert.ok(Math.hypot(chestX - 4.5, chestZ - 4.5) < 0.1 && chest.y === 0.5);
	// The front knows how high the building is; a room does not.
	assert.ok(front.rises > 2 && inside.rises === undefined);
	// The wall on the camera's side is gone, its floor is not.
	const set = setOf(house, inside);
	set.each((_, ...at) => {
		const [, y, off] = onStage(inside, at.map((each) => each + 0.5));
		assert.ok(!(y > 0 && off > inside.front));
	});
	assert.equal(set.at(7, 0, 14)?.name, "brick");
	const { json } = read(buildingGlb(house, looks, inside).glb);
	assert.equal(json.nodes[0].rotation.length, 4);
	// The model tells whoever acts there where they can stand.
	const stage = json.nodes[json.scenes[0].nodes[0]];
	assert.deepEqual(stage.extras.place.spots, JSON.parse(JSON.stringify(inside.spots)));
	assert.deepEqual([stage.extras.place.name, stage.extras.place.inside, stage.children, stage.translation], ["inside", true, [0], undefined]);
	// The field goes on around it, out to the sky.
	assert.ok(Math.max(...json.meshes[0].primitives.map(({ attributes }) => json.accessors[attributes.POSITION].max[0])) > 40);
	// A block in the air has no room, and still somewhere to stand before it.
	assert.deepEqual(areasOf(one("minecraft:brick"), looks).map(({ name }) => name), ["front"]);
});

test("the newest game on the computer is found, a resource pack comes before it, and nothing else is opened", async (t) => {
	const folder = await tempRoot(t);
	const home = join(folder, "home");
	const jar = madeJar(MADE_GAME, 1_100_000);
	for (const [version, body] of [["1.9.4", jar], ["1.20.10", jar], ["1.20.9", jar], ["1.21", new Uint8Array(20)], ["1.22-fabric", jar]]) {
		await mkdir(join(home, ".minecraft", "versions", version), { recursive: true });
		await writeFile(join(home, ".minecraft", "versions", version, `${version}.jar`), body);
	}
	const env = { APPDATA: join(folder, "none") };
	assert.equal((await findMinecraft({ env, home }))?.version, "1.20.10");
	assert.equal(await findMinecraft({ env, home: join(folder, "none") }), null);
	assert.equal(await findMinecraft({ env: { BLOOD_MINECRAFT: join(folder, "gone.jar") }, home }), null);
	const pack = readPack(madeJar({ "textures/block/brick.png": madePicture(() => [1, 2, 3, 255], 2) }));
	assert.equal(looksOf("both", [pack, readPack(jar)]).picture("block/brick").width, 2);
	assert.throws(() => readPack(new Uint8Array(100)), /no zip file/);
});

// The light, worked out once.
const UP = [0, 1, 0];
/** A room of whole blocks, ten each way with a floor, where `stands` says what else is there. */
const roomOf = (stands, more = {}) =>
	new Bake({
		from: [0, 0, 0],
		to: [10, 10, 10],
		solid: (x, y, z) => y < 4 || stands(x >> 2, y >> 2, z >> 2),
		color: () => [0.5, 0.5, 0.5],
		lamps: [],
		key: null,
		ground: { y: 0, color: [0.5, 0.5, 0.5] },
		...more,
	});

test("the light around reaches an open floor whole, and little of it a floor under a roof", () => {
	const ways = waysOut(UP, 64);
	assert.ok(ways.every(([, y]) => y > 0));
	near(ways.reduce((all, [, y]) => all + y, 0) / 64, 2 / 3, 0.05);
	const at = [5.3, 1.02, 5.3];
	const [open] = roomOf(() => false).receive([{ at, normal: UP }]);
	const [covered] = roomOf((_, y) => y === 3).receive([{ at, normal: UP }]);
	for (const each of open.around) near(each, 1, 1e-5);
	assert.ok(sum(covered.around) < sum(open.around) * 0.5 && sum(covered.around) > 0);
	assert.equal(sum(open.lamps) + sum(open.key), 0);
});

test("a lamp lights what is near in its color, only what comes back gets behind a wall, and a wall gives its own color back", () => {
	const lamps = [{ at: [3.5, 2.5, 5.5], block: [3, 2, 5], color: [1, 0.5, 0.1], strength: 9 }];
	const [here, far] = [[5.3, 1.02, 5.3], [8.3, 1.02, 5.3]].map((at) => ({ at, normal: UP }));
	const [close, away] = roomOf(() => false, { lamps }).receive([here, far]);
	const [behind] = roomOf((x, y) => x === 4 && y < 9, { lamps }).receive([here]);
	assert.ok(close.lamps[0] > close.lamps[1] * 1.8 && sum(close.lamps) > sum(away.lamps) * 2);
	assert.ok(sum(behind.lamps) < sum(close.lamps) * 0.2);
	const [beside] = roomOf((x) => x === 3, { key: [0.8, 0.6, 0], color: (x) => (x === 3 ? [0.8, 0.1, 0.1] : [0.5, 0.5, 0.5]) }).receive([{ at: [4.3, 1.02, 5.3], normal: UP }]);
	assert.ok(beside.key[0] > beside.key[1] * 1.5);
});

test("a place to act in brings its light along: every corner, and the air where the people are", () => {
	const house = readBuilding(madeHouse());
	const [front, inside] = areasOf(house, looks);
	const { json, bytes } = read(buildingGlb(house, looks, inside, [2, 8, 7]).glb);
	for (const { attributes } of json.meshes[0].primitives) {
		for (const name of ["_AROUND", "_LAMPS", "_KEY"]) assert.equal(json.accessors[attributes[name]].count, json.accessors[attributes.POSITION].count);
		assert.equal(attributes.COLOR_0, undefined);
	}
	const { from, many, light } = json.nodes[0].extras.bakedAir;
	const open = read(buildingGlb(house, looks, front, [5, 9, 12]).glb).json.nodes[0].extras.bakedAir;
	assert.equal(light.length, many[0] * many[1] * many[2]);
	// What comes from above, one block over the middle of the stage: less in the room than before the door.
	const above = (list) => {
		const found = list[(1 * many[2] - from[2]) * many[0] - from[0]];
		assert.equal(found.length, 54);
		return sum(found.slice(18, 21));
	};
	assert.ok(above(light) < above(open.light) * 0.8);
	// In another light, other blocks give it back.
	const keyOf = (file) => file.json.meshes[0].primitives.map(({ attributes }) => Buffer.from(file.bytes(attributes._KEY)).toString("hex")).join();
	assert.notEqual(keyOf(read(buildingGlb(house, looks, inside, [-4, 9, 6]).glb)), keyOf({ json, bytes }));
	// The model of the whole building has none of it.
	const alone = read(buildingGlb(house, looks).glb).json;
	assert.equal(alone.nodes[0].extras, undefined);
	assert.ok(alone.meshes[0].primitives.every(({ attributes }) => !("_AROUND" in attributes)));
});

test("a floor near a lamp is cut finer, as the light on it changes much there", () => {
	const field = (lit) => readBuilding(madeLitematic({ all: { size: [9, 4, 9], block: (x, y, z) => (y === 0 ? "minecraft:brick" : lit && x === 4 && y === 1 && z === 4 ? "minecraft:redstone_lamp[lit=true]" : null) } }));
	const [area] = areasOf(field(false), looks);
	const count = (lit) => buildingGlb(field(lit), looks, { ...area, at: [4.5, 1, 6.5] }).faces;
	assert.deepEqual(inBuilding({ ...area, at: [4.5, 1, 6.5] }, [0, 0, 0]), [4.5, 1, 6.5]);
	assert.ok(count(true) > count(false) + 100);
});

test("a building's file becomes a model beside the server, and why one does not is said in words", { timeout: 60000 }, async (t) => {
	const folder = await tempRoot(t);
	const game = join(folder, "made.jar");
	await writeFile(game, madeJar(MADE_GAME));
	const env = { BLOOD_MINECRAFT: game };
	const file = async (name, bytes) => {
		await writeFile(join(folder, name), bytes);
		return join(folder, name);
	};
	const hut = await file("hut.litematic", madeLitematic({ all: { size: [2, 2, 2], block: (x, y) => (y ? (x ? "minecraft:never_seen" : null) : "minecraft:brick"), entities: 1 } }));
	const { glb, about } = await buildingModel(hut, {}, { env });
	assert.equal(new TextDecoder().decode(glb.subarray(0, 4)), "glTF");
	assert.deepEqual({ ...about, areas: about.areas.map(({ name }) => name) }, { name: "Made up", size: [2, 2, 2], blocks: 6, lamps: 0, looks: "Minecraft made", left: { never_seen: 2 }, mobs: 1, areas: ["front"] });
	const house = await file("house.schem", madeHouse());
	const room = await buildingModel(house, { area: "inside" }, { env });
	assert.equal(room.about.area, "inside");
	assert.ok(room.about.areas[1].spots.includes("chest"));
	assert.ok(read(room.glb).json.nodes[0].extras.bakedAir);
	const refused = (work, why) => assert.rejects(work, (error) => error.name === "Refusal" && error.kind === "call" && why.test(error.message));
	await refused(buildingModel(house, { area: "attic" }, { env }), /^This building has no area "attic"\. It has front \(outside, in front of the building\); inside \(a room: 34 blocks of floor, with .*chest.*\)\.$/);
	await refused(buildingModel(house, { sun: [0, 0, 0] }, { env }), /^"sun" is the way toward the light/);
	await refused(buildingModel(await file("letter.nbt", "a letter"), {}, { env }), /^This is no building from Minecraft/);
	await refused(buildingModel(join(folder, "gone.nbt"), {}, { env }), /^"gone\.nbt" can't be read\. It may have been moved or deleted/);
	await refused(buildingModel(hut, {}, { env: { BLOOD_MINECRAFT: join(folder, "gone.jar") } }), /was not found on this computer/);
	const end = new AbortController();
	const work = buildingModel(house, { area: "inside" }, { env, signal: end.signal });
	end.abort();
	await refused(work, /^It was stopped\.$/);
});
