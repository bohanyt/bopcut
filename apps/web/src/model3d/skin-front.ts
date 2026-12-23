// A small picture of a blocky character standing in front of us, put together from its skin.
import { encodePng } from "./png";
import { readSkin } from "./skin-face";

/** Where each front face is on the skin, its size, and where it goes: the layer below, then the one over it. */
const FACES = [
	[8, 8, 8, 8, 4, 0], [20, 20, 8, 12, 4, 8], [44, 20, 4, 12, 0, 8], [36, 52, 4, 12, 12, 8], [4, 20, 4, 12, 4, 20], [20, 52, 4, 12, 8, 20],
	[40, 8, 8, 8, 4, 0], [20, 36, 8, 12, 4, 8], [44, 36, 4, 12, 0, 8], [52, 52, 4, 12, 12, 8], [4, 36, 4, 12, 4, 20], [4, 52, 4, 12, 8, 20],
] as const;

/** 16 × 32 squares, each `size` pixels, as a PNG with nothing around the character. */
export function frontOfSkin(skin: Uint8Array, size = 6): Uint8Array {
	const picture = readSkin(skin);
	if (!picture || picture.width !== 64 || picture.height !== 64) throw new Error("the skin must be 64 × 64");
	const width = 16 * size, height = 32 * size, rgba = new Uint8Array(width * height * 4);
	for (const [u, v, w, h, x, y] of FACES) for (let row = 0; row < h * size; row++) for (let column = 0; column < w * size; column++) {
		const from = ((v + Math.floor(row / size)) * 64 + u + Math.floor(column / size)) * 4;
		if (picture.rgba[from + 3] > 127) rgba.set(picture.rgba.subarray(from, from + 4), ((y * size + row) * width + x * size + column) * 4);
	}
	return encodePng({ width, height, rgba });
}
