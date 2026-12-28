// Frames of a film as small grey pictures: what is measured is measured on these. A small picture is
// `{ width, height, data }`, light from 0 to 255 row by row, upright. Every point of the frame counts for as much as it
// covers, so a thing that moves by a tenth of a small point still changes it.

/** The planes of a frame that stand as light and colour in bytes, by the name of its layout: `[bits, chroma]`. */
const LAYOUTS = { I420: [8, "apart"], I420A: [8, "apart"], I422: [8, "apart"], I444: [8, "apart"], NV12: [8, "paired"], I420P10: [10, "apart"], I422P10: [10, "apart"], I444P10: [10, "apart"], I420P12: [12, "apart"] };

/** How large the small picture of `width` by `height` is, with at most `longest` points a side. */
export function smallSize(width, height, longest) {
	const share = Math.min(1, longest / Math.max(width, height));
	return [Math.max(1, Math.round(width * share)), Math.max(1, Math.round(height * share))];
}

/** How each of `from` points is shared among `to` of them, fewer or as many: the first it falls into, and how much of it. */
const shares = new Map();
function sharesOf(from, to) {
	const key = `${from}/${to}`;
	let made = shares.get(key);
	if (!made) {
		if (shares.size > 40) shares.clear();
		made = { at: new Int32Array(from), first: new Float32Array(from), next: new Float32Array(from) };
		const size = to / from;
		for (let i = 0; i < from; i++) {
			const at = Math.min(to - 1, Math.floor(i * size + 1e-9));
			const end = (i + 1) * size;
			made.at[i] = at;
			made.first[i] = Math.min(end, at + 1) - i * size;
			made.next[i] = at + 1 < to ? Math.max(0, end - at - 1) : 0;
		}
		shares.set(key, made);
	}
	return made;
}

/** The mean of the points of `from` under each point of a picture of `width` by `height`. `step` is from one to the next. */
export function shrunk(from, { offset = 0, stride, step = 1, across, down, scale = 1 }, width, height) {
	const out = new Float32Array(width * height);
	const cols = sharesOf(across, width);
	const rows = sharesOf(down, height);
	const line = new Float32Array(width + 1);
	for (let y = 0; y < down; y++) {
		line.fill(0);
		let i = offset + y * stride;
		for (let x = 0; x < across; x++, i += step) {
			const light = from[i];
			const at = cols.at[x];
			line[at] += light * cols.first[x];
			line[at + 1] += light * cols.next[x];
		}
		const to = rows.at[y] * width;
		const [first, next] = [rows.first[y] * scale, rows.next[y] * scale];
		for (let x = 0; x < width; x++) out[to + x] += line[x] * first;
		if (next > 0) for (let x = 0; x < width; x++) out[to + width + x] += line[x] * next;
	}
	return out;
}

/** The same picture turned clockwise by 0, 90, 180 or 270 degrees. */
export function turned({ width, height, data }, degrees) {
	if (!degrees) return { width, height, data };
	const out = new data.constructor(data.length);
	const isAside = degrees % 180 !== 0;
	const across = isAside ? height : width;
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++) {
			const [u, v] = degrees === 90 ? [height - 1 - y, x] : degrees === 180 ? [width - 1 - x, height - 1 - y] : [y, width - 1 - x];
			out[v * across + u] = data[y * width + x];
		}
	return { width: across, height: isAside ? width : height, data: out };
}

/** Makes small pictures of the frames of one file. `longest`: points of the longer side. */
export class Small {
	#longest;
	#isColour;
	#room = null;
	#ink = null;

	/** `isColour`: also `u` and `v`, how blue and how red, from -128 to 127, with as many points. */
	constructor(longest, { isColour = false } = {}) {
		this.#longest = longest;
		this.#isColour = isColour;
	}

	/** `frame` is a VideoFrame and stays the caller's; `rotation` and `aspect` say how it is shown. */
	async of(frame, { rotation = 0, width: shownWidth, height: shownHeight }) {
		// Before it is turned.
		const [across, down] = rotation % 180 ? [shownHeight, shownWidth] : [shownWidth, shownHeight];
		const { width: w, height: h } = frame.visibleRect;
		let [width, height] = smallSize(across, down, this.#longest);
		[width, height] = [Math.min(width, w), Math.min(height, h)];
		const planes = (await this.#planes(frame, w, h, width, height)) ?? this.#painted(frame, width, height);
		const [light, ...colours] = planes.map((data) => turned({ width, height, data }, rotation));
		return this.#isColour ? { ...light, u: colours[0].data, v: colours[1].data } : light;
	}

	/** Straight from the bytes of the frame, where they can be had. */
	async #planes(frame, w, h, width, height) {
		const layout = LAYOUTS[frame.format];
		if (!layout) return null;
		const [bits, chroma] = layout;
		const size = frame.allocationSize();
		if (this.#room?.byteLength !== size) this.#room = new ArrayBuffer(size);
		let places;
		try {
			places = await frame.copyTo(this.#room);
		} catch {
			// Some frames of a graphics card cannot be copied: they are painted.
			return null;
		}
		const wide = bits > 8 ? 2 : 1;
		const bytes = wide === 2 ? new Uint16Array(this.#room, 0, size >> 1) : new Uint8Array(this.#room);
		const scale = 1 / (1 << (bits - 8));
		const plane = ({ offset, stride }, across, down, step = 1, skip = 0) => shrunk(bytes, { offset: offset / wide + skip, stride: stride / wide, step, across, down, scale }, width, height);
		const light = plane(places[0], w, h);
		if (!this.#isColour) return [light];
		const across = /I444/.test(frame.format) ? w : Math.ceil(w / 2);
		const down = /I42[02]|NV12/.test(frame.format) && !/I422/.test(frame.format) ? Math.ceil(h / 2) : h;
		if (across < width || down < height) return null;
		const colours = chroma === "paired" ? [plane(places[1], across, down, 2, 0), plane(places[1], across, down, 2, 1)] : [plane(places[1], across, down), plane(places[2], across, down)];
		for (const colour of colours) for (let i = 0; i < colour.length; i++) colour[i] -= 128;
		return [light, ...colours];
	}

	#painted(frame, width, height) {
		// Twice as large as wanted, and then the mean: the browser takes only a few points for each when it makes a picture much smaller.
		const [w, h] = [width * 2, height * 2];
		if (!this.#ink || this.#ink.canvas.width !== w || this.#ink.canvas.height !== h) {
			this.#ink = new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true, alpha: false });
			this.#ink.imageSmoothingQuality = "high";
		}
		this.#ink.drawImage(frame, 0, 0, w, h);
		const { data } = this.#ink.getImageData(0, 0, w, h);
		const mean = (red, green, blue) => {
			const one = new Float32Array(w * h);
			for (let i = 0, k = 0; i < one.length; i++, k += 4) one[i] = red * data[k] + green * data[k + 1] + blue * data[k + 2];
			return shrunk(one, { stride: w, across: w, down: h }, width, height);
		};
		const light = mean(0.2126, 0.7152, 0.0722);
		return this.#isColour ? [light, mean(-0.1146, -0.3854, 0.5), mean(0.5, -0.4542, -0.0458)] : [light];
	}
}
