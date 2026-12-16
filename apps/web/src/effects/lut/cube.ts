// Reads a `.cube` LUT (Adobe's Cube LUT format 1.0, as Resolve, Premiere, Photoshop and cameras write it):
// for every step of red, green and blue, the color it becomes.

/** The most steps a side: 65 is what the large LUTs use, and 65³ colors are 4.4 MB on the GPU. */
export const MAX_3D_STEPS = 65;
/** The format's own limit for a table of steps per channel. */
export const MAX_1D_STEPS = 65536;
/** A 65-step LUT written with many decimals is about 12 MB of text. */
export const MAX_LUT_BYTES = 32 * 1024 * 1024;

export interface ColorCube {
	/** `3d`: a color for each mix of red, green and blue. `1d`: each channel looked up by itself. */
	kind: "3d" | "1d";
	steps: number;
	title?: string;
	/** The colors the first and the last step stand for (0 and 1 unless the file says otherwise). */
	start: [number, number, number];
	end: [number, number, number];
	/** Red, green, blue and an unused fourth number for each color, red stepping fastest. */
	values: Float32Array;
}

/** Why a file is no LUT the editor can use: shown to people (translated) and to agents. */
export class LutFileError extends Error {}

const NO_SIZE = "The file is not a LUT: it has no LUT_3D_SIZE or LUT_1D_SIZE before its colors";
const unreadable = (line: number) => new LutFileError(`The LUT is damaged: line ${line} cannot be read`);

const triple = (text: string): [number, number, number] | null => {
	const parts = text.split(/\s+/).map(Number);
	return parts.length === 3 && parts.every(Number.isFinite) ? (parts as [number, number, number]) : null;
};

function readSteps(text: string, kind: ColorCube["kind"]): number {
	const steps = Number(text);
	const max = kind === "3d" ? MAX_3D_STEPS : MAX_1D_STEPS;
	if (!Number.isInteger(steps) || steps < 2 || steps > max) {
		throw new LutFileError(`A ${kind === "3d" ? "3D" : "1D"} LUT can have 2 to ${max} steps per side, not ${text.slice(0, 20) || "none"}`);
	}
	return steps;
}

/** The table in the text of a `.cube` file; throws a `LutFileError` with the reason when it is damaged or of a kind the editor does not draw. */
export function parseCube(text: string): ColorCube {
	let kind: ColorCube["kind"] | null = null;
	let steps = 0;
	let title: string | undefined;
	let start: ColorCube["start"] = [0, 0, 0];
	let end: ColorCube["end"] = [1, 1, 1];
	let values: Float32Array | null = null;
	let colors = 0;
	let count = 0;
	let lineNumber = 0;

	for (let from = 0; from < text.length; ) {
		const newline = text.indexOf("\n", from);
		const to = newline < 0 ? text.length : newline;
		const line = text.slice(from, to).replace(/^\uFEFF/, "").trim();
		from = to + 1;
		lineNumber++;
		if (!line || line.startsWith("#")) continue;

		const word = /^[A-Za-z][A-Za-z0-9_]*/.exec(line)?.[0];
		if (word) {
			const rest = line.slice(word.length).trim();
			if (word === "TITLE") title = rest.replace(/^"(.*)"$/, "$1").trim() || undefined;
			else if (word === "LUT_3D_SIZE" || word === "LUT_1D_SIZE") {
				const found = word === "LUT_3D_SIZE" ? "3d" : "1d";
				// Resolve can write a 1D table and a 3D one after it into a single file.
				if (kind && kind !== found) throw new LutFileError("The LUT holds both a 1D and a 3D table; export it as one of them");
				if (kind) throw unreadable(lineNumber);
				kind = found;
				steps = readSteps(rest, kind);
				count = kind === "3d" ? steps ** 3 : steps;
				values = new Float32Array(count * 4);
			} else if (word === "DOMAIN_MIN" || word === "DOMAIN_MAX") {
				const color = triple(rest);
				if (!color) throw unreadable(lineNumber);
				if (word === "DOMAIN_MIN") start = color;
				else end = color;
			} else if (word === "LUT_3D_INPUT_RANGE" || word === "LUT_1D_INPUT_RANGE") {
				const [low, high] = rest.split(/\s+/).map(Number);
				if (!Number.isFinite(low) || !Number.isFinite(high)) throw unreadable(lineNumber);
				start = [low, low, low];
				end = [high, high, high];
			}
			// Other words are notes of the program that wrote the file.
			continue;
		}

		const color = triple(line);
		if (!values) throw new LutFileError(NO_SIZE);
		if (!color) throw unreadable(lineNumber);
		if (colors < count) values.set(color, colors * 4);
		colors++;
	}

	if (!kind || !values) throw new LutFileError(NO_SIZE);
	if (colors !== count) throw new LutFileError(`The LUT is damaged: it has ${colors} colors instead of ${count}`);
	if (start.some((low, channel) => low >= end[channel])) throw new LutFileError("The LUT is damaged: its DOMAIN_MIN is not below its DOMAIN_MAX");
	return { kind, steps, ...(title && { title }), start, end, values };
}

/** The cube in a file; throws a `LutFileError` when it is none. */
export async function readCubeFile(file: { size: number; text(): Promise<string> }): Promise<ColorCube> {
	if (file.size > MAX_LUT_BYTES) throw new LutFileError("The file is too large to be a LUT");
	return parseCube(await file.text());
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/**
 * The color `rgb` (0 to 1) becomes, as the shaders `lut_3d.wgsl` and `lut_1d.wgsl` work it out: the four
 * corners of the tetrahedron it is in, or each channel between its two steps. For pictures made without
 * the GPU (a LUT file's thumbnail).
 */
export function lookUp(cube: ColorCube, rgb: readonly [number, number, number]): [number, number, number] {
	const { steps, values, start, end } = cube;
	const last = steps - 1;
	const at = rgb.map((value, channel) => clamp01((value - start[channel]) / (end[channel] - start[channel])) * last);
	const low = at.map((position) => Math.min(last, Math.floor(position)));
	const part = at.map((position, channel) => position - low[channel]);
	const high = low.map((index) => Math.min(last, index + 1));
	if (cube.kind === "1d") {
		return [0, 1, 2].map((channel) => {
			const from = values[low[channel] * 4 + channel];
			return clamp01(from + (values[high[channel] * 4 + channel] - from) * part[channel]);
		}) as [number, number, number];
	}
	const corner = (steppedRed: boolean, steppedGreen: boolean, steppedBlue: boolean) =>
		((steppedRed ? high : low)[0] + ((steppedGreen ? high : low)[1] + (steppedBlue ? high : low)[2] * steps) * steps) * 4;
	// The channels from the one furthest into the cell to the one least: the way from corner to corner.
	const order = [0, 1, 2].sort((a, b) => part[b] - part[a]);
	const stepped = (count: number) => {
		const on = order.slice(0, count);
		return corner(on.includes(0), on.includes(1), on.includes(2));
	};
	const weights = [1 - part[order[0]], part[order[0]] - part[order[1]], part[order[1]] - part[order[2]], part[order[2]]];
	const out: [number, number, number] = [0, 0, 0];
	for (const [count, weight] of weights.entries()) {
		const index = stepped(count);
		for (let channel = 0; channel < 3; channel++) out[channel] += weight * values[index + channel];
	}
	return out.map(clamp01) as [number, number, number];
}
