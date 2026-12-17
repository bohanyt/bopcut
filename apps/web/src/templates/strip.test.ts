import { describe, expect, test } from "bun:test";
import { cropAround, drawnBox } from "./strip";

const GREY = [124, 128, 136] as const;

/** A picture of the background with one rectangle on it. */
function picture(width: number, height: number, box?: { left: number; top: number; right: number; bottom: number }) {
	const data = new Uint8ClampedArray(width * height * 4);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const inside = box && x >= box.left && x < box.right && y >= box.top && y < box.bottom;
			data.set([...(inside ? [250, 200, 20] : GREY), 255], (y * width + x) * 4);
		}
	}
	return data;
}

describe("what a template's picture shows", () => {
	test("the box is right around what is drawn, also at the edges", () => {
		const box = { left: 3, top: 2, right: 9, bottom: 5 };
		expect(drawnBox(picture(16, 9, box), 16, 9, GREY)).toEqual(box);
		const corner = { left: 15, top: 8, right: 16, bottom: 9 };
		expect(drawnBox(picture(16, 9, corner), 16, 9, GREY)).toEqual(corner);
		expect(drawnBox(picture(16, 9), 16, 9, GREY)).toBeNull();
	});

	test("a small design is shown close, in the shape of the frame and with room around it", () => {
		const crop = cropAround([null, { left: 900, top: 500, right: 1000, bottom: 540 }], { width: 1920, height: 1080 });
		expect(crop.width / crop.height).toBeCloseTo(1920 / 1080, 5);
		expect(crop.width).toBeLessThan(1920 / 2);
		expect(crop.x).toBeLessThan(900);
		expect(crop.x + crop.width).toBeGreaterThan(1000);
		expect(crop.x + crop.width / 2).toBeCloseTo(950, 5);
	});

	test("it holds the design at all its moments and never leaves the frame", () => {
		const boxes = [{ left: 0, top: 900, right: 60, bottom: 1080 }, { left: 0, top: 800, right: 700, bottom: 1000 }];
		const crop = cropAround(boxes, { width: 1920, height: 1080 });
		expect([crop.x, crop.y + crop.height]).toEqual([0, 1080]);
		expect(crop.y).toBeLessThan(800);
		expect(crop.width).toBeGreaterThan(700);
	});

	test("a design as large as the frame, and one that draws nothing, show the whole frame", () => {
		const whole = { x: 0, y: 0, width: 1080, height: 1920 };
		expect(cropAround([{ left: 0, top: 0, right: 1080, bottom: 1920 }], whole)).toEqual(whole);
		expect(cropAround([null, null], whole)).toEqual(whole);
	});
});
