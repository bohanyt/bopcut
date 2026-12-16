import { expect, test } from "bun:test";
import { SCREEN_BLUE, SCREEN_GREEN } from "@/effects/definitions/green-screen";
import { colorAt, guessKeyColor, type Picture, pointInClip } from "./key-color";

type Rgb = readonly [number, number, number];
const rgb = (hex: string): Rgb => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as unknown as Rgb;

/** A picture painted by a function of the place (fractions), opaque unless it answers null. */
function picture(paint: (x: number, y: number) => Rgb | null, width = 320, height = 180): Picture {
	const data = new Uint8ClampedArray(width * height * 4);
	for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
		const color = paint(x / width, y / height);
		if (color) data.set([...color, 255], (y * width + x) * 4);
	}
	return { width, height, data };
}
const inMiddle = (x: number, y: number) => Math.abs(x - 0.5) < 0.2 && y > 0.2;
const near = (hex: string | null, want: Rgb, off = 12) => {
	expect(hex).not.toBeNull();
	for (const [channel, value] of rgb(hex ?? "#000000").entries()) expect(Math.abs(value - want[channel])).toBeLessThanOrEqual(off);
};

test("the screen behind the subject is found: green, bright digital green and blue", () => {
	const skin: Rgb = [214, 160, 132];
	for (const screen of [rgb(SCREEN_GREEN), [4, 244, 4], rgb(SCREEN_BLUE), [20, 30, 230]] as Rgb[]) {
		near(guessKeyColor(picture((x, y) => inMiddle(x, y) ? skin : screen)), screen, 2);
	}
});

test("an unevenly lit screen gives its middle shade, also between black bars", () => {
	const lit = (x: number): Rgb => [0, Math.round(120 + 80 * x), Math.round(45 + 30 * x)];
	near(guessKeyColor(picture((x, y) => inMiddle(x, y) ? [30, 20, 20] : lit(x))), [0, 160, 60], 10);
	near(guessKeyColor(picture((x) => x < 0.3 || x > 0.7 ? [0, 0, 0] : [0, 177, 64])), [0, 177, 64], 2);
});

test("no screen is made up: gray, skin, and a small green thing on a white wall", () => {
	expect(guessKeyColor(picture(() => [128, 128, 128]))).toBeNull();
	expect(guessKeyColor(picture(() => [214, 160, 132]))).toBeNull();
	expect(guessKeyColor(picture((x, y) => x > 0.4 && x < 0.6 && y > 0.4 && y < 0.7 ? [0, 177, 64] : [240, 240, 240]))).toBeNull();
	// What is transparent already has no color to take out.
	expect(guessKeyColor(picture(() => null))).toBeNull();
});

test("a blue shirt in front of a green screen does not win", () => {
	near(guessKeyColor(picture((x, y) => inMiddle(x, y) ? [20, 40, 190] : [0, 177, 64])), [0, 177, 64], 2);
});

test("the color at a point is the mean around it, and null where the picture is transparent", () => {
	const half = picture((x) => x < 0.5 ? [10, 200, 30] : null);
	expect(colorAt(half, { x: 0.25, y: 0.5 })).toBe("#0ac81e");
	expect(colorAt(half, { x: 0.75, y: 0.5 })).toBeNull();
	// The last pixel, not one past it.
	expect(colorAt(picture(() => [1, 2, 3]), { x: 1, y: 1 })).toBe("#010203");
});

test("a click is found in the clip's own picture through its size, flip and rotation", () => {
	const bounds = { cx: 960, cy: 540, width: 800, height: 400, rotation: 0 };
	expect(pointInClip(bounds, { x: 560, y: 340 })).toEqual({ x: 0, y: 0 });
	expect(pointInClip(bounds, { x: 1160, y: 640 })).toEqual({ x: 0.75, y: 0.75 });
	expect(pointInClip(bounds, { x: 1400, y: 540 })).toBeNull();
	// Mirrored: the left of the preview is the right of the picture.
	expect(pointInClip({ ...bounds, width: -800 }, { x: 760, y: 540 })).toEqual({ x: 0.75, y: 0.5 });
	// A quarter turn clockwise: the clip's right end is at the bottom.
	const turned = pointInClip({ ...bounds, rotation: 90 }, { x: 960, y: 740 });
	expect(turned?.x).toBeCloseTo(0.75, 6);
	expect(turned?.y).toBeCloseTo(0.5, 6);
});
