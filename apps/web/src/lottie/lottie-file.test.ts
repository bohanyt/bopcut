import { describe, expect, test } from "bun:test";
import { LOTTIE_NOT_LOTTIE, isDotLottieFile, lottieFrameAt, lottieRenderSize, readLottieHeader } from "./lottie-file";

const lottie = (fields: Record<string, unknown> = {}) => JSON.stringify({ v: "5.7.4", w: 512, h: 256, fr: 30, ip: 0, op: 90, layers: [], ...fields });

describe("readLottieHeader", () => {
	test("reads the size, frame rate and frames between the in and out points", () => {
		expect(readLottieHeader(lottie())).toEqual({ width: 512, height: 256, frameRate: 30, frames: 90 });
		expect(readLottieHeader(lottie({ ip: 10, op: 70 })).frames).toBe(60);
	});

	test.each([
		["text that is not JSON", "{ not json"],
		["a JSON list", "[]"],
		["JSON without layers", JSON.stringify({ w: 512, h: 256, fr: 30, ip: 0, op: 90 })],
		["a zero width", lottie({ w: 0 })],
		["no frame rate", lottie({ fr: undefined })],
		["an out point before the in point", lottie({ ip: 90, op: 10 })],
		["a size given as text", lottie({ w: "512" })],
		["a project file", JSON.stringify({ id: "p1", scenes: [] })],
	])("refuses %s as not a Lottie animation", (_, text) => {
		expect(() => readLottieHeader(text)).toThrow(LOTTIE_NOT_LOTTIE);
	});
});

test("tells a dotLottie from Lottie JSON by its extension", () => {
	expect(isDotLottieFile({ name: "confetti.lottie" })).toBe(true);
	expect(isDotLottieFile({ name: "Confetti.LOTTIE" })).toBe(true);
	expect(isDotLottieFile({ name: "confetti.json" })).toBe(false);
});

describe("lottieFrameAt", () => {
	const animation = { frames: 60, duration: 2 };

	test("counts frames from the clip's start, with fractions for smooth playback", () => {
		expect(lottieFrameAt({ ...animation, seconds: 0 })).toBe(0);
		expect(lottieFrameAt({ ...animation, seconds: 1 })).toBe(30);
		expect(lottieFrameAt({ ...animation, seconds: 1 / 60 })).toBeCloseTo(0.5);
	});

	test("plays the animation again from its start when the clip is longer", () => {
		expect(lottieFrameAt({ ...animation, seconds: 2 })).toBe(0);
		expect(lottieFrameAt({ ...animation, seconds: 5 })).toBe(30);
	});

	test("never asks for a frame past the last one", () => {
		expect(lottieFrameAt({ ...animation, seconds: 1.999 })).toBeLessThanOrEqual(59);
		expect(lottieFrameAt({ ...animation, seconds: 1.999 })).toBeGreaterThan(58.9);
	});

	test("shows the first frame for a time or an animation it cannot use", () => {
		expect(lottieFrameAt({ ...animation, seconds: Number.NaN })).toBe(0);
		expect(lottieFrameAt({ frames: 0, duration: 2, seconds: 1 })).toBe(0);
		expect(lottieFrameAt({ frames: 60, duration: 0, seconds: 1 })).toBe(0);
	});
});

describe("lottieRenderSize", () => {
	const square = { width: 500, height: 500, canvasWidth: 1920, canvasHeight: 1080 };

	test("draws the animation at the size it fills in the canvas, keeping its shape", () => {
		expect(lottieRenderSize({ ...square, renderScale: 1, scale: 1 })).toEqual({ width: 1080, height: 1080 });
		expect(lottieRenderSize({ width: 800, height: 200, canvasWidth: 1080, canvasHeight: 1920, renderScale: 1, scale: 1 })).toEqual({ width: 1080, height: 270 });
	});

	test("follows the preview's scale and draws larger where the clip is scaled up", () => {
		expect(lottieRenderSize({ ...square, renderScale: 0.5, scale: 1 })).toEqual({ width: 540, height: 540 });
		expect(lottieRenderSize({ ...square, renderScale: 1, scale: 2 })).toEqual({ width: 2160, height: 2160 });
		// Scaled down, it is still drawn at the fitted size: the compositor shrinks it.
		expect(lottieRenderSize({ ...square, renderScale: 1, scale: 0.25 })).toEqual({ width: 1080, height: 1080 });
	});

	test("keeps the longest side within the limit", () => {
		expect(lottieRenderSize({ ...square, renderScale: 1, scale: 10 })).toEqual({ width: 4096, height: 4096 });
		expect(lottieRenderSize({ width: 1000, height: 250, canvasWidth: 1920, canvasHeight: 1080, renderScale: 1, scale: 4, maxSize: 2048 })).toEqual({ width: 2048, height: 512 });
	});

	test("gives at least one pixel for sizes it cannot use", () => {
		expect(lottieRenderSize({ width: 0, height: Number.NaN, canvasWidth: 1920, canvasHeight: 1080, renderScale: 0, scale: Number.NaN })).toEqual({ width: 1080, height: 1080 });
	});
});
