import { describe, expect, test } from "bun:test";
import { Box3, type BufferGeometry, Vector3 } from "three";
import type { Outline } from "@/text3d/trace";
import { letterGeometry } from "./letters";

/** An outline as `traceOutlines` gives one: y down, the letter on the right of the way. */
const around = (...points: [number, number][]): Outline => points.map(([x, y]) => ({ x, y, corner: true }));
const box = (left: number, top: number, right: number, bottom: number) => around([left, top], [right, top], [right, bottom], [left, bottom]);
const circle = (x: number, y: number, radius: number, way: 1 | -1 = 1): Outline => Array.from({ length: 48 }, (_, i) => {
	// The points of a hole are not in line with those around it.
	const angle = (way * (i + (way < 0 ? 0.3 : 0)) * 2 * Math.PI) / 48;
	return { x: x + Math.cos(angle) * radius, y: y + Math.sin(angle) * radius, corner: false };
});

const spot = (geometry: BufferGeometry, name: "position" | "normal", i: number) => new Vector3().fromBufferAttribute(geometry.getAttribute(name), i);
function trianglesOf(geometry: BufferGeometry) {
	const index = [...geometry.getIndex()!.array];
	return Array.from({ length: index.length / 3 }, (_, i) => index.slice(i * 3, i * 3 + 3));
}
/** What its faces hold: right only when they all look outwards. */
const volume = (geometry: BufferGeometry) => trianglesOf(geometry).reduce((sum, [a, b, c]) => sum + spot(geometry, "position", a).dot(spot(geometry, "position", b).cross(spot(geometry, "position", c))), 0) / 6;
/** Sides of triangles that do not have exactly one neighbour the other way around: holes, or faces on top of each other. */
function openSides(geometry: BufferGeometry): number {
	const name = (i: number) => spot(geometry, "position", i).toArray().map((value) => Math.round(value * 1000)).join();
	const sides = new Map<string, number>();
	for (const triangle of trianglesOf(geometry)) for (const [i, from] of triangle.entries()) {
		const [one, other] = [name(from), name(triangle[(i + 1) % 3])];
		if (one === other) continue;
		const [key, way] = one < other ? [`${one}|${other}`, 1] : [`${other}|${one}`, -1];
		sides.set(key, (sides.get(key) ?? 0) + way);
	}
	return [...sides.values()].filter((count) => count !== 0).length;
}
/** The faces whose own normals look the other way than the face. */
const wrongWay = (geometry: BufferGeometry) => trianglesOf(geometry).filter(([a, b, c]) => {
	const [p, q, r] = [a, b, c].map((i) => spot(geometry, "position", i));
	const face = q.sub(p).cross(r.sub(p));
	return face.length() > 1e-6 && face.dot(spot(geometry, "normal", a).add(spot(geometry, "normal", b)).add(spot(geometry, "normal", c))) < 0;
});

describe("a letter in 3D", () => {
	const shapes: [string, Outline[], number][] = [
		["a box", [box(0, 0, 40, 60)], 2400],
		["a round letter with a hole", [circle(0, 0, 50), circle(0, 0, 25, -1)], 48 * 0.5 * Math.sin((2 * Math.PI) / 48) * (2500 - 625)],
		["two parts, as an i has", [box(0, 20, 12, 80), circle(6, 4, 8)], 720 + 48 * 0.5 * Math.sin((2 * Math.PI) / 48) * 64],
		["an L, with a corner it goes around", [around([0, 0], [15, 0], [15, 65], [50, 65], [50, 80], [0, 80])], 15 * 80 + 35 * 15],
	];
	for (const [name, outlines, area] of shapes) {
		test(`${name} is closed, looks outwards, and is as thick as asked`, () => {
			const plain = letterGeometry(outlines, { depth: 20, edge: 0, round: false });
			expect(openSides(plain)).toBe(0);
			expect(wrongWay(plain)).toEqual([]);
			expect(volume(plain)).toBeCloseTo(area * 20, 0);
			for (const round of [false, true]) {
				const cut = letterGeometry(outlines, { depth: 20, edge: 2, round });
				expect(openSides(cut)).toBe(0);
				expect(wrongWay(cut)).toEqual([]);
				// Less than the whole of it by its edges, the round ones taking less away.
				expect(volume(cut)).toBeLessThan(volume(plain));
				expect(volume(cut)).toBeGreaterThan(volume(plain) * 0.9);
				const size = new Box3().setFromBufferAttribute(cut.getAttribute("position") as never);
				expect([size.min.z, size.max.z].map(Math.round)).toEqual([-10, 10]);
			}
		});
	}

	test("a round edge keeps more than a straight one", () => {
		const of = (round: boolean) => volume(letterGeometry([box(0, 0, 40, 60)], { depth: 20, edge: 4, round }));
		expect(of(true)).toBeGreaterThan(of(false));
	});

	test("an edge wider than the stroke takes only part of it, and the faces still do not cross", () => {
		const thin = letterGeometry([box(0, 0, 6, 80)], { depth: 40, edge: 10, round: false });
		expect(openSides(thin)).toBe(0);
		expect(wrongWay(thin)).toEqual([]);
		// The front is still there, narrower than the stroke.
		const front = Array.from({ length: thin.getAttribute("position").count }, (_, i) => spot(thin, "position", i)).filter(({ z }) => Math.abs(z - 20) < 1e-3).map(({ x }) => x);
		expect(Math.max(...front) - Math.min(...front)).toBeGreaterThan(0.5);
		expect(Math.max(...front) - Math.min(...front)).toBeLessThan(6);
	});

	test("the front and the edges are one part of it, the sides the other, for a color of their own", () => {
		const geometry = letterGeometry([box(0, 0, 40, 60)], { depth: 20, edge: 2, round: false });
		expect(geometry.groups.map(({ materialIndex }) => materialIndex)).toEqual([0, 1]);
		const index = geometry.getIndex()!.array;
		const [, sides] = geometry.groups;
		const facing = Array.from(index.slice(sides.start, sides.start + sides.count), (i) => Math.abs(spot(geometry, "normal", i).z));
		expect(Math.max(...facing)).toBeLessThan(1e-6);
		expect(sides.count).toBe(4 * 6);
	});

	test("points that meet have one way out for a line around it", () => {
		const geometry = letterGeometry([box(0, 0, 40, 60)], { depth: 20, edge: 0, round: false });
		const ways = new Map<string, Set<string>>();
		const out = geometry.getAttribute("smoothNormal");
		for (let i = 0; i < out.count; i++) {
			const at = spot(geometry, "position", i).toArray().map(Math.round).join();
			ways.set(at, (ways.get(at) ?? new Set()).add([out.getX(i), out.getY(i), out.getZ(i)].map((value) => value.toFixed(3)).join()));
		}
		expect(ways.size).toBe(8);
		expect([...ways.values()].every(({ size }) => size === 1)).toBe(true);
	});

	test("nothing has no faces", () => {
		expect(letterGeometry([], { depth: 20, edge: 2, round: true }).getIndex()!.count).toBe(0);
	});
});
