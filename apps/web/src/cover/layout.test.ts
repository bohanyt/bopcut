import { describe, expect, test } from "bun:test";
import { coverLineParams, coverPictureParams, coverSubject, isWideFrame, opaqueBox, type SubjectBox } from "./layout";

const FRAMES = { wide: { width: 1920, height: 1080 }, square: { width: 1080, height: 1080 }, post: { width: 1080, height: 1350 }, tall: { width: 1080, height: 1920 } };
const person: SubjectBox = { left: 0.35, top: 0.2, right: 0.65, bottom: 1 };
const n = (params: Record<string, unknown>, key: string) => Number(params[key]);

/** Where the box of a subject lands on the canvas, in canvas pixels. */
function landed(canvas: { width: number; height: number }, cut: { width: number; height: number }, box: SubjectBox) {
	const { params, outline } = coverSubject({ canvas, cut, box })!;
	const size = Math.min(canvas.width / cut.width, canvas.height / cut.height) * n(params, "transform.scaleX");
	const x = (share: number) => canvas.width / 2 + n(params, "transform.positionX") + (share - 0.5) * cut.width * size;
	const y = (share: number) => canvas.height / 2 + n(params, "transform.positionY") + (share - 0.5) * cut.height * size;
	return { left: x(box.left), right: x(box.right), top: y(box.top), bottom: y(box.bottom), outline: (outline * Math.min(cut.width, cut.height) * size) / 1080 };
}

describe("where everything on a cover goes", () => {
	test("two lines: beside the subject on a wide cover, above it on the others, inside what a profile grid keeps", () => {
		const [first, second] = coverLineParams(FRAMES.wide);
		expect(first).toMatchObject({ textAlign: "left", fontSize: 14.4, color: "#ffffff", "transform.positionX": -864, "fit.width": 883, "fit.lines": 1 });
		expect(second).toMatchObject({ color: "#ffd60a", "transform.positionY": 76 });
		for (const frame of [FRAMES.square, FRAMES.post, FRAMES.tall]) {
			const letters = 0.16 * 1080;
			const [top, below] = coverLineParams(frame).map((line) => frame.height / 2 + n(line, "transform.positionY"));
			expect(coverLineParams(frame)[0].textAlign).toBe("center");
			expect(below - top).toBeGreaterThan(letters);
			// 9:16: a profile grid crops the top and bottom eighth.
			expect(top - letters / 2).toBeGreaterThan(frame === FRAMES.tall ? frame.height / 8 : 0.04 * frame.height);
		}
	});

	test("the picture covers the frame", () => {
		expect(coverPictureParams(FRAMES.tall, FRAMES.wide)).toEqual({ "transform.scaleX": 3.1605, "transform.scaleY": 3.1605 });
		expect(coverPictureParams(FRAMES.wide, FRAMES.wide)["transform.scaleX"]).toBe(1);
		expect(coverPictureParams(FRAMES.wide, {})["transform.scaleX"]).toBe(1);
	});

	test("the subject stands on the bottom edge, below the text or beside it, with the same outline on every frame", () => {
		for (const [name, frame] of Object.entries(FRAMES)) {
			for (const cut of [FRAMES.wide, FRAMES.tall]) {
				const at = landed(frame, cut, person);
				expect(at.bottom).toBeCloseTo(frame.height, -0.5);
				const [, second] = coverLineParams(frame);
				if (name === "wide") expect(at.left).toBeGreaterThan(0.44 * frame.width);
				else expect(at.top).toBeGreaterThan(frame.height / 2 + n(second, "transform.positionY") + 0.08 * 1080);
				expect(at.right).toBeLessThanOrEqual(frame.width + 1);
				expect(Math.abs(at.outline - 24)).toBeLessThan(2.5);
			}
		}
	});

	test("one cut off by a side of the picture stands against that side", () => {
		const at = landed(FRAMES.wide, FRAMES.wide, { left: 0.7, top: 0.1, right: 1, bottom: 1 });
		expect(at.right).toBeCloseTo(1920, -0.5);
		expect(landed(FRAMES.tall, FRAMES.wide, { left: 0, top: 0.1, right: 0.3, bottom: 1 }).left).toBeCloseTo(0, -0.5);
	});

	test("the picture behind covers the frame, with its blurred subject behind the sharp one or out of the frame", () => {
		/** How much of the frame the blurred subject takes beside the sharp one, as a share. */
		const twice = (canvas: { width: number; height: number }, cut: { width: number; height: number }, box: SubjectBox) => {
			const { behind } = coverSubject({ canvas, cut, box })!;
			const size = Math.min(canvas.width / cut.width, canvas.height / cut.height) * n(behind, "transform.scaleX");
			const left = canvas.width / 2 + n(behind, "transform.positionX") - (cut.width * size) / 2;
			const top = canvas.height / 2 + n(behind, "transform.positionY") - (cut.height * size) / 2;
			expect(left).toBeLessThanOrEqual(1);
			expect(top).toBeLessThanOrEqual(1);
			expect(left + cut.width * size).toBeGreaterThanOrEqual(canvas.width - 1);
			expect(top + cut.height * size).toBeGreaterThanOrEqual(canvas.height - 1);
			const sharp = landed(canvas, cut, box);
			let seen = 0;
			for (let x = 0; x < 50; x++) for (let y = 0; y < 50; y++) {
				const at = { x: ((x + 0.5) / 50) * canvas.width, y: ((y + 0.5) / 50) * canvas.height };
				const within = (each: { left: number; top: number; right: number; bottom: number }) => at.x > each.left && at.x < each.right && at.y > each.top && at.y < each.bottom;
				const blurred = { left: left + box.left * cut.width * size, right: left + box.right * cut.width * size, top: top + box.top * cut.height * size, bottom: top + box.bottom * cut.height * size };
				if (within(blurred) && !within(sharp)) seen++;
			}
			return seen / 2500;
		};
		const aside = { left: 0.47, top: 0.26, right: 0.89, bottom: 1 };
		const low = { left: 0.04, top: 0.48, right: 0.96, bottom: 1 };
		// The subject's size covers the frame: right behind it, a little larger.
		expect(twice(FRAMES.wide, FRAMES.wide, aside)).toBeLessThan(0.09);
		// A picture of another shape shows the part of it without the subject.
		expect(twice(FRAMES.wide, FRAMES.tall, low)).toBe(0);
		expect(twice(FRAMES.tall, FRAMES.wide, aside)).toBe(0);
		expect(twice(FRAMES.square, FRAMES.wide, aside)).toBeLessThan(0.08);
	});

	test("no subject: nothing, a speck, or the whole picture", () => {
		for (const box of [null, { left: 0.4, top: 0.4, right: 0.5, bottom: 0.5 }, { left: 0, top: 0, right: 1, bottom: 1 }]) {
			expect(coverSubject({ canvas: FRAMES.wide, cut: FRAMES.wide, box })).toBeNull();
		}
	});

	test("the box is round what is more than half opaque", () => {
		const pixels = new Uint8ClampedArray(4 * 4 * 4);
		for (const [x, y, alpha] of [[1, 1, 255], [2, 3, 200], [0, 0, 100]]) pixels[(y * 4 + x) * 4 + 3] = alpha;
		expect(opaqueBox(pixels, { width: 4, height: 4 })).toEqual({ left: 0.25, top: 0.25, right: 0.75, bottom: 1 });
		expect(opaqueBox(new Uint8ClampedArray(16), { width: 2, height: 2 })).toBeNull();
	});

	test("16:9 frames", () => {
		expect([FRAMES.wide, { width: 1280, height: 720 }, FRAMES.square, FRAMES.tall].map(isWideFrame)).toEqual([true, true, false, false]);
	});
});
