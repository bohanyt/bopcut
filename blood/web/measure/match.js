// Finds a patch of one small picture in another. A pose `[x, y, a, b]` says where the patch lies: its middle, in points
// of the small picture, and its size and turn as one arrow: `a` is the size times the cosine of the turn, `b` times its
// sine. What is compared is the pattern and not the light: a picture that gets darker or paler is still the same one.

/** The picture and halves of it, each point the mean of four. */
export function halves(picture, count) {
	const out = [picture];
	for (let level = 1; level < count; level++) {
		const { width: w, data: from } = out[level - 1];
		const [width, height] = [out[level - 1].width >> 1, out[level - 1].height >> 1];
		if (width < 12 || height < 12) break;
		const data = new Float32Array(width * height);
		for (let y = 0; y < height; y++)
			for (let x = 0; x < width; x++) {
				const i = 2 * y * w + 2 * x;
				data[y * width + x] = (from[i] + from[i + 1] + from[i + w] + from[i + w + 1]) / 4;
			}
		out.push({ width, height, data });
	}
	return out;
}

export const sizeOf = (pose) => Math.hypot(pose[2], pose[3]);
export const turnOf = (pose) => (Math.atan2(pose[3], pose[2]) * 180) / Math.PI;

/** Where the points of a patch are looked at, from its middle: a grid of at most `most` a side over `width` by `height`. */
export function gridOf(width, height, step, most, isSoft) {
	const [cols, rows] = [width, height].map((side) => Math.min(most, Math.max(5, Math.round(side / step))));
	const count = cols * rows;
	const [us, vs, weights] = [new Float32Array(count), new Float32Array(count), new Float32Array(count)];
	for (let r = 0, i = 0; r < rows; r++)
		for (let c = 0; c < cols; c++, i++) {
			const [u, v] = [(c + 0.5) / cols - 0.5, (r + 0.5) / rows - 0.5];
			us[i] = u * width;
			vs[i] = v * height;
			// Around a point, what is near it counts most; in a box, all of it.
			weights[i] = isSoft ? Math.exp(-4 * (u * u + v * v)) : 1;
		}
	return { us, vs, weights, count, cols, rows, step: [width / cols, height / rows] };
}

/** The light of a picture at the points of a grid that lies at a pose. Outside of the picture there is none: -1. */
function lightAt({ width, height, data }, shrink, grid, [x, y, a, b], out) {
	const { us, vs, count } = grid;
	const [mx, my] = [(x + 0.5) / shrink - 0.5, (y + 0.5) / shrink - 0.5];
	const [ca, cb] = [a / shrink, b / shrink];
	for (let i = 0; i < count; i++) {
		const px = mx + ca * us[i] - cb * vs[i];
		const py = my + cb * us[i] + ca * vs[i];
		if (!(px >= -0.5 && py >= -0.5 && px <= width - 0.5 && py <= height - 0.5)) {
			out[i] = -1;
			continue;
		}
		const [qx, qy] = [Math.min(width - 1, Math.max(0, px)), Math.min(height - 1, Math.max(0, py))];
		const [ix, iy] = [Math.min(width - 2, qx | 0), Math.min(height - 2, qy | 0)];
		const [fx, fy] = [qx - ix, qy - iy];
		const k = iy * width + ix;
		const top = data[k] + (data[k + 1] - data[k]) * fx;
		out[i] = top + (data[k + width] + (data[k + width + 1] - data[k + width]) * fx - top) * fy;
	}
	return out;
}

/** How alike two patches are, from -1 to 1, over the points both have; and the share of the weight that has them. */
export function likeness(one, other, weights) {
	let [n, all, sa, sb] = [0, 0, 0, 0];
	for (let i = 0; i < one.length; i++) {
		all += weights[i];
		if (one[i] < 0 || other[i] < 0) continue;
		n += weights[i];
		sa += weights[i] * one[i];
		sb += weights[i] * other[i];
	}
	if (!(n > 0)) return { like: -1, share: 0 };
	const [ma, mb] = [sa / n, sb / n];
	let [aa, bb, ab] = [0, 0, 0];
	for (let i = 0; i < one.length; i++) {
		if (one[i] < 0 || other[i] < 0) continue;
		const [p, q] = [one[i] - ma, other[i] - mb];
		aa += weights[i] * p * p;
		bb += weights[i] * q * q;
		ab += weights[i] * p * q;
	}
	// Without any pattern there is nothing to be like: a difference of one step of light is none.
	const least = 0.6 * n;
	return { like: aa < least || bb < least ? 0 : ab / Math.sqrt(aa * bb), share: n / all };
}

/** A patch as it looked at one moment, ready to be found again. */
export class Patch {
	/** `pictures` from `halves`; the patch is `width` by `height` at size 1, and lies at `pose`. */
	constructor(pictures, pose, { width, height, isSoft, most = 40 }) {
		this.levels = [];
		const longer = Math.max(width, height);
		for (let shrink = Math.max(1, longer / most), k = 0; k < 4; k++, shrink *= 2) {
			if (k > 0 && Math.min(width, height) / shrink < 7) break;
			const grid = gridOf(width, height, shrink, most, isSoft);
			const [picture, halved] = pictureFor(pictures, shrink * sizeOf(pose));
			const light = lightAt(picture, halved, grid, pose, new Float32Array(grid.count));
			this.levels.push({ grid, light, slopes: slopesOf(grid, light), now: new Float32Array(grid.count), shrink });
		}
	}

	/** The likeness of the patch at a pose. `open`: which of its 16 parts count, else all. */
	likeness(pictures, pose, { level = 0, open = null } = {}) {
		const { grid, light, now, shrink } = this.levels[level];
		const [picture, halved] = pictureFor(pictures, shrink * sizeOf(pose));
		return likeness(light, lightAt(picture, halved, grid, pose, now), open ? weightsOf(grid, open) : grid.weights);
	}

	/**
	 * How alike the fine detail is at a pose, without the large patches of light and dark: of those there are few in a
	 * patch, so somewhere in a picture there is always a place that has them alike.
	 */
	detail(pictures, pose, open = null) {
		const { grid, light, now, shrink } = this.levels[0];
		const [picture, halved] = pictureFor(pictures, shrink * sizeOf(pose));
		lightAt(picture, halved, grid, pose, now);
		this.fine ??= detailOf(grid, light, light);
		// What the picture lacks at its edge is left out of both.
		return likeness(now.some((one) => one < 0) ? detailOf(grid, light, now) : this.fine, detailOf(grid, now, now), open ? weightsOf(grid, open) : grid.weights).like;
	}

	/**
	 * How alike each of 16 parts of the patch is at a pose: something in front of it hides some and leaves the others as
	 * they are, another light or another look changes all.
	 */
	parts(pictures, pose) {
		const { grid, light, now, shrink } = this.levels[0];
		const [picture, halved] = pictureFor(pictures, shrink * sizeOf(pose));
		lightAt(picture, halved, grid, pose, now);
		const out = [];
		for (let part = 0; part < 16; part++) {
			const weights = weightsOf(grid, Array.from({ length: 16 }, (_, i) => i === part));
			out.push(likeness(light, now, weights).like);
		}
		return out;
	}

	/**
	 * Moves a pose to where the patch fits best, from close by. `isRigid`: the middle alone moves, size and turn stay.
	 * Only points that fit are heard: what hides a part of the patch pulls at nothing. `open`: which of its 16 parts count.
	 */
	settle(pictures, start, { isRigid = false, open = null, from = this.levels.length - 1, to = 0, rounds = 12 } = {}) {
		let pose = [...start];
		for (let level = Math.min(from, this.levels.length - 1); level >= to; level--) {
			const { grid, light, slopes, now, shrink } = this.levels[level];
			const { us, vs, count } = grid;
			const weights = open ? weightsOf(grid, open) : grid.weights;
			const size = isRigid ? 2 : 4;
			for (let round = 0; round < rounds; round++) {
				const [picture, halved] = pictureFor(pictures, shrink * sizeOf(pose));
				lightAt(picture, halved, grid, pose, now);
				const fit = lightOf(light, now, weights);
				if (!fit) return null;
				// How far off a point may be before it is heard less: twice what is usual, and at least two steps of light.
				const limit = 2 * Math.max(1, fit.usual);
				const h = new Float64Array(size * size);
				const g = new Float64Array(size);
				for (let i = 0; i < count; i++) {
					if (light[i] < 0 || now[i] < 0) continue;
					const off = (now[i] - fit.add) / fit.times - light[i];
					const heard = weights[i] / (1 + (off / limit) ** 2);
					const [gx, gy] = [slopes.x[i], slopes.y[i]];
					const j = isRigid ? [gx, gy] : [gx, gy, gx * us[i] + gy * vs[i], gy * us[i] - gx * vs[i]];
					for (let r = 0; r < size; r++) {
						g[r] += heard * j[r] * off;
						for (let c = r; c < size; c++) h[r * size + c] += heard * j[r] * j[c];
					}
				}
				const step = solved(h, g, size);
				if (!step) return null;
				const [dx, dy, da = 0, db = 0] = step;
				// The patch would have to move by this to look like the picture: the pose moves the other way.
				const [ka, kb] = [1 + da, db];
				const square = ka * ka + kb * kb;
				if (!(square > 0.25 && square < 4)) return null;
				const [a, b] = [(pose[2] * ka + pose[3] * kb) / square, (pose[3] * ka - pose[2] * kb) / square];
				pose = [pose[0] - (a * dx - b * dy), pose[1] - (b * dx + a * dy), a, b];
				if (Math.hypot(dx, dy) < 0.004 * shrink && Math.hypot(da, db) * Math.hypot(us[0], vs[0]) < 0.004 * shrink) break;
			}
		}
		return pose.every(Number.isFinite) && sizeOf(pose) > 0.05 ? pose : null;
	}

	/**
	 * Looks for the patch with the size and turn of `pose` in all places within `reach` points of its middle, else in
	 * the whole picture. The best places that are apart from each other, the best first: `{ pose, like }`.
	 */
	search(pictures, pose, reach = Infinity, count = 4) {
		// As small as still tells it from other things: some ten points a side.
		let level = this.levels.length - 1;
		while (level > 0 && Math.min(this.levels[level].grid.cols, this.levels[level].grid.rows) < 9) level--;
		const { grid, light, shrink } = this.levels[level];
		const [picture, halved] = pictureFor(pictures, shrink * sizeOf(pose));
		const { width, height, data } = picture;
		// Where the points of the grid lie from its middle, on whole points of the picture.
		const [us, vs] = [new Int32Array(grid.count), new Int32Array(grid.count)];
		let [left, top, right, bottom] = [0, 0, 0, 0];
		for (let i = 0; i < grid.count; i++) {
			us[i] = Math.round((pose[2] * grid.us[i] - pose[3] * grid.vs[i]) / halved);
			vs[i] = Math.round((pose[3] * grid.us[i] + pose[2] * grid.vs[i]) / halved);
			[left, right, top, bottom] = [Math.min(left, us[i]), Math.max(right, us[i]), Math.min(top, vs[i]), Math.max(bottom, vs[i])];
		}
		const [mx, my, far] = [(pose[0] + 0.5) / halved - 0.5, (pose[1] + 0.5) / halved - 0.5, reach / halved];
		const [x0, x1] = [Math.max(-left, Math.ceil(mx - far)), Math.min(width - 1 - right, Math.floor(mx + far))];
		const [y0, y1] = [Math.max(-top, Math.ceil(my - far)), Math.min(height - 1 - bottom, Math.floor(my + far))];
		if (x1 < x0 || y1 < y0) return [];
		let [n, mean] = [0, 0];
		for (let i = 0; i < grid.count; i++)
			if (light[i] >= 0) {
				n += grid.weights[i];
				mean += grid.weights[i] * light[i];
			}
		mean /= n;
		const [at, pull] = [new Int32Array(grid.count), new Float32Array(grid.count)];
		let own = 0;
		for (let i = 0; i < grid.count; i++) {
			at[i] = vs[i] * width + us[i];
			if (light[i] < 0) continue;
			pull[i] = grid.weights[i] * (light[i] - mean);
			own += pull[i] * (light[i] - mean);
		}
		const across = x1 - x0 + 1;
		const likes = new Float32Array(across * (y1 - y0 + 1));
		const { weights } = grid;
		for (let y = y0, k = 0; y <= y1; y++)
			for (let x = x0; x <= x1; x++, k++) {
				const middle = y * width + x;
				let [both, sum, square] = [0, 0, 0];
				for (let i = 0; i < at.length; i++) {
					const q = data[middle + at[i]];
					both += pull[i] * q;
					sum += weights[i] * q;
					square += weights[i] * q * q;
				}
				const spread = square - (sum * sum) / n;
				likes[k] = spread > 0.6 * n ? both / Math.sqrt(spread * own) : 0;
			}
		const out = [];
		const apart = 0.5 * Math.min(right - left, bottom - top);
		while (out.length < count) {
			let best = -1;
			for (let k = 0; k < likes.length; k++) if (likes[k] > (best < 0 ? 0.1 : likes[best])) best = k;
			if (best < 0) break;
			const [x, y] = [x0 + (best % across), y0 + Math.floor(best / across)];
			out.push({ pose: [(x + 0.5) * halved - 0.5, (y + 0.5) * halved - 0.5, pose[2], pose[3]], like: likes[best], level });
			for (let v = Math.max(y0, Math.ceil(y - apart)); v <= Math.min(y1, y + apart); v++) for (let u = Math.max(x0, Math.ceil(x - apart)); u <= Math.min(x1, x + apart); u++) likes[(v - y0) * across + u - x0] = -1;
		}
		return out;
	}
}

/** Each point less the mean of those around it, a tenth of the patch each way, where `have` has both. 1000 is added: below 0 is nothing. */
function detailOf({ cols, rows }, light, have) {
	const reach = Math.max(1, Math.round(Math.min(cols, rows) / 10));
	const out = new Float32Array(light.length);
	for (let r = 0, i = 0; r < rows; r++)
		for (let c = 0; c < cols; c++, i++) {
			if (light[i] < 0 || have[i] < 0) {
				out[i] = -1;
				continue;
			}
			let [sum, n] = [0, 0];
			for (let v = Math.max(0, r - reach); v <= Math.min(rows - 1, r + reach); v++)
				for (let u = Math.max(0, c - reach); u <= Math.min(cols - 1, c + reach); u++) {
					const k = v * cols + u;
					if (light[k] < 0 || have[k] < 0) continue;
					sum += light[k];
					n++;
				}
			out[i] = 1000 + light[i] - sum / n;
		}
	return out;
}

/** The weights of a grid whose 16 parts count or not. */
function weightsOf(grid, open) {
	return grid.weights.map((weight, i) => (open[Math.floor((Math.floor(i / grid.cols) / grid.rows) * 4) * 4 + Math.floor(((i % grid.cols) / grid.cols) * 4)] ? weight : 0));
}

/** The picture whose points are about `shrink` of the first one wide, and how wide they are. */
function pictureFor(pictures, shrink) {
	const level = Math.max(0, Math.min(pictures.length - 1, Math.round(Math.log2(Math.max(shrink, 1e-3)))));
	return [pictures[level], 2 ** level];
}

/** How the light of a patch rises to the right and down, for each point of the small picture. */
function slopesOf({ cols, rows, step }, light) {
	const [x, y] = [new Float32Array(light.length), new Float32Array(light.length)];
	const rise = (i, k, wide) => (light[i] < 0 || light[k] < 0 ? 0 : (light[k] - light[i]) / wide);
	for (let r = 0, i = 0; r < rows; r++)
		for (let c = 0; c < cols; c++, i++) {
			const [l, m] = [Math.max(0, c - 1), Math.min(cols - 1, c + 1)];
			const [t, b] = [Math.max(0, r - 1), Math.min(rows - 1, r + 1)];
			x[i] = rise(r * cols + l, r * cols + m, (m - l) * step[0]);
			y[i] = rise(t * cols + c, b * cols + c, (b - t) * step[1]);
		}
	return { x, y };
}

/** The light that makes `now` most like `light`: `now = light * times + add`; and how far off a point usually is then. */
function lightOf(light, now, weights) {
	let limit = Infinity;
	let [times, add, usual] = [1, 0, 0];
	// The second time without the points that are far off.
	for (let round = 0; round < 3; round++) {
		let [n, sa, sb, aa, ab] = [0, 0, 0, 0, 0];
		for (let i = 0; i < light.length; i++) {
			if (light[i] < 0 || now[i] < 0 || Math.abs(now[i] - light[i] * times - add) > limit) continue;
			const w = weights[i];
			n += w;
			sa += w * light[i];
			sb += w * now[i];
			aa += w * light[i] * light[i];
			ab += w * light[i] * now[i];
		}
		const spread = aa - (sa * sa) / n;
		if (!(n > 0) || !(spread > 0)) return null;
		times = Math.min(4, Math.max(0.25, (ab - (sa * sb) / n) / spread));
		add = (sb - times * sa) / n;
		let [off, count] = [0, 0];
		for (let i = 0; i < light.length; i++) {
			if (light[i] < 0 || now[i] < 0) continue;
			const d = Math.abs(now[i] - light[i] * times - add);
			if (d > limit) continue;
			off += weights[i] * d;
			count += weights[i];
		}
		usual = off / count / times;
		limit = 2.5 * (off / count) + 1;
	}
	return { times, add, usual };
}

/** Solves the few equations of a settling step: `h` holds the upper half of a square of `size`. */
export function solved(h, g, size) {
	const m = Array.from({ length: size }, (_, r) => Array.from({ length: size + 1 }, (_, c) => (c === size ? g[r] : r <= c ? h[r * size + c] : h[c * size + r])));
	for (let r = 0; r < size; r++) m[r][r] *= 1 + 1e-4;
	const whole = m.map((row, r) => row[r]);
	for (let r = 0; r < size; r++) {
		if (!(m[r][r] > 1e-6 * whole[r]) || !(whole[r] > 0)) return null;
		for (let k = r + 1; k < size; k++) {
			const times = m[k][r] / m[r][r];
			for (let c = r; c <= size; c++) m[k][c] -= times * m[r][c];
		}
	}
	const out = new Array(size).fill(0);
	for (let r = size - 1; r >= 0; r--) {
		let rest = m[r][size];
		for (let c = r + 1; c < size; c++) rest -= m[r][c] * out[c];
		out[r] = rest / m[r][r];
	}
	return out;
}

/**
 * How much there is to hold on to in a stretch of a picture: how steep the light is in the direction in which it
 * changes least, and in the one in which it changes most, in steps of light a point.
 */
export function hold({ width, height, data }, x0, y0, x1, y1) {
	let [xx, yy, xy, n] = [0, 0, 0, 0];
	for (let y = Math.max(1, Math.ceil(y0)); y <= Math.min(height - 2, Math.floor(y1)); y++)
		for (let x = Math.max(1, Math.ceil(x0)); x <= Math.min(width - 2, Math.floor(x1)); x++) {
			const i = y * width + x;
			const [gx, gy] = [(data[i + 1] - data[i - 1]) / 2, (data[i + width] - data[i - width]) / 2];
			xx += gx * gx;
			yy += gy * gy;
			xy += gx * gy;
			n++;
		}
	if (!n) return [0, 0];
	const [half, wide] = [(xx + yy) / 2, Math.hypot((xx - yy) / 2, xy)];
	return [Math.sqrt(Math.max(0, half - wide) / n), Math.sqrt((half + wide) / n)];
}
