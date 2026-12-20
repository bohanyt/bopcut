import { expect, test } from "bun:test";
import { takeOffBackground } from "./see-through";

/** A colour with its opacity, drawn over black or white as the compositor does. */
const over = (base: number, [r, g, b, a]: number[]) => [r, g, b].map((value) => Math.round((value * a) / 255 + (base * (255 - a)) / 255)).concat(255);

test("gives back each pixel's colour and opacity from the picture over black and over white", () => {
	const pixels = [
		[200, 30, 90, 255], // Covers the background.
		[255, 255, 255, 255],
		[0, 0, 0, 255],
		[240, 120, 60, 128], // A soft edge.
		[10, 250, 130, 64],
		[0, 0, 0, 0], // Nothing there.
	];
	const black = new Uint8ClampedArray(pixels.flatMap((pixel) => over(0, pixel)));
	const white = new Uint8ClampedArray(pixels.flatMap((pixel) => over(255, pixel)));
	takeOffBackground(black, white);
	pixels.forEach((pixel, i) => {
		pixel.forEach((value, channel) => expect(Math.abs(black[i * 4 + channel] - value)).toBeLessThanOrEqual(3));
	});
	// Nothing and everything are exact: no haze over the empty part, no hole in a solid one.
	expect([black[3], black[7], black[11], black[23]]).toEqual([255, 255, 255, 0]);
});

test("a difference of one in a channel, from rounding, leaves a pixel solid", () => {
	const black = new Uint8ClampedArray([100, 100, 100, 255]);
	takeOffBackground(black, new Uint8ClampedArray([101, 100, 101, 255]));
	expect([...black]).toEqual([100, 100, 100, 255]);
});
