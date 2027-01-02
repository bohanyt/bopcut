// A picture of a 2D canvas as the frame of a video: in the colours of an HD video, as an encoder gets it from a graphics
// card. Left to the browser, a file whose first picture lies in the memory of the processor is written from 0 to 255,
// which many players do not expect, and pictures that come from the card between them are written from 16 to 235 all
// the same: the contrast would jump in the middle of a film.

/** Shares of 65,536 of red, green and blue in the light of a pixel (Rec. 709) and in its two colour differences. */
const LIGHT = [11966, 40254, 4064];
const BLUE = [-6596, -22189, 28784];
const RED = [28784, -26145, -2639];
/** The colours that the drawer's canvas says it has too. */
const COLOURS = { primaries: "bt709", transfer: "iec61966-2-1", matrix: "bt709", fullRange: false };

/** The bytes of a picture, four for each pixel, as light and two colour differences, one of each for four pixels. Both sides are even. */
export function planesOf({ data, width, height }) {
	const size = width * height;
	const out = new Uint8Array(size * 1.5);
	const [half, blues, reds] = [width / 2, size, size * 1.25];
	for (let y = 0; y < height; y += 2) {
		let [u, v] = [blues + (y / 2) * half, reds + (y / 2) * half];
		for (let x = 0; x < width; x += 2) {
			const at = y * width + x;
			const [a, b, c, d] = [at * 4, at * 4 + 4, (at + width) * 4, (at + width) * 4 + 4];
			out[at] = (LIGHT[0] * data[a] + LIGHT[1] * data[a + 1] + LIGHT[2] * data[a + 2] + 1081344) >> 16;
			out[at + 1] = (LIGHT[0] * data[b] + LIGHT[1] * data[b + 1] + LIGHT[2] * data[b + 2] + 1081344) >> 16;
			out[at + width] = (LIGHT[0] * data[c] + LIGHT[1] * data[c + 1] + LIGHT[2] * data[c + 2] + 1081344) >> 16;
			out[at + width + 1] = (LIGHT[0] * data[d] + LIGHT[1] * data[d + 1] + LIGHT[2] * data[d + 2] + 1081344) >> 16;
			const r = data[a] + data[b] + data[c] + data[d];
			const g = data[a + 1] + data[b + 1] + data[c + 1] + data[d + 1];
			const s = data[a + 2] + data[b + 2] + data[c + 2] + data[d + 2];
			out[u++] = (BLUE[0] * r + BLUE[1] * g + BLUE[2] * s + 33685504) >> 18;
			out[v++] = (RED[0] * r + RED[1] * g + RED[2] * s + 33685504) >> 18;
		}
	}
	return out;
}

/** The same as a frame. `timestamp` and `duration` are seconds. */
export const frameOf = (image, { timestamp = 0, duration } = {}) =>
	new VideoFrame(planesOf(image), { format: "I420", codedWidth: image.width, codedHeight: image.height, timestamp: Math.round(timestamp * 1e6), ...(duration && { duration: Math.round(duration * 1e6) }), colorSpace: COLOURS });
