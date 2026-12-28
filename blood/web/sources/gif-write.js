// Writes a GIF from pictures of plain pixels, without a browser: the colours of its tables, the pattern that hides that
// there are few of them, and the packing.
//
//   const gif = new Gif({ width, height, colors: "smaller", loop: true });
//   gif.look(pixels);                    // "smaller" only: some pictures of the film, before the first is written
//   gif.add(pixels, 3) … gif.end();      // each answers bytes; the second number is hundredths of a second
//
// What stays the same from picture to picture is left out: a picture holds only the box in which something changed.

/** One place of a table is "leave what is there". */
const COLORS = 255;
const CLEAR = 255;
/** Colours are counted in cells of 8 levels each way. */
const BITS = 5;
const CELLS = 1 << (3 * BITS);
/** Up to so many levels a point may drift before it counts as changed: nobody sees it, and noise stays out. */
const SAME = 3;
/** How much the eye minds a fault in red, green and blue. */
const WEIGHTS = [3, 6, 2];
/** The pattern goes no further than this many levels to each side. */
const MOST = 20;

/** Where a colour is rounded up and where down: 64 steps from -0.5 to 0.5, neighbours far apart. */
const PATTERN = Float32Array.from({ length: 64 }, (_, i) => {
	let [x, y] = [i % 8, i >> 3];
	let n = 0;
	for (let bit = 0; bit < 3; bit++) {
		n = n * 4 + (((x & 1) ^ (y & 1)) * 2 + (y & 1));
		x >>= 1;
		y >>= 1;
	}
	return (n + 0.5) / 64 - 0.5;
});

/** How often the colours of each cell were seen, and their sums. */
class Seen {
	many = new Float64Array(CELLS);
	sums = [0, 1, 2].map(() => new Float64Array(CELLS));

	add(pixels) {
		const [r, g, b] = this.sums;
		for (let i = 0; i < pixels.length; i += 4) {
			const cell = ((pixels[i] >> 3) << 10) | ((pixels[i + 1] >> 3) << 5) | (pixels[i + 2] >> 3);
			this.many[cell]++;
			r[cell] += pixels[i];
			g[cell] += pixels[i + 1];
			b[cell] += pixels[i + 2];
		}
	}
}

/**
 * The colours that stand for all that were seen, and how far off they are in the mean. The cells are split where the
 * two halves are the most alike in themselves, always the group whose faults weigh the most; then each colour moves to
 * the middle of the cells that are nearest to it.
 */
export function tableOf(seen) {
	const cells = [];
	for (let cell = 0; cell < CELLS; cell++) if (seen.many[cell]) cells.push(cell);
	const count = cells.length;
	const at = [0, 1, 2].map((k) => Float64Array.from(cells, (cell) => seen.sums[k][cell] / seen.many[cell]));
	const many = Float64Array.from(cells, (cell) => seen.many[cell]);
	const middle = (list) => {
		let whole = 0;
		const sums = [0, 0, 0];
		for (const i of list) {
			whole += many[i];
			for (let k = 0; k < 3; k++) sums[k] += many[i] * at[k][i];
		}
		return sums.map((sum) => sum / whole);
	};
	const group = (list) => {
		const mean = middle(list);
		const spread = WEIGHTS.map((weight, k) => list.reduce((sum, i) => sum + many[i] * (at[k][i] - mean[k]) ** 2, 0) * weight);
		return { list, mean, spread, fault: list.length > 1 ? spread[0] + spread[1] + spread[2] : 0 };
	};
	const groups = [group(Array.from({ length: count }, (_, i) => i))];
	while (groups.length < Math.min(COLORS, count)) {
		let worst = 0;
		for (let i = 1; i < groups.length; i++) if (groups[i].fault > groups[worst].fault) worst = i;
		const { list, spread, fault } = groups[worst];
		if (!(fault > 0)) break;
		const k = spread.indexOf(Math.max(...spread));
		list.sort((a, b) => at[k][a] - at[k][b]);
		let [all, sum] = [0, 0];
		for (const i of list) {
			all += many[i];
			sum += many[i] * at[k][i];
		}
		let [left, low, best, cut] = [0, 0, -1, 1];
		for (let i = 0; i < list.length - 1; i++) {
			left += many[list[i]];
			low += many[list[i]] * at[k][list[i]];
			const gain = low ** 2 / left + (sum - low) ** 2 / (all - left);
			if (gain > best) [best, cut] = [gain, i + 1];
		}
		groups.splice(worst, 1, group(list.slice(0, cut)), group(list.slice(cut)));
	}
	const table = new Uint8Array(3 * 256);
	const colors = groups.map((one) => one.mean);
	let fault = 0;
	for (let round = 0; round < 3; round++) {
		const sums = colors.map(() => [0, 0, 0, 0]);
		fault = 0;
		for (let i = 0; i < count; i++) {
			let [best, near] = [Infinity, 0];
			for (let c = 0; c < colors.length; c++) {
				const far = WEIGHTS[0] * (at[0][i] - colors[c][0]) ** 2 + WEIGHTS[1] * (at[1][i] - colors[c][1]) ** 2 + WEIGHTS[2] * (at[2][i] - colors[c][2]) ** 2;
				if (far < best) [best, near] = [far, c];
			}
			fault += many[i] * best;
			const sum = sums[near];
			for (let k = 0; k < 3; k++) sum[k] += many[i] * at[k][i];
			sum[3] += many[i];
		}
		if (round < 2) sums.forEach((sum, c) => sum[3] && (colors[c] = [sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3]]));
	}
	colors.forEach((color, c) => color.forEach((x, k) => (table[c * 3 + k] = Math.round(x))));
	const whole = many.reduce((sum, n) => sum + n, 0) || 1;
	return { table, count: colors.length, off: Math.sqrt(fault / whole / (WEIGHTS[0] + WEIGHTS[1] + WEIGHTS[2])) };
}

/** The numbers packed after Lempel, Ziv and Welch, in blocks of up to 255 bytes, as a GIF holds them. */
export function packed(numbers) {
	const [clear, end] = [256, 257];
	let out = new Uint8Array(numbers.length + 1024);
	let to = 1;
	let block = 0;
	let [bits, held] = [0, 0];
	out[0] = 8;
	const byte = (x) => {
		if (to === block + 256 || block === 0) {
			if (block) out[block] = 255;
			block = to++;
		}
		if (to + 2 > out.length) {
			const more = new Uint8Array(out.length * 2);
			more.set(out);
			out = more;
		}
		out[to++] = x;
	};
	let size = 9;
	const put = (code) => {
		held |= code << bits;
		bits += size;
		while (bits >= 8) {
			byte(held & 255);
			held >>>= 8;
			bits -= 8;
		}
	};
	// The words known so far, by the word they go on from and the number that comes: a table with open places.
	const ROOM = 1 << 14;
	const words = new Int32Array(ROOM).fill(-1);
	const codes = new Int16Array(ROOM);
	let next = 258;
	put(clear);
	let word = numbers[0];
	for (let i = 1; i < numbers.length; i++) {
		const key = (word << 8) | numbers[i];
		let place = (Math.imul(key, 0x9e3779b1) >>> 18) & (ROOM - 1);
		while (words[place] !== -1 && words[place] !== key) place = (place + 1) & (ROOM - 1);
		if (words[place] === key) {
			word = codes[place];
			continue;
		}
		put(word);
		if (next < 4096) {
			words[place] = key;
			codes[place] = next;
			if (next === 1 << size) size++;
			next++;
		} else {
			put(clear);
			words.fill(-1);
			[size, next] = [9, 258];
		}
		word = numbers[i];
	}
	put(word);
	// Who reads has learnt one more word by now, and may already count with a bit more.
	if (next < 4096 && next === 1 << size) size++;
	put(end);
	if (bits > 0) byte(held & 255);
	out[block] = to - block - 1;
	if (to + 1 > out.length) out = Uint8Array.from([...out, 0]);
	out[to++] = 0;
	return out.slice(0, to);
}

const joined = (parts) => {
	const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
};
const two = (x) => [x & 255, x >> 8];

export class Gif {
	#width;
	#height;
	#isShared;
	#loop;
	#seen = new Seen();
	#table = null;
	/** The number of the nearest colour, for each colour in 64 levels a side, or -1 where nobody asked yet. */
	#near = new Int16Array(1 << 18);
	/** The pixels as they were when each was written last. */
	#shown = null;
	/** The picture that was written last waits here: how long it stands is known when the next one differs. */
	#held = null;
	#wait = 0;

	constructor({ width, height, colors = "smaller", loop = true }) {
		[this.#width, this.#height, this.#isShared, this.#loop] = [width, height, colors === "smaller", loop];
	}

	look(pixels) {
		this.#seen.add(pixels);
	}

	#use(seen) {
		this.#table = tableOf(seen);
		this.#near.fill(-1);
	}

	#nearest(r, g, b) {
		const { table, count } = this.#table;
		let [best, near] = [Infinity, 0];
		for (let c = 0; c < count; c++) {
			const far = WEIGHTS[0] * (r - table[c * 3]) ** 2 + WEIGHTS[1] * (g - table[c * 3 + 1]) ** 2 + WEIGHTS[2] * (b - table[c * 3 + 2]) ** 2;
			if (far < best) [best, near] = [far, c];
		}
		return near;
	}

	/** The next picture, for so many hundredths of a second. Answers the bytes that are ready. */
	add(pixels, time) {
		const [width, height] = [this.#width, this.#height];
		const parts = [];
		const isFirst = !this.#shown;
		let [left, top, right, bottom] = [0, 0, width, height];
		if (isFirst) {
			this.#shown = new Uint8ClampedArray(pixels.length);
			if (this.#isShared) {
				if (!this.#seen.many.some((n) => n)) this.look(pixels);
				this.#use(this.#seen);
			}
			parts.push(new Uint8Array([...[..."GIF89a"].map((letter) => letter.charCodeAt(0)), ...two(width), ...two(height), this.#isShared ? 0xf7 : 0x70, 0, 0]));
			if (this.#isShared) parts.push(this.#table.table);
			if (this.#loop) parts.push(new Uint8Array([0x21, 0xff, 11, ...[..."NETSCAPE2.0"].map((letter) => letter.charCodeAt(0)), 3, 1, 0, 0, 0]));
		} else {
			[left, top, right, bottom] = [width, height, 0, 0];
			const shown = this.#shown;
			for (let y = 0, i = 0; y < height; y++)
				for (let x = 0; x < width; x++, i += 4)
					if (Math.abs(pixels[i] - shown[i]) > SAME || Math.abs(pixels[i + 1] - shown[i + 1]) > SAME || Math.abs(pixels[i + 2] - shown[i + 2]) > SAME) {
						if (x < left) left = x;
						if (x >= right) right = x + 1;
						if (y < top) top = y;
						bottom = y + 1;
					}
			if (right <= left && this.#wait + time < 65536) {
				this.#wait += time;
				return new Uint8Array(0);
			}
			if (right <= left) [left, top, right, bottom] = [0, 0, 1, 1];
			parts.push(this.#ready());
		}
		if (!this.#isShared) {
			const seen = new Seen();
			seen.add(pixels);
			this.#use(seen);
		}
		const numbers = this.#numbers(pixels, left, top, right, bottom, isFirst);
		const table = this.#isShared ? [] : [this.#table.table];
		this.#held = joined([new Uint8Array([0x21, 0xf9, 4, isFirst ? 4 : 5, 0, 0, CLEAR, 0, 0x2c, ...two(left), ...two(top), ...two(right - left), ...two(bottom - top), this.#isShared ? 0 : 0x87]), ...table, packed(numbers)]);
		this.#wait = time;
		return joined(parts);
	}

	/** The number of the colour of each point in the box, in the pattern; what stayed as it was is left out. */
	#numbers(pixels, left, top, right, bottom, isFirst) {
		const near = this.#near;
		const shown = this.#shown;
		const strength = Math.min(2 * MOST, 3 * this.#table.off);
		const held = (x) => (x < 0 ? 0 : x > 255 ? 255 : x | 0);
		const out = new Uint8Array((right - left) * (bottom - top));
		let to = 0;
		for (let y = top; y < bottom; y++)
			for (let x = left; x < right; x++) {
				const i = (y * this.#width + x) * 4;
				const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
				if (!isFirst && Math.abs(r - shown[i]) <= SAME && Math.abs(g - shown[i + 1]) <= SAME && Math.abs(b - shown[i + 2]) <= SAME) {
					out[to++] = CLEAR;
					continue;
				}
				shown[i] = r;
				shown[i + 1] = g;
				shown[i + 2] = b;
				const up = strength * PATTERN[(y & 7) * 8 + (x & 7)] + 0.5;
				const [r2, g2, b2] = [held(r + up), held(g + up), held(b + up)];
				const key = ((r2 >> 2) << 12) | ((g2 >> 2) << 6) | (b2 >> 2);
				if (near[key] < 0) near[key] = this.#nearest(r2, g2, b2);
				out[to++] = near[key];
			}
		return out;
	}

	#ready() {
		const out = this.#held;
		[out[4], out[5]] = two(this.#wait);
		return out;
	}

	end() {
		return joined([this.#ready(), new Uint8Array([0x3b])]);
	}
}
