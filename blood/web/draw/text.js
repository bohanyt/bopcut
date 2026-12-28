// Text, drawn by the toolkit's own function, so it looks the same as when the toolkit draws it.
import { labels } from "../toolkit/render.js";

const NO_CLIP = [0, 0, 0, 0];
const nothing = () => {};
const probe = Object.fromEntries(
	[
		"setTransform",
		"save",
		"restore",
		"beginPath",
		"rect",
		"clip",
		"fillText",
	].map((name) => [name, nothing]),
);

/** The CSS font the toolkit uses for a face, asked from the toolkit itself. */
export function cssFont(face, size) {
	const run = {
		text: "x",
		face,
		size,
		align: 0,
		ink: "#000",
		x: 0,
		y: 0,
		w: 1,
		h: 1,
	};
	labels(
		probe,
		[{ ...run, bounds: NO_CLIP, radii: null }],
		1,
		1,
		1,
		"all",
		false,
	);
	return probe.font;
}

// Kept in main memory: every picture of a text is read back at once.
let ink = null;

/** The pixels of one text, premultiplied, in a box of `width` by `height` device pixels. */
export function rasterText(run, scale, width, height) {
	ink ??= document
		.createElement("canvas")
		.getContext("2d", { willReadFrequently: true });
	const { canvas } = ink;
	if (canvas.width < width) canvas.width = width;
	if (canvas.height < height) canvas.height = height;
	ink.setTransform(1, 0, 0, 1, 0, 0);
	ink.clearRect(0, 0, width, height);
	const moved = { ...run, x: 0, y: 0, bounds: NO_CLIP, radii: null };
	labels(ink, [moved], 0, 0, scale, "all", false);
	const { data } = ink.getImageData(0, 0, width, height);
	for (let i = 0; i < data.length; i += 4) {
		const alpha = data[i + 3];
		if (alpha === 255 || alpha === 0) continue;
		data[i] = (data[i] * alpha) / 255;
		data[i + 1] = (data[i + 1] * alpha) / 255;
		data[i + 2] = (data[i + 2] * alpha) / 255;
	}
	return data;
}
