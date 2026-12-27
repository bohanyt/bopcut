import { expect, test } from "bun:test";
import { followTables } from "./follow-constants";
import { boxPoints, FOLLOW_RATE, followTimes, followViews, keepFollowed, type Memory, packShape, recalled, SHAPE_SIDE, shapeBox, shapeColors, shapeGreys, shapesAt } from "./follow-shape";

/** A shape that is surely the character inside the block, and surely not outside. */
function shape(left: number, top: number, size: number) {
	const numbers = new Float32Array(SHAPE_SIDE * SHAPE_SIDE).fill(-9);
	for (let y = top; y < top + size; y++) for (let x = left; x < left + size; x++) numbers[y * SHAPE_SIDE + x] = 9;
	return packShape(numbers);
}
const nothing = () => packShape(new Float32Array(SHAPE_SIDE * SHAPE_SIDE).fill(-1024));

test("the looks go on from the picked moment past the end, and back from it to the first frame", () => {
	const round = (times: number[]) => times.map((time) => Math.round(time * 1000) / 1000);
	const { on, back } = followTimes(1.25, 1, 1.5);
	expect([round(on), round(back)]).toEqual([[1.317, 1.383, 1.45, 1.517], [1.183, 1.117, 1.05, 1]]);
	expect(followTimes(0, 0, 0)).toEqual({ on: [], back: [] });
});

test("the model is given the picked look first, then the last six from old to new, each with its age", () => {
	const memory = (value: number): Memory => ({ tokens: new Float32Array(512 * 64).fill(value), places: new Float32Array(512 * 64), pointer: new Float32Array(256).fill(value) });
	const time = Float32Array.from({ length: 7 * 64 }, (_, i) => Math.floor(i / 64));
	const later = Array.from({ length: 8 }, (_, i) => memory(i + 1)), { tokens, places, pointers, tokenCount, pointerCount } = recalled(memory(100), later, time);
	const each = (values: Float32Array, size: number) => Array.from({ length: values.length / size }, (_, i) => values[i * size]);
	expect(each(tokens, 512 * 64)).toEqual([100, 3, 4, 5, 6, 7, 8]);
	expect(each(places, 512 * 64)).toEqual([6, 5, 4, 3, 2, 1, 0]);
	expect(each(pointers, 256)).toEqual([100, 8, 7, 6, 5, 4, 3, 2, 1]);
	expect([tokenCount, pointerCount]).toEqual([7 * 512, 9 * 4]);
	expect(recalled(memory(100), [], time).tokenCount).toBe(512);
});

test("the tables of the model are whole", () => {
	const { time, none } = followTables();
	expect([time.length, none.length]).toEqual([448, 256]);
	expect([...time, ...none].every((value) => Number.isFinite(value) && Math.abs(value) < 10)).toBe(true);
});

test("between two looks the picture has what any look around it saw and what the nearest all saw, and past the last one it stays", () => {
	const followed = { from: 2, shapes: [shape(10, 10, 20), shape(20, 10, 20), shape(20, 10, 20), nothing(), shape(20, 10, 20)] };
	const colors = new Uint8ClampedArray(4 * SHAPE_SIDE * SHAPE_SIDE);
	const inside = (time: number) => {
		shapeColors(shapesAt(followed, time), colors);
		return [0, 1].map((color) => [15, 25, 35].map((x) => colors[(15 * SHAPE_SIDE + x) * 4 + color] > 128));
	};
	expect(inside(2)).toEqual([[true, true, true], [true, true, false]]);
	expect(inside(2 + 0.5 / FOLLOW_RATE)).toEqual([[true, true, true], [false, true, false]]);
	// One look that lost it does not let go of what the fine mask has there.
	expect(inside(2 + 3 / FOLLOW_RATE)).toEqual([[false, true, true], [false, false, false]]);
	expect(inside(9)).toEqual([[false, true, true], [false, true, true]]);
});

test("the square stays for a character who stays, and goes along with one who walks", () => {
	expect(shapeBox(shape(64, 128, 32), 2560, 1440)).toEqual({ left: 640, top: 720, right: 960, bottom: 900 });
	const stays = followViews({ from: 0, shapes: [shape(100, 100, 40), shape(104, 100, 40), nothing()] }, 1000, 1000)!;
	expect(stays.moves).toBe(false);
	expect(stays.at(0)).toEqual(stays.at(5));
	const walks = followViews({ from: 0, shapes: Array.from({ length: 41 }, (_, i) => (i === 20 ? nothing() : shape(i * 5, 100, 40))) }, 1024, 1024)!;
	expect(walks.moves).toBe(true);
	for (const look of [8, 20, 32]) {
		const { x, side } = walks.at(look / FOLLOW_RATE), middle = (look * 5 + 20) * 4;
		expect(side).toBeCloseTo(160 * 1.36);
		expect(Math.abs(x + side / 2 - middle)).toBeLessThan(6);
	}
	expect(followViews({ from: 0, shapes: [nothing()] }, 1000, 1000)).toBeNull();
});

test("of a fine mask only what the followed shape allows is kept, and a small gap is filled but a large one is not", () => {
	const side = 40, colors = new Uint8ClampedArray(4 * side * side), mask = new Float32Array(side * side).fill(1), at = (x: number, y: number) => y * side + x;
	// The character is on the left up to 30; from there the model is unsure for one column, and then sure that it is another one.
	const look = packShape(Array.from(mask, (_, i) => (i % side < 30 ? 6 : i % side === 30 ? -1.5 : -6)));
	shapeColors({ near: [look], wide: [look] }, colors);
	const hole = (left: number, top: number, wide: number, high: number) => { for (let y = top; y < top + high; y++) for (let x = left; x < left + wide; x++) mask[at(x, y)] = 0; };
	hole(5, 5, 6, 6);
	mask[at(20, 10)] = 0.6;
	hole(0, 20, 30, 10);
	expect(keepFollowed(mask, colors, side)).toBeCloseTo(1 - 336 / 1200);
	expect([mask[at(20, 2)], mask[at(35, 2)]]).toEqual([1, 0]);
	expect(mask[at(30, 2)]).toBeCloseTo(0.5);
	expect([mask[at(7, 7)], mask[at(20, 10)], mask[at(15, 25)]]).toEqual([1, 1, 0]);
});

test("the box's corners are in the model's picture", () => {
	expect([...boxPoints({ x: 0.25, y: 0.5, width: 0.25, height: 0.5 }, 1024)]).toEqual([256, 512, 512, 1024]);
});

test("between two looks the shape is between them, and its edge is half grey", () => {
	const one = new Int8Array(SHAPE_SIDE * SHAPE_SIDE).fill(-127), two = one.slice(), greys = new Uint8ClampedArray(one.length * 4);
	[one[0], two[0], one[1], two[1]] = [40, 0, 127, 127];
	const followed = { from: 2, shapes: [one, two] }, first = (time: number) => { shapeGreys(followed, time, greys); return [greys[0], greys[4], greys[8], greys[3]]; };
	// 40 is two steps of the model: surely the thing.
	expect(first(2)).toEqual([255, 255, 0, 255]);
	expect(first(2 + 0.5 / FOLLOW_RATE)).toEqual([192, 255, 0, 255]);
	expect(first(9)).toEqual([128, 255, 0, 255]);
});
