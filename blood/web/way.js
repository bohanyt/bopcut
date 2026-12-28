// Follows one thing from picture to picture, for "needs":["path"] (needs.js). Pictures are grey: `{ data, width, height }`
// with one byte for each pixel. The thing is known by how it looked in the box at the start, and by how it looked last.
//
// A place of it is `[x, y, s, t]`: its middle in pixels, the logarithm of its size and its turn in radians, both as
// against the start.

/** The box is compared at so many places across its longer side at most. */
const FINE = 32;
/** Likeness, from -1 to 1: of a thing that is held, that is held by its last look alone, and that is found again. */
const HELD = 0.7;
const HELD_LAST = 0.8;
const FOUND = 0.8;
/** The last look is taken anew when the thing is less like it than this. */
const FRESH = 0.95;
/** Where a quarter of the box is further than this from the last look, something came in front: that is not learned. */
const COVERED = 0.4;
/** So much of the box has to be in the picture. */
const INSIDE = 0.6;
/** From one picture to the next it grows, and turns, by this much at most. */
const GROWS = Math.log(1.3);
const TURNS = 0.45;
/** Lost for more pictures than this, only every third one is searched. */
const LONG = 15;
/** Under this many levels of grey between its places, there is nothing to hold on to. */
const FLAT = 3;

export class Follower {
	#u = [];
	#v = [];
	#step;
	#longer;
	#first;
	#last;
	#at;
	#start;
	#speed = [0, 0];
	#lost = 0;

	/** `box` is `[middle x, middle y, width, height]` in pixels of `picture`. Fails when nothing stands out there. */
	constructor(picture, [x, y, width, height]) {
		this.#longer = Math.max(width, height);
		this.#step = Math.max(1, this.#longer / FINE);
		const across = Math.max(4, Math.round(width / this.#step));
		const down = Math.max(4, Math.round(height / this.#step));
		for (let j = 0; j < down; j++)
			for (let i = 0; i < across; i++) {
				this.#u.push(((i + 0.5) / across - 0.5) * width);
				this.#v.push(((j + 0.5) / down - 0.5) * height);
			}
		this.#at = [x, y, 0, 0];
		this.#start = this.#at;
		this.#first = this.#look(picture, this.#at);
		if (!this.#first || this.#first.contrast < FLAT) throw Object.assign(Error("nothing stands out there"), { flat: true });
		this.#last = this.#first;
	}

	/** Goes back to the start, for the pictures before it. */
	again() {
		this.#at = this.#start;
		this.#last = this.#first;
		this.#speed = [0, 0];
		this.#lost = 0;
	}

	/** Where the thing is in the next picture, as `{ x, y, size, turn }` with the turn in degrees; null where it isn't seen. */
	next(picture) {
		const found = this.#find(picture);
		if (!found) {
			this.#lost++;
			return null;
		}
		const { at, last } = found;
		this.#speed = this.#lost ? [0, 0] : [at[0] - this.#at[0], at[1] - this.#at[1]];
		this.#at = at;
		this.#lost = 0;
		if (last < FRESH) this.#learn(this.#look(picture, at));
		const [x, y, s, t] = at;
		return { x, y, size: Math.exp(s), turn: (t * 180) / Math.PI };
	}

	/** Takes a look for the last one, when all of the box changed a little and no part of it much. */
	#learn(now) {
		if (!now) return;
		const known = this.#last;
		const isIn = (i) => now.inside[i] && known.inside[i];
		let [n, mean, own] = [0, 0, 0];
		for (let i = 0; i < this.#u.length; i++)
			if (isIn(i)) {
				n++;
				mean += now.values[i];
				own += known.values[i];
			}
		mean /= n;
		own /= n;
		const [light, dark] = [now.contrast, known.contrast];
		const parts = [[0, 0], [0, 0], [0, 0], [0, 0]];
		for (let i = 0; i < this.#u.length; i++) {
			if (!isIn(i)) continue;
			const part = parts[(this.#u[i] > 0 ? 1 : 0) + (this.#v[i] > 0 ? 2 : 0)];
			part[0]++;
			part[1] += ((now.values[i] - mean) / light - (known.values[i] - own) / dark) ** 2;
		}
		if (parts.every(([count, sum]) => !count || Math.sqrt(sum / count) < COVERED)) this.#last = now;
	}

	#find(picture) {
		const [x, y, s, t] = this.#at;
		if (!this.#lost) {
			const near = this.#hold(picture, [x + this.#speed[0], y + this.#speed[1], s, t]);
			if (near && near.like >= 0.9) return near;
			const wide = this.#search(picture, [x, y, s, t], Math.max(this.#longer * 0.8, picture.width * 0.05), HELD_LAST);
			return near && near.like >= (wide?.like ?? 0) - 0.05 ? near : wide;
		}
		if (this.#lost > LONG && this.#lost % 3) return null;
		return this.#search(picture, this.#at, this.#longer * (0.8 + 0.25 * this.#lost), FOUND);
	}

	/** The thing near `start`, by its last look and then by its first, which doesn't drift. */
	#hold(picture, start) {
		const last = this.#fit(picture, this.#last, start);
		const first = this.#fit(picture, this.#first, last?.at ?? start);
		if (first && first.like >= HELD) return { at: first.at, like: Math.max(first.like, last?.like ?? 0), last: last?.like ?? 0 };
		return last && last.like >= HELD_LAST ? { ...last, last: last.like } : null;
	}

	/** Looks at places all around, and holds on to the best of them that is like enough. */
	#search(picture, [x, y, s, t], far, enough) {
		const wide = Math.max(1, (this.#longer * Math.exp(s)) / 12);
		const best = [];
		const looks = this.#first === this.#last ? [this.#first] : [this.#first, this.#last];
		const [left, right] = [Math.max(0, x - far), Math.min(picture.width, x + far)];
		const [top, foot] = [Math.max(0, y - far), Math.min(picture.height, y + far)];
		for (let down = top; down <= foot; down += wide)
			for (let across = left; across <= right; across += wide) {
				const like = this.#rough(picture, looks, across, down, s, t);
				if (like > 0.3) best.push({ like, across, down });
			}
		best.sort((a, b) => b.like - a.like);
		let found = null;
		const tried = [];
		for (const { across, down } of best) {
			if (tried.length === 4) break;
			if (tried.some(([a, d]) => Math.hypot(a - across, d - down) < wide * 2)) continue;
			tried.push([across, down]);
			const one = this.#hold(picture, [across, down, s, t]);
			if (one && one.like >= enough && one.like > (found?.like ?? 0)) found = one;
		}
		return found;
	}

	/** How like one of the looks the picture is at a place, from every third of its points. */
	#rough({ data, width, height }, looks, x, y, s, t) {
		const [cos, sin] = [Math.cos(t) * Math.exp(s), Math.sin(t) * Math.exp(s)];
		const count = this.#u.length;
		let [n, sum, squares] = [0, 0, 0];
		const sums = looks.map(() => [0, 0, 0]);
		for (let i = 0; i < count; i += 3) {
			const px = Math.round(x + this.#u[i] * cos - this.#v[i] * sin - 0.5);
			const py = Math.round(y + this.#u[i] * sin + this.#v[i] * cos - 0.5);
			if (px < 0 || py < 0 || px >= width || py >= height) continue;
			const value = data[py * width + px];
			n++;
			sum += value;
			squares += value * value;
			for (let k = 0; k < looks.length; k++) {
				const known = looks[k].values[i];
				sums[k][0] += known;
				sums[k][1] += known * known;
				sums[k][2] += known * value;
			}
		}
		if (n * 3 < count * INSIDE) return -1;
		const spread = squares - (sum * sum) / n;
		if (spread < n) return -1;
		return Math.max(...sums.map(([own, square, both]) => (both - (own * sum) / n) / Math.sqrt(spread * Math.max(1e-6, square - (own * own) / n))));
	}

	/** The greys of the box at a place, with how they change across and down, and which are in the picture. */
	#look({ data, width, height }, [x, y, s, t]) {
		const [cos, sin] = [Math.cos(t) * Math.exp(s), Math.sin(t) * Math.exp(s)];
		const count = this.#u.length;
		const values = new Float32Array(count);
		const right = new Float32Array(count);
		const down = new Float32Array(count);
		const inside = new Uint8Array(count);
		let [n, sum, squares] = [0, 0, 0];
		for (let i = 0; i < count; i++) {
			// The middle of the first pixel is at a half.
			const px = x + this.#u[i] * cos - this.#v[i] * sin - 0.5;
			const py = y + this.#u[i] * sin + this.#v[i] * cos - 0.5;
			const [cx, cy] = [Math.floor(px), Math.floor(py)];
			if (cx < 0 || cy < 0 || cx + 1 >= width || cy + 1 >= height) continue;
			const [fx, fy] = [px - cx, py - cy];
			const at = cy * width + cx;
			const [a, b, c, d] = [data[at], data[at + 1], data[at + width], data[at + width + 1]];
			const value = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
			values[i] = value;
			right[i] = (b - a) * (1 - fy) + (d - c) * fy;
			down[i] = (c - a) * (1 - fx) + (d - b) * fx;
			inside[i] = 1;
			n++;
			sum += value;
			squares += value * value;
		}
		if (n < count * INSIDE) return null;
		return { values, right, down, inside, contrast: Math.sqrt(Math.max(0, squares / n - (sum / n) ** 2)) };
	}

	/** Moves, scales and turns the box from `start` until the picture in it is most like `known`: `{ at, like }`. */
	#fit(picture, known, start) {
		let at = start;
		let best = null;
		const count = this.#u.length;
		const rows = new Float64Array(5);
		for (let round = 0; round < 20; round++) {
			const now = this.#look(picture, at);
			if (!now || now.contrast < 0.5) break;
			// Both without their mean and as strong as each other, so that a change of light says nothing.
			let [n, mean, own] = [0, 0, 0];
			for (let i = 0; i < count; i++)
				if (now.inside[i] && known.inside[i]) {
					n++;
					mean += now.values[i];
					own += known.values[i];
				}
			if (n < count * INSIDE) break;
			mean /= n;
			own /= n;
			let [squares, ownSquares, both] = [0, 0, 0];
			for (let i = 0; i < count; i++)
				if (now.inside[i] && known.inside[i]) {
					const [a, b] = [now.values[i] - mean, known.values[i] - own];
					squares += a * a;
					ownSquares += b * b;
					both += a * b;
				}
			const like = both / Math.sqrt(Math.max(1e-6, squares * ownSquares));
			if (best && like < best.like - 0.02) break;
			if (!best || like > best.like) best = { at, like };
			// The least squares of what is left, over the four ways the box can change and the light.
			const strength = both / Math.max(1e-6, ownSquares);
			const [cos, sin] = [Math.cos(at[3]) * Math.exp(at[2]), Math.sin(at[3]) * Math.exp(at[2])];
			const sums = Array.from({ length: 5 }, () => new Float64Array(6));
			for (let i = 0; i < count; i++) {
				if (!now.inside[i] || !known.inside[i]) continue;
				const [dx, dy] = [this.#u[i] * cos - this.#v[i] * sin, this.#u[i] * sin + this.#v[i] * cos];
				const [gx, gy] = [now.right[i], now.down[i]];
				rows[0] = gx;
				rows[1] = gy;
				rows[2] = (gx * dx + gy * dy) / this.#longer;
				rows[3] = (gy * dx - gx * dy) / this.#longer;
				rows[4] = 1;
				const left = (known.values[i] - own) * strength - (now.values[i] - mean);
				for (let r = 0; r < 5; r++) {
					for (let c = r; c < 5; c++) sums[r][c] += rows[r] * rows[c];
					sums[r][5] += rows[r] * left;
				}
			}
			const change = solve(sums);
			if (!change) break;
			const [dx, dy, ds, dt] = [change[0], change[1], change[2] / this.#longer, change[3] / this.#longer];
			const next = [at[0] + dx, at[1] + dy, at[2] + ds, at[3] + dt];
			const isFar = Math.hypot(next[0] - start[0], next[1] - start[1]) > this.#longer * Math.exp(start[2]);
			if (isFar || !(Math.abs(next[2] - start[2]) < GROWS) || !(Math.abs(next[3] - start[3]) < TURNS)) break;
			at = next;
			if (Math.hypot(dx, dy) < 0.01 && Math.abs(ds) + Math.abs(dt) < 0.0005) break;
		}
		return best;
	}
}

/** Solves five equations whose left sides are the same across their diagonal. Null when they don't say enough. */
function solve(rows) {
	const size = rows.length;
	for (let r = 0; r < size; r++) {
		for (let c = 0; c < r; c++) rows[r][c] = rows[c][r];
	}
	// A little is added, so that a thing of straight lines doesn't slide along them.
	for (let r = 0; r < size - 1; r++) rows[r][r] *= 1.001;
	for (let r = 0; r < size; r++) {
		const main = rows[r][r];
		if (!(Math.abs(main) > 1e-6)) return null;
		for (let c = r; c <= size; c++) rows[r][c] /= main;
		for (let other = 0; other < size; other++) {
			const times = rows[other][r];
			if (other === r || !times) continue;
			for (let c = r; c <= size; c++) rows[other][c] -= times * rows[r][c];
		}
	}
	return rows.map((row) => row[size]);
}
