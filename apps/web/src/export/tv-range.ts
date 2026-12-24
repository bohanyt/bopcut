// A video holds its colors in TV range (black 16, white 235), which every player and editor expects. A browser
// that works without a graphics card writes full range (0 to 255) instead and marks the file so. Some apps do
// not read that mark, and show the video too dark, with crushed shadows and blown highlights. There the frames
// are turned into TV range here, before they go to the encoder.
import { CanvasSource, type VideoEncodingConfig, VideoSample, VideoSampleSource, type VideoSource } from "mediabunny";

/** The colors a browser with a graphics card writes. */
const TV_COLORS: VideoColorSpaceInit = { primaries: "bt709", transfer: "iec61966-2-1", matrix: "bt709", fullRange: false };

/** The bytes of a `width` × `height` frame in I420: one brightness per pixel, two colors per 2 × 2 pixels. */
export const i420Size = (width: number, height: number) => width * height + 2 * Math.ceil(width / 2) * Math.ceil(height / 2);

/** RGBA pixels (each a little-endian number) as TV range BT.709 in I420, written into `into`. */
export function toTvRange({ pixels, width, height, into }: { pixels: Uint32Array; width: number; height: number; into: Uint8Array }): void {
	const across = Math.ceil(width / 2), uAt = width * height, vAt = uAt + across * Math.ceil(height / 2);
	// BT.709 in whole numbers: 16 bits of fraction for a pixel, 18 for the sum of four.
	const brightness = (p: number) => (11966 * (p & 255) + 40254 * ((p >> 8) & 255) + 4064 * ((p >> 16) & 255) + 1081344) >> 16;
	for (let y = 0; y < height; y += 2) {
		const top = y * width, bottom = y + 1 < height ? top + width : top;
		let color = (y >> 1) * across;
		for (let x = 0; x < width; x += 2, color++) {
			// The last pixel of an odd side counts twice.
			const right = x + 1 < width ? x + 1 : x;
			const a = pixels[top + x], b = pixels[top + right], c = pixels[bottom + x], d = pixels[bottom + right];
			into[top + x] = brightness(a);
			into[top + right] = brightness(b);
			into[bottom + x] = brightness(c);
			into[bottom + right] = brightness(d);
			const red = (a & 255) + (b & 255) + (c & 255) + (d & 255);
			const green = ((a >> 8) & 255) + ((b >> 8) & 255) + ((c >> 8) & 255) + ((d >> 8) & 255);
			const blue = ((a >> 16) & 255) + ((b >> 16) & 255) + ((c >> 16) & 255) + ((d >> 16) & 255);
			into[uAt + color] = (-6596 * red - 22189 * green + 28784 * blue + 33685504) >> 18;
			into[vAt + color] = (28784 * red - 26145 * green - 2639 * blue + 33685504) >> 18;
		}
	}
}

/** A video track's frames, taken from a canvas as it is when `add` is called. */
export type CanvasFrames = { source: VideoSource; add(timestamp: number, duration: number): Promise<void> };

/** Encodes a canvas. `tvRange`: this browser would write full range, so turn the colors here. */
export function canvasFrames({ canvas, config, tvRange }: {
	canvas: HTMLCanvasElement | OffscreenCanvas; config: VideoEncodingConfig; tvRange: boolean;
}): CanvasFrames {
	if (!tvRange) {
		const source = new CanvasSource(canvas, config);
		return { source, add: (timestamp, duration) => source.add(timestamp, duration) };
	}
	const source = new VideoSampleSource(config);
	const { width, height } = canvas;
	const pixels = new Uint32Array(width * height), yuv = new Uint8Array(i420Size(width, height));
	return {
		source,
		async add(timestamp, duration) {
			const times = { timestamp: Math.trunc(timestamp * 1e6), duration: Math.trunc(duration * 1e6) || undefined };
			const drawn = new VideoFrame(canvas, times);
			try {
				await drawn.copyTo(pixels, { format: "RGBA", colorSpace: "srgb" });
			} finally {
				drawn.close();
			}
			toTvRange({ pixels, width, height, into: yuv });
			const sample = new VideoSample(new VideoFrame(yuv, { ...times, format: "I420", codedWidth: width, codedHeight: height, colorSpace: TV_COLORS }), { timestamp, duration });
			try {
				await source.add(sample);
			} finally {
				sample.close();
			}
		},
	};
}
