import { expect, test } from "bun:test";
import { characterView, cleanMask, evenPooling, maskBox, wholeView } from "./matte-shape";

const SIDE = 100;
function mask(draw: (set: (x: number, y: number, value: number) => void) => void) {
	const values = new Float32Array(SIDE * SIDE);
	draw((x, y, value) => { values[y * SIDE + x] = value; });
	return values;
}
const at = (values: Float32Array, x: number, y: number) => values[y * SIDE + x];
const block = (set: (x: number, y: number, value: number) => void, x: number, y: number, size: number, value = 1) => {
	for (let down = y; down < y + size; down++) for (let across = x; across < x + size; across++) set(across, down, value);
};

test("a mask is firm with a soft edge, and loses specks and pinholes but no real gap", () => {
	const cleaned = cleanMask(mask((set) => {
		block(set, 20, 20, 40);
		set(19, 30, 0.45);
		block(set, 30, 30, 1, 0);
		block(set, 40, 40, 6, 0);
		block(set, 80, 80, 3);
		set(83, 81, 0.25);
	}), SIDE);
	expect(at(cleaned, 25, 25)).toBe(1);
	expect(at(cleaned, 19, 30)).toBeCloseTo(0.5);
	expect(at(cleaned, 30, 30)).toBe(1);
	expect(at(cleaned, 42, 42)).toBe(0);
	expect(at(cleaned, 81, 81)).toBe(0);
	expect(at(cleaned, 83, 81)).toBe(0);
});

test("the character's box is in the picture's pixels, and an empty mask has none", () => {
	const view = wholeView(2000, 1000);
	expect(view).toEqual({ x: 0, y: -500, side: 2000 });
	expect(maskBox(mask((set) => block(set, 80, 50, 10)), view, SIDE)).toEqual({ left: 1600, top: 500, right: 1800, bottom: 700 });
	expect(maskBox(new Float32Array(SIDE * SIDE), view, SIDE)).toBeNull();
});

test("a small character in a corner fills the model's view with room to move, over every frame looked at", () => {
	const view = characterView([{ left: 1600, top: 500, right: 1800, bottom: 700 }, null, { left: 1700, top: 600, right: 2000, bottom: 1000 }], 2000, 1000)!;
	expect(view.side).toBeCloseTo(500 * 1.36);
	expect(view.x + view.side / 2).toBe(1800);
	expect(view.y + view.side / 2).toBe(750);
	expect(characterView([{ left: 0, top: 0, right: 1700, bottom: 1000 }], 2000, 1000)).toEqual(wholeView(2000, 1000));
	expect(characterView([null, null], 2000, 1000)).toBeNull();
});

test("only the pooling layers' rounding up is turned off in the model", () => {
	const name = [...new TextEncoder().encode("ceil_mode")];
	const model = new Uint8Array([9, 99, ...name, 0x18, 0x01, 7, ...name, 0x18, 0x00, ...name, 0x20, 0x01]);
	const before = [...model];
	expect(evenPooling(model)).toBe(1);
	before[2 + name.length + 1] = 0;
	expect([...model]).toEqual(before);
});
