import { expect, test } from "bun:test";
import { aboveAndBelow, brightAsPicture, brightPictureName, halfSize, hdrAsPicture, isBrightPicture, isHdrFile, lightAsHalves, readHdr, toHalf } from "./hdr";

const text = (value: string) => [...value].map((letter) => letter.charCodeAt(0));

/** Red, green, blue as the four bytes an `.hdr` holds them in. */
function packed([red, green, blue]: number[]): number[] {
	const most = Math.max(red, green, blue);
	if (most <= 1e-32) return [0, 0, 0, 0];
	const exponent = Math.floor(Math.log2(most)) + 1, scale = 256 / 2 ** exponent;
	return [Math.floor(red * scale), Math.floor(green * scale), Math.floor(blue * scale), exponent + 128];
}

/** A made-up `.hdr`: `pixels` row by row from the top, plain or with each row packed in runs. */
function hdr(width: number, pixels: number[][], { runs = false, size = `-Y ${pixels.length / width} +X ${width}` } = {}): Uint8Array {
	const bytes = text(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n${size}\n`);
	for (let y = 0; y < pixels.length / width; y++) {
		const row = pixels.slice(y * width, (y + 1) * width).map(packed);
		if (!runs) bytes.push(...row.flat());
		else {
			bytes.push(2, 2, width >> 8, width & 255);
			// The first half of each channel as it is, the rest as one run when it is all the same.
			for (let channel = 0; channel < 4; channel++) {
				const values = row.map((pixel) => pixel[channel]), half = width >> 1;
				bytes.push(half, ...values.slice(0, half));
				if (values.slice(half).every((value) => value === values[half])) bytes.push(128 + width - half, values[half]);
				else bytes.push(width - half, ...values.slice(half));
			}
		}
	}
	return Uint8Array.from(bytes);
}

/** A half float back as a number. */
function fromHalf(half: number): number {
	const [sign, exponent, part] = [half & 0x8000 ? -1 : 1, (half >> 10) & 31, half & 1023];
	return sign * (exponent === 0 ? part * 2 ** -24 : (1 + part / 1024) * 2 ** (exponent - 15));
}

const LAMP = [600, 300, 152], WALL = [0.5, 0.25, 0.125], DARK = [0.02, 0.02, 0.04];

test("an .hdr is read plain and packed in runs, with lamps far brighter than white", () => {
	const pixels = [LAMP, WALL, WALL, WALL, WALL, WALL, WALL, WALL, DARK, DARK, DARK, DARK, DARK, DARK, DARK, DARK];
	for (const runs of [false, true]) {
		const { width, height, rgb } = readHdr(hdr(8, pixels, { runs }));
		expect([width, height]).toEqual([8, 2]);
		expect([...rgb.slice(0, 3)]).toEqual(LAMP);
		expect([...rgb.slice(3, 6)]).toEqual([0.5, 0.25, 0.125]);
		expect(rgb[8 * 3]).toBeCloseTo(0.02, 3);
		expect(rgb[8 * 3 + 2]).toBeCloseTo(0.04, 3);
	}
});

test("rows from the bottom up and columns from the right are turned as a picture is", () => {
	const upright = readHdr(hdr(2, [LAMP, WALL, DARK, DARK]));
	expect([...readHdr(hdr(2, [DARK, DARK, LAMP, WALL], { size: "+Y 2 +X 2" })).rgb]).toEqual([...upright.rgb]);
	expect([...readHdr(hdr(2, [WALL, LAMP, DARK, DARK], { size: "-Y 2 -X 2" })).rgb]).toEqual([...upright.rgb]);
});

test("a file that is no .hdr says what is wrong with it", () => {
	expect(() => readHdr(Uint8Array.from(text("PNG\n")))).toThrow("This is not an .hdr picture");
	expect(() => readHdr(Uint8Array.from(text("#?RADIANCE\nFORMAT=32-bit_rle_xyze\n\n-Y 1 +X 1\n")))).toThrow("only 32-bit_rle_rgbe can be read");
	expect(() => readHdr(Uint8Array.from(text("#?RADIANCE\n\n")))).toThrow("does not say how large it is");
	expect(() => readHdr(hdr(2, [LAMP, WALL]).slice(0, -3))).toThrow("ends before its last row");
	// Packed in runs, cut off in the last run: one that repeats a byte, and one of bytes as they are.
	const same = hdr(8, [LAMP, WALL, DARK, WALL, LAMP, LAMP, LAMP, LAMP, ...Array<number[]>(8).fill(WALL)], { runs: true });
	const mixed = hdr(8, [...Array<number[]>(8).fill(WALL), LAMP, WALL, DARK, WALL, LAMP, WALL, DARK, [500, 300, 152]], { runs: true });
	for (const whole of [same, mixed]) {
		expect(readHdr(whole).height).toBe(2);
		for (const less of [1, 2, 3]) expect(() => readHdr(whole.slice(0, -less))).toThrow("This .hdr ends before its last row.");
	}
	expect(() => readHdr(Uint8Array.from(text("#?RADIANCE\n\n-Y 9000 +X 9000\n")))).toThrow("larger than 8192 by 4096");
});

test("an .hdr kept as a picture gives its light back: the photo above, how much brighter below", () => {
	const kept = brightAsPicture(readHdr(hdr(2, [LAMP, WALL, DARK, [1, 1, 1]])));
	expect([kept.width, kept.height]).toEqual([2, 4]);
	// The lamp is its own color at white, and nine doublings brighter; the wall is as it is.
	expect([...kept.rgba.slice(0, 4)]).toEqual([254, 186, 137, 255]);
	expect(kept.rgba[16]).toBe(131);
	expect([kept.rgba[20], kept.rgba[24], kept.rgba[28]]).toEqual([0, 0, 0]);
	const { width, height, data } = lightAsHalves({ ...kept, bright: true }, 4096, 10_000);
	expect([width, height, data.length]).toEqual([2, 2, 16]);
	// Rows from the bottom up: the dark row first.
	const light = [...data].map(fromHalf);
	expect(light[0]).toBeCloseTo(0.02, 2);
	expect(light.slice(4, 8).map((value) => Math.round(value * 100) / 100)).toEqual([1, 1, 1, 1]);
	for (const [index, value] of LAMP.entries()) expect(Math.abs(light[8 + index] / value - 1)).toBeLessThan(0.02);
	for (const [index, value] of WALL.entries()) expect(Math.abs(light[12 + index] / value - 1)).toBeLessThan(0.02);
	// An ordinary picture is light as it is, up to white; nothing is brighter than asked.
	const plain = lightAsHalves({ width: 1, height: 2, rgba: Uint8Array.from([255, 255, 255, 255, 0, 0, 0, 255]), bright: false }, 4096, 10_000);
	expect([...plain.data].map(fromHalf)).toEqual([0, 0, 0, 1, 1, 1, 1, 1]);
	expect(fromHalf(lightAsHalves({ ...kept, bright: true }, 4096, 64).data[8])).toBe(64);
});

test("a picture too wide for the graphics card is taken smaller, and a small lamp keeps its light", () => {
	const pixels = Array.from({ length: 32 }, (_, index) => (index === 5 ? [800, 800, 800] : [0, 0, 0]));
	const half = halfSize(readHdr(hdr(8, pixels)));
	expect([half.width, half.height]).toEqual([4, 2]);
	expect([...half.rgb.slice(6, 9)]).toEqual([200, 200, 200]);
	const kept = brightAsPicture(readHdr(hdr(8, pixels)));
	const { width, height, data } = lightAsHalves({ ...kept, bright: true }, 2, 10_000);
	expect([width, height]).toEqual([2, 1]);
	// One of the sixteen pixels of its square.
	expect(Math.abs(fromHalf(data[4]) / 50 - 1)).toBeLessThan(0.02);
	expect(fromHalf(data[0])).toBe(0);
	expect(hdrAsPicture(hdr(8, pixels)).height).toBe(8);
});

test("a half float is the nearest the graphics card holds", () => {
	expect([0, 1, 2, 0.5, -1, 65504, 1e9].map(toHalf)).toEqual([0, 0x3c00, 0x4000, 0x3800, 0xbc00, 0x7bff, 0x7bff]);
	for (const value of [0.001, 0.2, 3.7, 123.4, 5000]) expect(Math.abs(fromHalf(toHalf(value)) / value - 1)).toBeLessThan(0.001);
	expect(fromHalf(toHalf(1e-6))).toBeCloseTo(1e-6, 7);
});

test("what a photo of a place is like above and below, for things that mirror nothing", () => {
	const sky = [70, 120, 255, 255], street = [40, 40, 40, 255];
	const rgba = Uint8Array.from([...sky, ...sky, ...street, ...street]);
	expect(aboveAndBelow({ width: 2, height: 2, rgba, bright: false })).toEqual({ above: "#4678ff", below: "#282828" });
	const kept = brightAsPicture(readHdr(hdr(2, [LAMP, LAMP, DARK, DARK])));
	// A lamp far brighter than white keeps its hue.
	expect(aboveAndBelow({ ...kept, bright: true })).toEqual({ above: "#ffbb8a", below: "#262638" });
	// One pixel on a lamp among 255 of night sky does not make the light from above white.
	const night = [0.01, 0.012, 0.03], most = Array.from({ length: 256 }, (_, at) => (at === 0 ? LAMP : at < 128 ? night : DARK));
	const { above } = aboveAndBelow({ ...brightAsPicture(readHdr(hdr(16, most))), bright: true });
	expect(Number.parseInt(above.slice(1, 3), 16)).toBeLessThan(0x80);
});

test("an .hdr and the picture it is kept as are told by their names", () => {
	expect([isHdrFile({ name: "Street.HDR" }), isHdrFile({ name: "street.hdr.png" }), isHdrFile({ name: "street.png" })]).toEqual([true, false, false]);
	expect(brightPictureName("Street.HDR")).toBe("Street.hdr.png");
	expect([isBrightPicture({ name: "Street.hdr.png" }), isBrightPicture({ name: "street.png" })]).toEqual([true, false]);
});
