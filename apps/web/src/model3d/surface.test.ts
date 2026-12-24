import { expect, test } from "bun:test";
import { emptyGeometry, GlbWriter } from "./glb-writer";
import { skinOf, Surface, trianglesOf } from "./surface";

/** A closed box, 0.4 wide, 0.2 high and 0.1 deep about its node's place. */
function box(): Uint8Array {
	const file = new GlbWriter(), shape = emptyGeometry();
	for (const x of [-0.2, 0.2]) for (const y of [-0.1, 0.1]) for (const z of [-0.05, 0.05]) { shape.pos.push(x, y, z); shape.normal.push(0, 0, 1); shape.uv.push(0, 0); }
	for (const [a, b, c, d] of [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]) shape.idx.push(a, b, c, a, c, d);
	return file.finish({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: "Box", mesh: 0, translation: [1, 0, 0] }], meshes: [{ primitives: [file.primitive(shape, 0)] }], materials: [{}] });
}

test("how far something is from a surface, and whether it is inside, where the file has it", () => {
	const triangles = trianglesOf(box())!, surface = new Surface(triangles);
	expect(triangles.length / 9).toBe(12);
	expect(surface.distance([1, 0, 0.15], 0.5)).toBeCloseTo(0.1);
	expect(surface.distance([1.23, 0.14, 0], 0.5)).toBeCloseTo(0.05);
	expect(surface.distance([1, 0, 0.04], 0.5)).toBeCloseTo(0.01);
	// Further than asked for is all the same.
	expect(surface.distance([3, 0, 0], 0.5)).toBe(0.5);
	expect([[1, 0, 0], [1.19, 0.09, -0.04], [1.21, 0, 0], [0, 0, 0], [1, 0, 0.06]].map((at) => surface.inside(at as [number, number, number]))).toEqual([true, true, false, false, false]);
});

test("many triangles are looked at by where they are, with the same answer", () => {
	const few = trianglesOf(box())!, many = new Float32Array(few.length * 40);
	for (let i = 0; i < 40; i++) many.set(few.map((value, at) => (at % 3 === 0 ? value + i * 0.5 : value)), i * few.length);
	const [one, all] = [new Surface(few), new Surface(many)];
	for (const at of [[1, 0, 0.15], [1.02, 0.13, 0.03], [0.77, 0, 0], [1, 0, 0.02]] as [number, number, number][]) {
		expect(all.distance(at, 0.2)).toBeCloseTo(one.distance(at, 0.2), 5);
		expect(all.inside(at)).toBe(one.inside(at));
	}
});

test("the points that go with a node, in its own space", () => {
	const [{ node, points }] = skinOf(box(), new Set([0]));
	expect([node, points.length / 3, Math.max(...points)]).toEqual([0, 8 + 12 * 7, expect.closeTo(0.2)]);
	expect(skinOf(box(), new Set([3]))).toEqual([]);
});
