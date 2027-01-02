// A picture of a 2D canvas as the frame of a video: in the colours of an HD video, as an encoder gets it from a graphics
// card. Left to the browser, a file whose first picture lies in the memory of the processor is written from 0 to 255,
// which many players do not expect, and pictures that come from the card between them are written from 16 to 235 all
// the same: the contrast would jump in the middle of a film.

/** The colours that the drawer's canvas says it has too. */
const COLOURS = { primaries: "bt709", transfer: "iec61966-2-1", matrix: "bt709", fullRange: false };

/**
 * The bytes of a picture, four for each pixel, as light and two colour differences (Rec. 709, in shares of 65,536), one of each for
 * four pixels. Both sides are even. An export does this for every picture: written out like this it takes a third of the time.
 */
export function planesOf({ data, width, height }) {
	const size = width * height;
	const out = new Uint8Array(size * 1.5);
	const row = width * 4;
	let [blue, red] = [size, size * 1.25];
	for (let y = 0; y < height; y += 2) {
		let at = y * width;
		for (let p = at * 4, end = p + row; p < end; p += 8, at += 2) {
			const q = p + row;
			const r0 = data[p], g0 = data[p + 1], b0 = data[p + 2];
			const r1 = data[p + 4], g1 = data[p + 5], b1 = data[p + 6];
			const r2 = data[q], g2 = data[q + 1], b2 = data[q + 2];
			const r3 = data[q + 4], g3 = data[q + 5], b3 = data[q + 6];
			out[at] = (11966 * r0 + 40254 * g0 + 4064 * b0 + 1081344) >> 16;
			out[at + 1] = (11966 * r1 + 40254 * g1 + 4064 * b1 + 1081344) >> 16;
			out[at + width] = (11966 * r2 + 40254 * g2 + 4064 * b2 + 1081344) >> 16;
			out[at + width + 1] = (11966 * r3 + 40254 * g3 + 4064 * b3 + 1081344) >> 16;
			const r = r0 + r1 + r2 + r3, g = g0 + g1 + g2 + g3, b = b0 + b1 + b2 + b3;
			out[blue++] = (-6596 * r - 22189 * g + 28784 * b + 33685504) >> 18;
			out[red++] = (28784 * r - 26145 * g - 2639 * b + 33685504) >> 18;
		}
	}
	return out;
}

/** The same as a frame. `timestamp` and `duration` are seconds. */
export const frameOf = (image, { timestamp = 0, duration } = {}) =>
	new VideoFrame(planesOf(image), { format: "I420", codedWidth: image.width, codedHeight: image.height, timestamp: Math.round(timestamp * 1e6), ...(duration && { duration: Math.round(duration * 1e6) }), colorSpace: COLOURS });
