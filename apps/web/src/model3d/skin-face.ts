// Reads a character's skin (a 64 × 64 or 64 × 32 PNG) and finds the face in it: where the eyes are, how high the mouth
// is, and the colors around them. The builder of blocky characters places eyelids, brows and a mouth by it.
import { inflateSync } from "node:zlib";

export type Rgb = [number, number, number];
/** The colors of a skin, left to right and down, four bytes each. */
export type SkinPicture = { width: number; height: number; rgba: Uint8Array };

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** The pixels of a PNG, or null for one this small reader does not take (interlaced, 16 bits, damaged). */
export function readSkin(png: Uint8Array): SkinPicture | null {
	try {
		const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
		const width = view.getUint32(16), height = view.getUint32(20), depth = png[24], kind = png[25], channels = CHANNELS[kind];
		if (!channels || depth > 8 || (depth < 8 && channels > 1) || png[28] !== 0 || width * height > 1 << 20) return null;
		let palette: Uint8Array | undefined, clear: Uint8Array | undefined;
		const data: Uint8Array[] = [];
		for (let at = 8; at + 12 <= png.length;) {
			const length = view.getUint32(at), type = String.fromCharCode(...png.subarray(at + 4, at + 8)), body = png.subarray(at + 8, at + 8 + length);
			if (type === "PLTE") palette = body;
			if (type === "tRNS") clear = body;
			if (type === "IDAT") data.push(body);
			at += length + 12;
		}
		const raw = inflateSync(Buffer.concat(data)), stride = Math.ceil((width * channels * depth) / 8), step = Math.max(1, (channels * depth) >> 3);
		if (raw.length < (stride + 1) * height) return null;
		const lines = new Uint8Array(stride * height);
		for (let y = 0; y < height; y++) {
			const filter = raw[y * (stride + 1)];
			for (let x = 0; x < stride; x++) {
				const left = x >= step ? lines[y * stride + x - step] : 0, up = y ? lines[(y - 1) * stride + x] : 0, corner = y && x >= step ? lines[(y - 1) * stride + x - step] : 0;
				const guess = left + up - corner, a = Math.abs(guess - left), b = Math.abs(guess - up), c = Math.abs(guess - corner);
				const add = [0, left, up, (left + up) >> 1, a <= b && a <= c ? left : b <= c ? up : corner][filter];
				if (add === undefined) return null;
				lines[y * stride + x] = raw[y * (stride + 1) + 1 + x] + add;
			}
		}
		const rgba = new Uint8Array(width * height * 4);
		for (let i = 0; i < width * height; i++) {
			const x = i % width, line = Math.floor(i / width) * stride;
			const at = (channel: number) => lines[line + x * channels + channel];
			if (channels === 1) {
				const value = (lines[line + ((x * depth) >> 3)] >> (8 - depth - ((x * depth) & 7))) & ((1 << depth) - 1);
				if (kind === 3) {
					if (!palette || value * 3 + 2 >= palette.length) return null;
					rgba.set([palette[value * 3], palette[value * 3 + 1], palette[value * 3 + 2], clear?.[value] ?? 255], i * 4);
				} else {
					const grey = (value * 255) / ((1 << depth) - 1);
					rgba.set([grey, grey, grey, 255], i * 4);
				}
			} else if (channels === 2) rgba.set([at(0), at(0), at(0), at(1)], i * 4);
			else rgba.set([at(0), at(1), at(2), channels === 4 ? at(3) : 255], i * 4);
		}
		return { width, height, rgba };
	} catch {
		return null;
	}
}

/** The face, in squares of the 8 × 8 front of the head: columns from the viewer's left, rows from the top. */
export type SkinFace = {
	eyes: { row: number; rows: number; /** The first column of each eye, and how wide both are. */ left: number; right: number; columns: number };
	/** The row the middle of the mouth is at. */
	mouth: number;
	/** The skin's own color, and that of the hair (or a hat). */
	skin: Rgb; hair: Rgb;
};

const apart = (a: Rgb, b: Rgb) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
/** Colors further apart than this are different things (skin and eye), not two shades of one. */
const OTHER = 90;

/** Where the face of a skin is. Eyes that cannot be told apart from the rest are taken to be at the usual place. */
export function findFace({ width, rgba }: SkinPicture): SkinFace {
	const at = (column: number, row: number): Rgb => {
		const i = ((8 + row) * width + 8 + column) * 4;
		return [rgba[i], rgba[i + 1], rgba[i + 2]];
	};
	const light = ([r, g, b]: Rgb) => r * 0.3 + g * 0.59 + b * 0.11;
	/** The skin of a row, between the eyes; null where that is not one color (a fringe). Skin is shaded, so each row has its own. */
	const skinOf = (row: number): Rgb | null => {
		const [a, b] = [at(3, row), at(4, row)];
		return apart(a, b) < OTHER ? [0, 1, 2].map((i) => (a[i] + b[i]) >> 1) as Rgb : null;
	};
	/** The white of an eye, which tells it from a brow. */
	const isWhite = (color: Rgb) => Math.min(...color) > 150 && Math.max(...color) - Math.min(...color) < 40;
	const differs = (column: number, row: number, skin: Rgb) => apart(at(column, row), skin) >= OTHER || (isWhite(at(column, row)) && !isWhite(skin));
	// A row with eyes: something else than skin on both sides, in mirrored columns. The outermost column is hair beside the face.
	const eyesIn = (row: number): { left: number; columns: number } | null => {
		const skin = row < 1 || row > 7 ? null : skinOf(row);
		const other = skin ? [1, 2].filter((column) => [column, 7 - column].every((each) => differs(each, row, skin))) : [];
		return other.length ? { left: other[0], columns: other.length } : null;
	};
	const sides = [[1, 2], [6, 5]];
	const white = (row: number) => sides.every((side) => side.some((column) => isWhite(at(column, row))));
	const usual = [4, 3, 5, 6, 2], found = [...usual.filter(white), ...usual].map((row) => ({ row, eyes: eyesIn(row) })).find(({ eyes }) => eyes);
	let row = found?.row ?? 4, rows = 1;
	const { left, columns } = found?.eyes ?? { left: 1, columns: 2 };
	const skin = skinOf(row) ?? at(3, Math.min(7, row + 1));
	/** More of the same eyes: the same columns differ from the skin, in the same colors or with something light on both sides (a brow is dark). */
	const more = (other: number) => {
		if (other < 1 || other > 7) return false;
		const eyes = [1, 2].filter((column) => [column, 7 - column].every((each) => differs(each, other, skin)));
		return eyes[0] === left && eyes.length === columns && (sides.flat().every((column) => apart(at(column, other), at(column, row)) < OTHER / 2) || sides.every((side) => side.some((column) => light(at(column, other)) > 100)));
	};
	if (found && more(row + 1)) rows = 2;
	else if (found && more(row - 1)) { row -= 1; rows = 2; }
	return { eyes: { row, rows, left, right: 8 - left - columns, columns }, mouth: Math.min(7.4, row + rows + 1.5), skin, hair: at(3, 0) };
}

/** Whether a skin is drawn for arms three pixels wide: the column a fourth one would need is empty. */
export function hasSlimArms({ width, height, rgba }: SkinPicture): boolean {
	if (height < 64) return false;
	for (let row = 20; row < 32; row++) for (const column of [54, 55]) if (rgba[(row * width + column) * 4 + 3] > 0) return false;
	return true;
}
