// The edge of a shape that is only roughly known, moved to where the colours of the picture change: a guided filter with
// the picture as its guide (He, Sun and Tang, "Guided Image Filtering"). In every small window the shape is taken for a
// blend of red, green and blue, and that blend knows the edge better than the shape does. It is worked out near the edge
// only; inside and outside of it nothing is in question.

/** How unlike the colours have to be before they count, as a square of a share of full brightness. */
const EVEN = 1e-4;
/** What the filter answers between these is the soft edge: when it looks for the edge, and when it looks closely at it. */
const FAR = [0.3, 0.7];
const CLOSE = [0.08, 0.8];

/** Sums over windows of `2 r + 1` pixels a side, cut off at the edges, of `from` into `to`. `hold` is as large. */
function sums(from, to, hold, width, height, r) {
	for (let y = 0; y < height; y++) {
		const row = y * width;
		let sum = 0;
		for (let x = 0; x < Math.min(r, width); x++) sum += from[row + x];
		for (let x = 0; x < width; x++) {
			if (x + r < width) sum += from[row + x + r];
			if (x - r - 1 >= 0) sum -= from[row + x - r - 1];
			hold[row + x] = sum;
		}
	}
	const line = new Float64Array(width);
	for (let y = 0; y < Math.min(r, height); y++) for (let x = 0; x < width; x++) line[x] += hold[y * width + x];
	for (let y = 0; y < height; y++) {
		const [more, less, row] = [(y + r) * width, (y - r - 1) * width, y * width];
		if (y + r < height) for (let x = 0; x < width; x++) line[x] += hold[more + x];
		if (less >= 0) for (let x = 0; x < width; x++) line[x] -= hold[less + x];
		for (let x = 0; x < width; x++) to[row + x] = line[x];
	}
}

/**
 * The shape `rough` (a mask, `{ data, width, height }`) with its edge where the colours of `colours` change, the picture
 * at the same size as red, green, blue and one more byte for each pixel. `r` is how far off the rough edge may be.
 * Answers a new mask.
 *
 * The first time the windows are as large as the shape may be off, and leave a thin veil along the edge where it was.
 * The second time the edge is known, and small windows are enough.
 */
export function onColours(rough, colours, r) {
	return filtered(filtered(rough, colours, r, FAR), colours, Math.max(2, Math.round(r / 3)), CLOSE);
}

function filtered(rough, colours, r, [gone, kept]) {
	const { data, width, height } = rough;
	const out = Uint8Array.from(data, (v) => (v > 127 ? 255 : 0));
	const box = unsure(rough, 3 * r);
	if (!box) return { ...rough, data: out };
	const w = box.right - box.left;
	const h = box.bottom - box.top;
	const n = w * h;
	const make = () => new Float32Array(n);
	const hold = make();
	const own = [make(), make(), make(), make()];
	for (let y = 0, i = 0; y < h; y++)
		for (let x = 0, at = (box.top + y) * width + box.left; x < w; x++, i++, at++) {
			own[0][i] = colours[4 * at] / 255;
			own[1][i] = colours[4 * at + 1] / 255;
			own[2][i] = colours[4 * at + 2] / 255;
			own[3][i] = data[at] / 255;
		}
	const [red, green, blue, shape] = own;
	const mean = own.map((from) => {
		const to = make();
		sums(from, to, hold, w, h, r);
		return to;
	});
	const product = make();
	const pairs = [[red, shape], [green, shape], [blue, shape], [red, red], [red, green], [red, blue], [green, green], [green, blue], [blue, blue]].map(([p, q]) => {
		for (let i = 0; i < n; i++) product[i] = p[i] * q[i];
		const to = make();
		sums(product, to, hold, w, h, r);
		return to;
	});
	const count = (x, y) => (Math.min(w - 1, x + r) - Math.max(0, x - r) + 1) * (Math.min(h - 1, y + r) - Math.max(0, y - r) + 1);
	// The blend of each window: how much of red, green and blue, and what is added.
	const blend = [make(), make(), make(), make()];
	for (let y = 0, i = 0; y < h; y++)
		for (let x = 0; x < w; x++, i++) {
			const c = count(x, y);
			const [mr, mg, mb, ms] = [mean[0][i] / c, mean[1][i] / c, mean[2][i] / c, mean[3][i] / c];
			if (ms < 1e-3 || ms > 1 - 1e-3) {
				blend[3][i] = ms;
				continue;
			}
			const [cr, cg, cb] = [pairs[0][i] / c - mr * ms, pairs[1][i] / c - mg * ms, pairs[2][i] / c - mb * ms];
			const rr = pairs[3][i] / c - mr * mr + EVEN;
			const rg = pairs[4][i] / c - mr * mg;
			const rb = pairs[5][i] / c - mr * mb;
			const gg = pairs[6][i] / c - mg * mg + EVEN;
			const gb = pairs[7][i] / c - mg * mb;
			const bb = pairs[8][i] / c - mb * mb + EVEN;
			const [k0, k1, k2] = [gg * bb - gb * gb, rb * gb - rg * bb, rg * gb - rb * gg];
			const all = rr * k0 + rg * k1 + rb * k2;
			const [k3, k4, k5] = [rr * bb - rb * rb, rg * rb - rr * gb, rr * gg - rg * rg];
			const ar = (k0 * cr + k1 * cg + k2 * cb) / all;
			const ag = (k1 * cr + k3 * cg + k4 * cb) / all;
			const ab = (k2 * cr + k4 * cg + k5 * cb) / all;
			blend[0][i] = ar;
			blend[1][i] = ag;
			blend[2][i] = ab;
			blend[3][i] = ms - ar * mr - ag * mg - ab * mb;
		}
	const [ar, ag, ab, more] = blend.map((from) => {
		const to = make();
		sums(from, to, hold, w, h, r);
		return to;
	});
	for (let y = 0, i = 0; y < h; y++)
		for (let x = 0, at = (box.top + y) * width + box.left; x < w; x++, i++, at++) {
			// Where all the windows around it are one, it is what they are.
			const value = (ar[i] * red[i] + ag[i] * green[i] + ab[i] * blue[i] + more[i]) / count(x, y);
			out[at] = Math.round(255 * Math.max(0, Math.min(1, (value - gone) / (kept - gone))));
		}
	return { ...rough, data: out };
}

/** The part of a mask in which the edge is, with so many pixels around it. Null when it has none. */
function unsure({ data, width, height }, room) {
	let [left, top, right, bottom] = [width, height, 0, 0];
	const see = (x, y) => {
		if (x < left) left = x;
		if (x >= right) right = x + 1;
		if (y < top) top = y;
		if (y >= bottom) bottom = y + 1;
	};
	for (let y = 0, i = 0; y < height; y++)
		for (let x = 0; x < width; x++, i++) {
			const v = data[i];
			if ((v > 0 && v < 255) || (x > 0 && data[i - 1] !== v) || (y > 0 && data[i - width] !== v)) see(x, y);
		}
	if (right <= left) return null;
	return { left: Math.max(0, left - room), top: Math.max(0, top - room), right: Math.min(width, right + room), bottom: Math.min(height, bottom + room) };
}
