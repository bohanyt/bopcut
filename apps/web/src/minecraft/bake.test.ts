import { expect, test } from "bun:test";
import { Bake, type BakeLamp, type BakeRoom, waysOut } from "./bake";
import { areasOf, inBuilding } from "./areas";
import { readLitematic } from "./building";
import { buildingGlb } from "./building-glb";
import { looksOf, readPack } from "./jar";
import { MADE_GAME, madeHouse, madeJar, madeLitematic } from "./made-up";
import type { Vec3 } from "./shapes";

const UP: Vec3 = [0, 1, 0];
/** A room of whole blocks, ten each way with a floor, where `block` says what else stands. */
const roomOf = (block: (x: number, y: number, z: number) => boolean, more: Partial<BakeRoom> = {}) => new Bake({
	from: [0, 0, 0], to: [10, 10, 10], solid: (x, y, z) => y < 4 || block(x >> 2, y >> 2, z >> 2), color: () => [0.5, 0.5, 0.5],
	lamps: [], key: null, ground: { y: 0, color: [0.5, 0.5, 0.5] }, ...more,
});
const lamp = (at: Vec3): BakeLamp => ({ at, block: at.map(Math.floor) as Vec3, color: [1, 0.5, 0.1], strength: 9 });
const sum = (color: readonly number[]) => color.reduce((all, each) => all + each, 0);

test("ways out of a surface go out of it, straight out the most", () => {
	const ways = waysOut(UP, 64);
	expect(ways.every(([, y]) => y > 0)).toBe(true);
	expect(ways.reduce((all, [, y]) => all + y, 0) / 64).toBeCloseTo(2 / 3, 1);
});

test("the light around reaches an open floor whole, and little of it a floor under a roof", () => {
	const at: Vec3 = [5.3, 1.02, 5.3], open = roomOf(() => false).receive([{ at, normal: UP }])[0], covered = roomOf((_, y) => y === 3).receive([{ at, normal: UP }])[0];
	for (const each of open.around) expect(each).toBeCloseTo(1, 5);
	expect(sum(covered.around)).toBeLessThan(sum(open.around) * 0.5);
	expect(sum(covered.around)).toBeGreaterThan(0);
	expect(sum(open.lamps) + sum(open.key)).toBe(0);
});

test("a lamp lights what is near in its color, and only what comes back gets behind a wall", () => {
	const here: Vec3 = [5.3, 1.02, 5.3], far: Vec3 = [8.3, 1.02, 5.3], lamps = [lamp([3.5, 2.5, 5.5])];
	const [near, away] = roomOf(() => false, { lamps }).receive([{ at: here, normal: UP }, { at: far, normal: UP }]), [behind] = roomOf((x, y) => x === 4 && y < 9, { lamps }).receive([{ at: here, normal: UP }]);
	expect(near.lamps[0]).toBeGreaterThan(near.lamps[1] * 1.8);
	expect(sum(near.lamps)).toBeGreaterThan(sum(away.lamps) * 2);
	expect(sum(behind.lamps)).toBeLessThan(sum(near.lamps) * 0.2);
});

test("the key light comes back from a wall in the wall's color", () => {
	const [beside] = roomOf((x) => x === 3, { key: [0.8, 0.6, 0], color: (x) => (x === 3 ? [0.8, 0.1, 0.1] : [0.5, 0.5, 0.5]) }).receive([{ at: [4.3, 1.02, 5.3], normal: UP }]);
	expect(beside.key[0]).toBeGreaterThan(beside.key[1] * 1.5);
});

const looks = looksOf("made up", [readPack(madeJar(MADE_GAME))]);
type Read = { json: { nodes: { extras?: { bakedAir?: { from: Vec3; many: Vec3; light: (number[] | null)[] } } }[]; meshes: { primitives: { attributes: Record<string, number> }[] }[]; accessors: { bufferView: number; count: number }[]; bufferViews: { byteOffset?: number; byteLength: number }[] }; bytes: (index: number) => Uint8Array };
function read(glb: Uint8Array): Read {
	const long = new DataView(glb.buffer, glb.byteOffset).getUint32(12, true), json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + long))) as Read["json"];
	return { json, bytes: (index) => { const { byteOffset = 0, byteLength } = json.bufferViews[json.accessors[index].bufferView]; return glb.subarray(28 + long + byteOffset, 28 + long + byteOffset + byteLength); } };
}

test("a place to act in brings its light along: every corner, and the air where the people are", () => {
	const house = readLitematic(madeHouse()), [front, inside] = areasOf(house, looks);
	const { json, bytes } = read(buildingGlb(house, looks, inside, [2, 8, 7]).glb);
	for (const { attributes } of json.meshes[0].primitives) {
		for (const name of ["_AROUND", "_LAMPS", "_KEY"]) expect(json.accessors[attributes[name]].count).toBe(json.accessors[attributes.POSITION].count);
		expect(attributes.COLOR_0).toBeUndefined();
	}
	const { from, many, light } = json.nodes[0].extras!.bakedAir!, open = read(buildingGlb(house, looks, front, [5, 9, 12]).glb).json.nodes[0].extras!.bakedAir!;
	expect(light).toHaveLength(many[0] * many[1] * many[2]);
	// What comes from above, one block over the middle of the stage: less in the room than before the door.
	const above = (list: typeof light) => { const found = list[(1 * many[2] - from[2]) * many[0] - from[0]]!; expect(found).toHaveLength(54); return sum(found.slice(18, 21)); };
	expect(above(light)).toBeLessThan(above(open.light) * 0.8);
	// In another light, other blocks give it back.
	const other = read(buildingGlb(house, looks, inside, [-4, 9, 6]).glb), keyOf = ({ json: { meshes }, bytes: of }: Read) => meshes[0].primitives.map(({ attributes }) => Buffer.from(of(attributes._KEY)).toString("hex")).join();
	expect(keyOf(other)).not.toBe(keyOf({ json, bytes }));
	// The model for the timeline alone has none of it.
	const alone = read(buildingGlb(house, looks).glb).json;
	expect(alone.nodes[0].extras).toBeUndefined();
	expect(alone.meshes[0].primitives.some(({ attributes }) => "_AROUND" in attributes)).toBe(false);
});

test("a floor near a lamp is cut finer, as the light on it changes much there", () => {
	const field = (lit: boolean) => readLitematic(madeLitematic({ all: { size: [9, 4, 9], block: (x, y, z) => (y === 0 ? "minecraft:brick" : lit && x === 4 && y === 1 && z === 4 ? "minecraft:redstone_lamp[lit=true]" : null) } }));
	const area = areasOf(field(false), looks)[0], count = (lit: boolean) => buildingGlb(field(lit), looks, { ...area, at: [4.5, 1, 6.5] }).faces;
	expect(inBuilding({ ...area, at: [4.5, 1, 6.5] }, [0, 0, 0])).toEqual([4.5, 1, 6.5]);
	expect(count(true)).toBeGreaterThan(count(false) + 100);
});
