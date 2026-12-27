import { expect, test } from "bun:test";
import { areaBox, characterView, cleanMask, dropSpecks, evenPooling, maskBoxes, overlaidBoxes, patches, squareAround, steadyMask, wholeView, within } from "./matte-shape";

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

test("connected pixels are one patch, and a patch at any side of the picture is known to be there", () => {
	// Two lone pixels that touch at a corner only, one patch down the right side, and one in the bottom row.
	const inside = new Uint8Array(36), found: [number[], boolean][] = [];
	for (const pixel of [7, 14, 11, 17, 23, 32, 33]) inside[pixel] = 1;
	patches(inside, 1, 6, (pixels, edge) => found.push([[...pixels].sort((a, b) => a - b), edge]));
	expect(found).toEqual([[[7], false], [[11, 17, 23], true], [[14], false], [[32, 33], true]]);
});

test("a thin line left of another character goes, and the character stays", () => {
	const left = dropSpecks(mask((set) => { block(set, 20, 20, 30); set(19, 25, 0.4); for (let y = 60; y < 80; y++) set(70, y, 0.9); }), SIDE);
	expect([at(left, 25, 25), at(left, 19, 25), at(left, 70, 70)]).toEqual([1, expect.closeTo(0.4), 0]);
});

test("each character's box is in the picture's pixels, and an empty mask has none", () => {
	const view = wholeView(2000, 1000);
	expect(view).toEqual({ x: 0, y: -500, side: 2000 });
	expect(maskBoxes(mask((set) => { block(set, 80, 50, 10); block(set, 10, 30, 5); }), view, SIDE)).toEqual([
		{ left: 200, top: 100, right: 300, bottom: 200 }, { left: 1600, top: 500, right: 1800, bottom: 700 },
	]);
	expect(maskBoxes(new Float32Array(SIDE * SIDE), view, SIDE)).toEqual([]);
});

test("a small character in a corner fills the model's view with room to move, over every frame looked at", () => {
	const view = characterView([{ left: 1600, top: 500, right: 1800, bottom: 700 }, { left: 1700, top: 600, right: 2000, bottom: 1000 }], 2000, 1000)!;
	expect(view.side).toBeCloseTo(500 * 1.36);
	expect(view.x + view.side / 2).toBe(1800);
	expect(view.y + view.side / 2).toBe(750);
	expect(characterView([{ left: 0, top: 0, right: 1700, bottom: 1000 }], 2000, 1000)).toEqual(wholeView(2000, 1000));
	expect(characterView([], 2000, 1000)).toBeNull();
});

test("a character gone for one frame is put back, a flash of background goes, and a moving edge stays as it is", () => {
	const there = () => mask((set) => block(set, 20, 20, 30));
	const gone = steadyMask(there(), new Float32Array(SIDE * SIDE), there(), SIDE);
	expect([at(gone, 25, 25), at(gone, 49, 49), at(gone, 55, 55)]).toEqual([1, 1, 0]);
	const flash = steadyMask(there(), mask((set) => { block(set, 20, 20, 30); block(set, 60, 60, 20); }), there(), SIDE);
	expect([at(flash, 25, 25), at(flash, 70, 70)]).toEqual([1, 0]);
	// It moves to the right by two pixels in each frame.
	const moves = steadyMask(mask((set) => block(set, 20, 20, 30)), mask((set) => block(set, 22, 20, 30)), mask((set) => block(set, 24, 20, 30)), SIDE);
	expect([at(moves, 21, 30), at(moves, 22, 30), at(moves, 51, 30), at(moves, 52, 30)]).toEqual([0, 1, 1, 0]);
	// One that leaves, and is gone in the next frame too, is not put back.
	expect(at(steadyMask(there(), new Float32Array(SIDE * SIDE), new Float32Array(SIDE * SIDE), SIDE), 25, 25)).toBe(0);
});

test("a VTuber in the corner is meant, not the drawn characters of the game behind", () => {
	const box = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height });
	const streamer = (move = 0) => box(1600 + move, 700, 250, 300), guest = box(1880, 760, 120, 240), hero = (x: number) => box(x, 300, 200, 450);
	const found = overlaidBoxes([[streamer(), hero(300)], [streamer(20), hero(600)], [streamer(5), guest, hero(900)], [hero(900)], [streamer(), hero(700)], [streamer(), hero(100)]], 2000, 1000);
	// The guest came later and stands beside it.
	expect(found).toEqual([streamer(), streamer(20), streamer(5), guest, streamer(), streamer()]);
	expect(characterView(found, 2000, 1000)!.side).toBeCloseTo(400 * 1.36);
	// Nobody stays at the edge, or the one there fills the picture: everyone is meant, as in an anime.
	expect(overlaidBoxes([[hero(300)], [hero(600)], [hero(1800)]], 2000, 1000)).toHaveLength(3);
	expect(overlaidBoxes([[box(0, 0, 1200, 1000), hero(1500)], [box(0, 0, 1200, 1000), hero(1500)]], 2000, 1000)).toHaveLength(4);
	expect(overlaidBoxes([[streamer(), hero(300)]], 2000, 1000)).toHaveLength(2);
});

test("an area the person chose is looked at by itself, and what reaches out of it is cut off", () => {
	const part = areaBox({ x: 0.5, y: 0.5, width: 0.25, height: 0.5 }, 2000, 1000);
	expect(part).toEqual({ left: 1000, top: 500, right: 1500, bottom: 1000 });
	expect(squareAround(part)).toEqual({ x: 1000, y: 500, side: 500 });
	expect(within({ left: 900, top: 600, right: 1200, bottom: 1100 }, part)).toEqual({ left: 1000, top: 600, right: 1200, bottom: 1000 });
	expect(within({ left: 0, top: 0, right: 900, bottom: 400 }, part)).toBeNull();
});

test("only the pooling layers' rounding up is turned off in the model", () => {
	const name = [...new TextEncoder().encode("ceil_mode")];
	const model = new Uint8Array([9, 99, ...name, 0x18, 0x01, 7, ...name, 0x18, 0x00, ...name, 0x20, 0x01]);
	const before = [...model];
	expect(evenPooling(model)).toBe(1);
	before[2 + name.length + 1] = 0;
	expect([...model]).toEqual(before);
});
