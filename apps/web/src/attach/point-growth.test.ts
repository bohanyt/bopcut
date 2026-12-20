import { describe, expect, test } from "bun:test";
import { type Grown, grownBy, steadyGrowth, ungrown } from "./point-growth";

const way = (i: number): Grown => ({ scale: 1.004 ** i, turn: i * 0.5 });
const worst = (found: readonly Grown[], is = way) => found.reduce((most, { scale, turn }, i) => ({ scale: Math.max(most.scale, Math.abs(scale / is(i).scale - 1)), turn: Math.max(most.turn, Math.abs(turn - is(i).turn)) }), { scale: 0, turn: 0 });

test("a distance grows and turns with the thing, and back", () => {
	const there = grownBy({ x: 100, y: 0 }, { scale: 2, turn: 90 });
	expect([Math.round(there.x), Math.round(there.y)]).toEqual([0, 200]);
	const back = ungrown(there, { scale: 2, turn: 90 });
	expect([Math.round(back.x), Math.round(back.y)]).toEqual([100, 0]);
});

describe("measured sizes and turns", () => {
	test("lose their trembling but not their way, up to both ends", () => {
		const trembling = Array.from({ length: 90 }, (_, i) => ({ scale: way(i).scale * (1 + 0.01 * Math.sin(i * 2.7)), turn: way(i).turn + 0.8 * Math.cos(i * 1.9), lost: false, score: 0.97 }));
		const off = worst(steadyGrowth(trembling));
		expect(off.scale).toBeLessThan(0.008);
		expect(off.turn).toBeLessThan(0.6);
	});

	test("leave out what was lost or badly matched, and a single odd one", () => {
		const measured = Array.from({ length: 90 }, (_, i) => i === 70 ? { scale: 1.9, turn: -30, lost: false, score: 0.95 } : i >= 30 && i < 36 ? { scale: 3, turn: 120, lost: i > 32, score: 0.5 } : { ...way(i), lost: false, score: 0.97 });
		const off = worst(steadyGrowth(measured));
		expect(off.scale).toBeLessThan(0.005);
		expect(off.turn).toBeLessThan(0.5);
	});

	test("stay as they were last through a long loss, and as they are first before anything is seen", () => {
		const found = steadyGrowth(Array.from({ length: 80 }, (_, i) => ({ ...way(i), lost: i < 10 || i > 40 })));
		expect(Math.abs(found[0].turn - way(10).turn)).toBeLessThan(3.1);
		expect(found[79]).toEqual(found[60]);
		expect(Math.abs(found[79].turn - way(40).turn)).toBeLessThan(3.1);
		expect(steadyGrowth([{ scale: 1, turn: 0, lost: true }])).toEqual([{ scale: 1, turn: 0 }]);
	});
});
