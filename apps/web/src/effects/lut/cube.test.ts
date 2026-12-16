import { describe, expect, test } from "bun:test";
import { LutFileError, MAX_LUT_BYTES, lookUp, parseCube, readCubeFile } from "./cube";

/** A cube whose colors follow no pattern, so a swapped channel or a corner read from the wrong place shows. */
function mixed3d(steps = 5): string {
	const lines = ["# made for a test", 'TITLE "Mixed"', `LUT_3D_SIZE ${steps}`];
	for (let b = 0; b < steps; b++) for (let g = 0; g < steps; g++) for (let r = 0; r < steps; r++) {
		lines.push([0, 1, 2].map((c) => (((r * 7 + g * 13 + b * 29 + c * 17 + r * g * 3 + g * b * 5) % 101) / 100).toFixed(2)).join(" "));
	}
	return lines.join("\n");
}
const mixed1d = ["LUT_1D_SIZE 7", ...Array.from({ length: 7 }, (_, i) => [0, 1, 2].map((c) => (((i * i * 3 + i * c * 5 + c * 11) % 101) / 100).toFixed(2)).join(" "))].join("\n");
const none = (size: string, colors: number) => `${size}\n${"0 0 0\n".repeat(colors)}`;

type Expected = [[number, number, number], [number, number, number]][];
/** What FFmpeg 9 makes of these colors with `lut3d=interp=tetrahedral` (16-bit RGB) and `lut1d=interp=linear`. */
const FFMPEG_3D: Expected = [
	[[0, 0, 0], [0, 0.17, 0.34]],
	[[255, 255, 255], [0.21, 0.38, 0.55]],
	[[255, 0, 0], [0.28, 0.45, 0.62]],
	[[12, 200, 90], [0.6611, 0.8311, 0.2683]],
	[[90, 12, 200], [0.6636, 0.2395, 0.2708]],
	[[200, 90, 12], [0.4217, 0.5917, 0.7617]],
	[[128, 127, 126], [0.3037, 0.4579, 0.62]],
	[[33, 34, 240], [0.5472, 0.4795, 0.6495]],
	[[250, 10, 130], [0.7643, 0.162, 0.2527]],
	[[64, 64, 64], [0.5689, 0.7389, 0.9089]],
];
const FFMPEG_1D: Expected = [
	[[0, 0, 0], [0, 0.11, 0.22]],
	[[255, 255, 255], [0.07, 0.48, 0.89]],
	[[12, 200, 90], [0.0085, 0.3029, 0.5694]],
	[[90, 12, 200], [0.1376, 0.1326, 0.3512]],
	[[200, 90, 12], [0.6706, 0.3535, 0.2567]],
	[[128, 127, 126], [0.2725, 0.5276, 0.7812]],
	[[250, 10, 130], [0.15, 0.1288, 0.7488]],
];

describe("a LUT's colors", () => {
	for (const [name, text, colors] of [["3D", mixed3d(), FFMPEG_3D], ["1D", mixed1d, FFMPEG_1D]] as const) {
		test(`a ${name} LUT gives the colors FFmpeg gives`, () => {
			const cube = parseCube(text);
			for (const [from, to] of colors) {
				const made = lookUp(cube, [from[0] / 255, from[1] / 255, from[2] / 255]);
				for (const channel of [0, 1, 2]) expect(Math.abs(made[channel] - to[channel])).toBeLessThan(0.0002);
			}
		});
	}

	test("a LUT made for another range of colors is read across that range, and stays at its ends outside it", () => {
		const cube = parseCube("LUT_1D_SIZE 2\nDOMAIN_MIN 0.2 0 0\nDOMAIN_MAX 0.6 1 2\n0 0 0\n1 1 1");
		expect(lookUp(cube, [0.4, 0.5, 1]).map((value) => Math.round(value * 100) / 100)).toEqual([0.5, 0.5, 0.5]);
		expect(lookUp(cube, [0.1, 0, 0])[0]).toBe(0);
		expect(lookUp(cube, [0.9, 0, 0])[0]).toBe(1);
		// As Resolve writes it.
		expect(parseCube("LUT_3D_SIZE 2\nLUT_3D_INPUT_RANGE -0.5 1.5\n" + "0 0 0\n".repeat(8))).toMatchObject({ start: [-0.5, -0.5, -0.5], end: [1.5, 1.5, 1.5] });
	});
});

describe("reading a .cube file", () => {
	test("reads the title, with comments, blank lines, tabs, Windows line ends and a byte order mark", () => {
		const text = `﻿${mixed3d(2)}\n\n# the end\n`.replaceAll("\n", "\r\n").replaceAll(" 0.", "\t0.");
		const cube = parseCube(text);
		expect(cube).toMatchObject({ kind: "3d", steps: 2, title: "Mixed", start: [0, 0, 0], end: [1, 1, 1] });
		expect(cube.values).toEqual(parseCube(mixed3d(2)).values);
		expect(cube.values).toHaveLength(8 * 4);
	});

	test("words of the program that wrote it, and numbers like 1e-5 or -0.01, do not stop it", () => {
		const cube = parseCube("LUT_1D_SIZE 2\nLUT_IN_VIDEO_RANGE\n1e-5 -0.01 0\n1 1.2 1");
		expect([...cube.values.slice(0, 2)].map((value) => Math.round(value * 1e6) / 1e6)).toEqual([0.00001, -0.01]);
		expect(lookUp(cube, [0, 0, 0])[1]).toBe(0);
		expect(lookUp(cube, [1, 1, 1])[1]).toBe(1);
	});

	for (const [name, text, message] of [
		["no size", "0 0 0\n1 1 1", "has no LUT_3D_SIZE or LUT_1D_SIZE"],
		["another kind of file", "<html>\n<body>", "has no LUT_3D_SIZE or LUT_1D_SIZE"],
		["an empty file", "", "has no LUT_3D_SIZE or LUT_1D_SIZE"],
		["too few colors", none("LUT_3D_SIZE 2", 7), "it has 7 colors instead of 8"],
		["too many colors", none("LUT_1D_SIZE 2", 5), "it has 5 colors instead of 2"],
		["too many steps", "LUT_3D_SIZE 129", "A 3D LUT can have 2 to 65 steps per side, not 129"],
		["a size that is no number", "LUT_1D_SIZE many", "A 1D LUT can have 2 to 65536 steps per side, not many"],
		["both tables", "LUT_1D_SIZE 2\n0 0 0\n1 1 1\nLUT_3D_SIZE 2", "holds both a 1D and a 3D table"],
		["a color with a word in it", "LUT_1D_SIZE 2\n0 0 0\n1 1 nan", "line 3 cannot be read"],
		["a color of two numbers", "LUT_1D_SIZE 2\n0 0", "line 2 cannot be read"],
		["a range from high to low", `DOMAIN_MIN 1 0 0\nDOMAIN_MAX 0 1 1\n${none("LUT_1D_SIZE 2", 2)}`, "DOMAIN_MIN is not below its DOMAIN_MAX"],
	] as const) {
		test(`says what is wrong: ${name}`, () => {
			expect(() => parseCube(text)).toThrow(LutFileError);
			expect(() => parseCube(text)).toThrow(message);
		});
	}

	test("a file far too large for a LUT is not read", async () => {
		let read = false;
		const file = { size: MAX_LUT_BYTES + 1, text: async () => { read = true; return ""; } };
		await expect(readCubeFile(file)).rejects.toThrow("The file is too large to be a LUT");
		expect(read).toBe(false);
	});
});
