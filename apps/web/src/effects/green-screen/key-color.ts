// Finds the color of the screen behind a subject in a clip's own picture: a first guess for the whole
// picture, and the color under one point. Plain pixels in, so the editor, the server and the tests share it.

/** RGBA pixels, 8 bits each, row by row. */
export type Picture = { width: number; height: number; data: Uint8Array | Uint8ClampedArray };

/** The chroma directions (blue and red difference, Rec. 709) a screen's color lies near. */
const SCREENS = [[-0.5, -0.866], [0.94, -0.34]] as const;
/** How near: the cosine of the angle to a direction. Takes in lime and teal greens, and sky to deep blues. */
const NEAR = 0.82;
/** Less color than this is gray. */
const MIN_CHROMA = 0.08;
/** The picture's outer part, which a screen reaches and the subject mostly does not, counts more. */
const RIM = 0.08;
const RIM_WEIGHT = 4;
/** A screen covers at least this much of the (weighted) picture: less is a shirt or a plant. */
const MIN_SHARE = 0.15;

const hex = (channels: readonly number[]) => `#${channels.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;

/** The middle value of a histogram of 256 weights. */
function median(weights: Float64Array, total: number): number {
	let sum = 0;
	for (let value = 0; value < 256; value++) {
		sum += weights[value];
		if (sum * 2 >= total) return value;
	}
	return 255;
}

/** The green or blue that covers most of the picture, mostly its edges, or null when there is none. */
export function guessKeyColor({ width, height, data }: Picture): string | null {
	const groups = SCREENS.map(() => ({ total: 0, channels: [new Float64Array(256), new Float64Array(256), new Float64Array(256)] }));
	// At most about 200 samples a side.
	const step = Math.max(1, Math.floor(Math.max(width, height) / 200));
	let total = 0;
	for (let y = 0; y < height; y += step) {
		for (let x = 0; x < width; x += step) {
			const at = (y * width + x) * 4;
			const rim = Math.min((x + 0.5) / width, 1 - (x + 0.5) / width, (y + 0.5) / height, 1 - (y + 0.5) / height) < RIM;
			const weight = rim ? RIM_WEIGHT : 1;
			total += weight;
			if (data[at + 3] < 128) continue;
			const red = data[at] / 255, green = data[at + 1] / 255, blue = data[at + 2] / 255;
			const luma = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
			const cb = (blue - luma) / 1.8556, cr = (red - luma) / 1.5748;
			const strength = Math.hypot(cb, cr);
			if (strength < MIN_CHROMA) continue;
			const near = SCREENS.map(([x0, y0]) => (cb * x0 + cr * y0) / strength);
			const index = near[0] >= near[1] ? 0 : 1;
			if (near[index] < NEAR) continue;
			const group = groups[index];
			group.total += weight;
			for (let channel = 0; channel < 3; channel++) group.channels[channel][data[at + channel]] += weight;
		}
	}
	const best = groups[0].total >= groups[1].total ? groups[0] : groups[1];
	if (!total || best.total / total < MIN_SHARE) return null;
	return hex(best.channels.map((weights) => median(weights, best.total)));
}

/** The color at a point of the picture (fractions from its top left): the mean of the few pixels around it, so video noise does not decide. Null where the picture is transparent. */
export function colorAt({ width, height, data }: Picture, point: { x: number; y: number }): string | null {
	const radius = Math.max(1, Math.round(Math.min(width, height) / 200));
	const cx = Math.min(width - 1, Math.max(0, Math.floor(point.x * width)));
	const cy = Math.min(height - 1, Math.max(0, Math.floor(point.y * height)));
	const sums = [0, 0, 0];
	let count = 0;
	for (let y = Math.max(0, cy - radius); y <= Math.min(height - 1, cy + radius); y++) {
		for (let x = Math.max(0, cx - radius); x <= Math.min(width - 1, cx + radius); x++) {
			const at = (y * width + x) * 4;
			if (data[at + 3] < 128) continue;
			for (let channel = 0; channel < 3; channel++) sums[channel] += data[at + channel];
			count++;
		}
	}
	return count ? hex(sums.map((sum) => sum / count)) : null;
}

/** Where a point of the canvas falls in a clip's picture (fractions from its top left), through its size, flip and rotation; null outside it. */
export function pointInClip(bounds: { cx: number; cy: number; width: number; height: number; rotation: number }, point: { x: number; y: number }): { x: number; y: number } | null {
	if (!bounds.width || !bounds.height) return null;
	const turn = (-bounds.rotation * Math.PI) / 180;
	const dx = point.x - bounds.cx, dy = point.y - bounds.cy;
	const x = (dx * Math.cos(turn) - dy * Math.sin(turn)) / bounds.width + 0.5;
	const y = (dx * Math.sin(turn) + dy * Math.cos(turn)) / bounds.height + 0.5;
	return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
}
