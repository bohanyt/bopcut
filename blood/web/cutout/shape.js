// The arithmetic of the masks, without a model and without a page: cleaning one, finding who stays in it, where to look
// closely, and putting a picture right that the ones around it disagree with.
//
// A mask is `{ data, width, height }`, one byte for each pixel: 255 stays, 0 goes. A box is
// `{ left, top, width, height }` in the pixels of the picture it belongs to.

/** Below and above these the model means it, between them is the soft edge. */
const GONE = 38;
const KEPT = 191;
/** What is smaller than this share of the mask is dust: 31 pixels of a mask of 1024 by 1024. */
const DUST = 3e-5;
/** A piece on its own has to be at least this share of the largest one. */
const PIECE = 0.001;

/**
 * The connected parts of a mask where `is(value)` holds. `labels` has the number of the part for each pixel, 0 for none;
 * `parts[n - 1]` is `{ size, strong, left, top, right, bottom }`, `strong` counting the pixels for which `strongly` holds.
 */
export function partsOf({ data, width, height }, is, strongly = is) {
	const labels = new Int32Array(data.length);
	const parts = [];
	const stack = [];
	for (let begin = 0; begin < data.length; begin++) {
		if (labels[begin] || !is(data[begin])) continue;
		const part = { size: 0, strong: 0, left: width, top: height, right: 0, bottom: 0 };
		const n = parts.push(part);
		labels[begin] = n;
		stack.push(begin);
		while (stack.length) {
			const at = stack.pop();
			const x = at % width;
			const y = (at - x) / width;
			part.size++;
			if (strongly(data[at])) part.strong++;
			if (x < part.left) part.left = x;
			if (x >= part.right) part.right = x + 1;
			if (y < part.top) part.top = y;
			if (y >= part.bottom) part.bottom = y + 1;
			if (x > 0 && !labels[at - 1] && is(data[at - 1])) stack.push(at - 1), (labels[at - 1] = n);
			if (x < width - 1 && !labels[at + 1] && is(data[at + 1])) stack.push(at + 1), (labels[at + 1] = n);
			if (y > 0 && !labels[at - width] && is(data[at - width])) stack.push(at - width), (labels[at - width] = n);
			if (y < height - 1 && !labels[at + width] && is(data[at + width])) stack.push(at + width), (labels[at + width] = n);
		}
	}
	return { labels, parts };
}

/** What the model says as a mask with firm insides and a soft edge, without dust and pinholes. Changes it in place. */
export function clean(mask) {
	const { data, width, height } = mask;
	for (let i = 0; i < data.length; i++) data[i] = Math.max(0, Math.min(255, Math.round(((data[i] - GONE) * 255) / (KEPT - GONE))));
	const least = Math.max(2, DUST * width * height);
	const kept = partsOf(mask, (v) => v > 0, (v) => v > 127);
	const largest = kept.parts.reduce((most, { strong }) => Math.max(most, strong), 0);
	const gone = kept.parts.map(({ strong }) => strong < Math.max(least, PIECE * largest));
	if (gone.includes(true)) for (let i = 0; i < data.length; i++) if (kept.labels[i] && gone[kept.labels[i] - 1]) data[i] = 0;
	const holes = partsOf(mask, (v) => v < 255, (v) => v < 128);
	const filled = holes.parts.map(({ strong }) => strong < least);
	if (filled.includes(true)) {
		// The soft edge along the picture's side belongs to no hole.
		const isHole = filled.map((is, i) => is && holes.parts[i].left > 0 && holes.parts[i].top > 0 && holes.parts[i].right < width && holes.parts[i].bottom < height);
		for (let i = 0; i < data.length; i++) if (holes.labels[i] && isHole[holes.labels[i] - 1]) data[i] = 255;
	}
	return mask;
}

/** How many pixels of a mask stay. */
export function areaOf({ data }) {
	let sum = 0;
	for (let i = 0; i < data.length; i++) if (data[i] > 127) sum++;
	return sum;
}

/** So much of the picture a part has to have to count as somebody. */
const SOMEBODY = 0.002;

/** Where somebody is in a mask, as boxes in shares of the picture, the largest first. `view` is what the mask shows of it. */
export function boxesIn(mask, view, picture) {
	const least = (SOMEBODY * picture.width * picture.height * mask.width * mask.height) / (view.width * view.height);
	const [x, y] = [view.width / mask.width / picture.width, view.height / mask.height / picture.height];
	return partsOf(mask, (v) => v > 127)
		.parts.filter(({ size }) => size >= least)
		.sort((a, b) => b.size - a.size)
		.map(({ left, top, right, bottom }) => {
			const box = [view.left / picture.width + left * x, view.top / picture.height + top * y, view.left / picture.width + right * x, view.top / picture.height + bottom * y].map((v) => Math.max(0, Math.min(1, v)));
			return { left: box[0], top: box[1], width: box[2] - box[0], height: box[3] - box[1] };
		});
}

const right = (b) => b.left + b.width;
const bottom = (b) => b.top + b.height;

/** The smallest box around some. */
export function around(boxes) {
	const [left, top] = [Math.min(...boxes.map((b) => b.left)), Math.min(...boxes.map((b) => b.top))];
	return { left, top, width: Math.max(...boxes.map(right)) - left, height: Math.max(...boxes.map(bottom)) - top };
}

/** How much two boxes are one: their common part over all of both. */
export function alike(a, b) {
	const w = Math.min(right(a), right(b)) - Math.max(a.left, b.left);
	const h = Math.min(bottom(a), bottom(b)) - Math.max(a.top, b.top);
	if (w <= 0 || h <= 0) return 0;
	return (w * h) / (a.width * a.height + b.width * b.height - w * h);
}

/** So near to a side of the picture, a box is at it. */
const AT_EDGE = 0.02;
/** Two boxes of two moments are the same place from here on. */
const SAME = 0.4;
/** Somebody laid over a game is there in so many of the looks, and somebody who comes later in so many. */
const MOSTLY = 0.7;
const LATER = 0.25;
/** Who takes more of the picture than this is not laid over it. */
const FILLS = 0.45;
/** Room around who is laid over the picture: an arm goes further than in the looks. */
const ROOM = 0.15;

const sideOf = (b) => (bottom(b) > 1 - AT_EDGE ? "bottom" : b.left < AT_EDGE ? "left" : right(b) > 1 - AT_EDGE ? "right" : b.top < AT_EDGE ? "top" : "");
const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

/**
 * A VTuber laid over a game stays by the edge of the picture while everything behind goes on, and only they are meant.
 * `looks` has the boxes of each look (`boxesIn`), in shares of the picture. Answers the places to keep, with room around
 * them, or null when there is nobody like that: then everybody stays.
 */
export function laidOver(looks) {
	if (looks.length < 2) return null;
	const places = [];
	looks.forEach((boxes, look) => {
		for (const box of boxes) {
			const best = places.map((place) => [alike(place.boxes.at(-1), box), place]).sort((a, b) => b[0] - a[0])[0];
			if (best && best[0] >= SAME && best[1].looks.at(-1) !== look) {
				best[1].boxes.push(box);
				best[1].looks.push(look);
			} else places.push({ boxes: [box], looks: [look] });
		}
	});
	const steady = places
		.map(({ boxes, looks: seen }) => {
			const typical = { left: middle(boxes.map((b) => b.left)), top: middle(boxes.map((b) => b.top)) };
			typical.width = middle(boxes.map(right)) - typical.left;
			typical.height = middle(boxes.map(bottom)) - typical.top;
			const stays = boxes.every((box) => alike(box, typical) >= SAME);
			return { boxes, seen, typical, side: sideOf(typical), stays };
		})
		.filter(({ side, stays, typical }) => side && stays && typical.width * typical.height < FILLS);
	const first = steady.filter(({ seen }) => seen.length >= MOSTLY * looks.length);
	if (!first.length) return null;
	// A guest beside them comes later, or leaves earlier.
	const guests = steady.filter((one) => !first.includes(one) && one.seen.length >= Math.max(2, LATER * looks.length) && first.some(({ side }) => side === one.side));
	const keep = [...first, ...guests];
	// Without anybody else in the picture there is nothing to leave out.
	if (places.every((place) => keep.some(({ boxes }) => boxes === place.boxes))) return null;
	return keep.map(({ boxes }) => {
		const box = around(boxes);
		const [x, y] = [box.width * ROOM, box.height * ROOM];
		const [left, top] = [Math.max(0, box.left - x), Math.max(0, box.top - y)];
		return { left, top, width: Math.min(1, right(box) + x) - left, height: Math.min(1, bottom(box) + y) - top };
	});
}

/** Takes away the parts of a mask that are mostly outside of all `places`, and what reaches out of them. In place. */
export function onlyIn(mask, view, picture, places) {
	const { data, width, height } = mask;
	const rects = places.map((b) => [
		((b.left * picture.width - view.left) * width) / view.width,
		((b.top * picture.height - view.top) * height) / view.height,
		((right(b) * picture.width - view.left) * width) / view.width,
		((bottom(b) * picture.height - view.top) * height) / view.height,
	]);
	const { labels, parts } = partsOf(mask, (v) => v > 0);
	const inside = parts.map(() => 0);
	const isIn = (x, y) => rects.some(([l, t, r, b]) => x + 0.5 >= l && x + 0.5 < r && y + 0.5 >= t && y + 0.5 < b);
	const within = new Uint8Array(data.length);
	for (let y = 0, i = 0; y < height; y++)
		for (let x = 0; x < width; x++, i++) if (labels[i] && isIn(x, y)) within[i] = 1, inside[labels[i] - 1]++;
	for (let i = 0; i < data.length; i++) if (labels[i] && (!within[i] || inside[labels[i] - 1] < parts[labels[i] - 1].size / 2)) data[i] = 0;
	return mask;
}

/** The square a model looks at is so much larger than who is in it. */
const ROOMY = 1.36;

/** A square with the whole picture in its middle. */
export function wholeView({ width, height }) {
	const side = Math.max(width, height);
	return { left: (width - side) / 2, top: (height - side) / 2, width: side, height: side };
}

/**
 * The square to look at for what is in `boxes`, in pixels of the picture: a small one is seen as finely as a large one.
 * The whole picture where little is won, null without a box.
 */
export function viewOf(boxes, picture) {
	if (!boxes.length) return null;
	const box = around(boxes);
	const side = Math.ceil(ROOMY * Math.max(box.width * picture.width, box.height * picture.height, 32));
	const whole = wholeView(picture);
	if (side >= 0.9 * whole.width) return whole;
	const place = (middleOf, length) => (side >= length ? (length - side) / 2 : Math.max(0, Math.min(length - side, middleOf - side / 2)));
	return { left: Math.round(place((box.left + box.width / 2) * picture.width, picture.width)), top: Math.round(place((box.top + box.height / 2) * picture.height, picture.height)), width: side, height: side };
}

/** Whether what stays goes on past a side of the view that is no side of the picture: then more has to be looked at. */
export function isCutOff({ data, width, height }, view, picture) {
	const most = 0.01 * width;
	const counted = (from, step, times) => {
		let sum = 0;
		for (let k = 0, i = from; k < times; k++, i += step) if (data[i] > 127) sum++;
		return sum > most;
	};
	return (
		(view.left > 0 && counted(0, width, height)) ||
		(view.top > 0 && counted(0, 1, width)) ||
		(view.left + view.width < picture.width && counted(width - 1, width, height)) ||
		(view.top + view.height < picture.height && counted((height - 1) * width, 1, width))
	);
}

/** Two values of one pixel that agree, and two that contradict each other. */
const AGREE = 64;
const AGAINST = 128;
/** What blinks has at least this share of the shape. */
const BLINK = 0.004;

/**
 * Puts a mask right where it alone loses a part, or shows a piece of the background, and the masks before and after it
 * agree. A hand that moves changes the mask too, but leaves as much of it as there was. In place; answers whether it did.
 */
export function steady(before, mask, after) {
	const { data } = mask;
	const [a, b] = [before.data, after.data];
	const marks = new Uint8Array(data.length);
	const areas = [areaOf(before), areaOf(mask), areaOf(after)];
	const least = Math.max(4, BLINK * Math.min(areas[0], areas[2]));
	let any = false;
	for (let i = 0; i < data.length; i++) {
		if (Math.abs(a[i] - b[i]) >= AGREE) continue;
		const both = (a[i] + b[i]) >> 1;
		if (both - data[i] > AGAINST) marks[i] = 1, (any = true);
		else if (data[i] - both > AGAINST) marks[i] = 2, (any = true);
	}
	if (!any) return false;
	let changed = false;
	for (const kind of [1, 2]) {
		const { labels, parts } = partsOf({ ...mask, data: marks }, (v) => v === kind);
		// More than went or came with the moving edge.
		const spare = kind === 1 ? Math.min(areas[0], areas[2]) - areas[1] : areas[1] - Math.max(areas[0], areas[2]);
		const wrong = parts.map(({ size }) => size >= least && spare >= size / 2);
		if (!wrong.includes(true)) continue;
		changed = true;
		for (let i = 0; i < data.length; i++) {
			if (labels[i] && wrong[labels[i] - 1]) data[i] = (a[i] + b[i]) >> 1;
		}
		soften(mask, a, b, labels, wrong, kind);
	}
	return changed;
}

/** The soft edge around a part that was put right: its pixels contradict nobody loudly enough to be marked. */
function soften({ data, width, height }, a, b, labels, wrong, kind) {
	const reach = Math.max(2, Math.round(width / 256));
	const is = (i) => labels[i] && wrong[labels[i] - 1];
	let edge = [];
	for (let i = 0; i < data.length; i++) if (is(i)) edge.push(i);
	const seen = new Uint8Array(data.length);
	for (const i of edge) seen[i] = 1;
	for (let k = 0; k < reach && edge.length; k++) {
		const next = [];
		for (const i of edge) {
			const x = i % width;
			for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
				if (j < 0 || j >= width * height || seen[j]) continue;
				seen[j] = 1;
				const both = (a[j] + b[j]) >> 1;
				if (kind === 1 ? both <= data[j] : both >= data[j]) continue;
				data[j] = both;
				next.push(j);
			}
		}
		edge = next;
	}
}

/** Where two masks differ by less than the first, the half between is right; from the second on something moved. */
const STILL = 64;
const WENT = 192;
/** Further than this from an edge is all the same, in pixels. */
const FAR = 1e4;
const edges = new WeakMap();

/** How far each pixel is from the edge of what stays: more than 0 inside, less outside. */
export function toEdge({ data, width, height }) {
	const known = edges.get(data);
	if (known) return known;
	const far = new Float32Array(data.length).fill(FAR);
	const in_ = (v) => v >= 128;
	for (let y = 0, i = 0; y < height; y++) {
		for (let x = 0; x < width; x++, i++) {
			for (const j of [x + 1 < width ? i + 1 : -1, y + 1 < height ? i + width : -1]) {
				if (j < 0 || in_(data[i]) === in_(data[j])) continue;
				const part = Math.abs(data[i] - 127.5) / Math.abs(data[i] - data[j]);
				if (part < far[i]) far[i] = part;
				if (1 - part < far[j]) far[j] = 1 - part;
			}
		}
	}
	const near = (i, j, step) => {
		if (far[j] + step < far[i]) far[i] = far[j] + step;
	};
	const across = Math.SQRT2;
	for (let y = 0, i = 0; y < height; y++) {
		for (let x = 0; x < width; x++, i++) {
			if (x) near(i, i - 1, 1);
			if (!y) continue;
			near(i, i - width, 1);
			if (x) near(i, i - width - 1, across);
			if (x + 1 < width) near(i, i - width + 1, across);
		}
	}
	for (let y = height - 1, i = data.length - 1; y >= 0; y--) {
		for (let x = width - 1; x >= 0; x--, i--) {
			if (x + 1 < width) near(i, i + 1, 1);
			if (y + 1 === height) continue;
			near(i, i + width, 1);
			if (x) near(i, i + width - 1, across);
			if (x + 1 < width) near(i, i + width + 1, across);
		}
	}
	for (let i = 0; i < far.length; i++) if (!in_(data[i])) far[i] = -far[i];
	edges.set(data, far);
	return far;
}

/**
 * The mask between two looks, `share` of the way from one to the other. An edge that moved is where it would be by then,
 * and as sharp: half of both would leave a rim as wide as it moved. What hardly changed keeps its soft edge.
 */
export function between(a, b, share) {
	const data = new Uint8Array(a.data.length);
	let [from, to] = [null, null];
	for (let i = 0; i < data.length; i++) {
		const apart = Math.abs(b.data[i] - a.data[i]);
		const half = a.data[i] + (b.data[i] - a.data[i]) * share;
		if (apart <= STILL) {
			data[i] = Math.round(half);
			continue;
		}
		from ??= toEdge(a);
		to ??= toEdge(b);
		const there = Math.min(255, Math.max(0, 127.5 + 127.5 * (from[i] + (to[i] - from[i]) * share)));
		data[i] = Math.round(half + (there - half) * Math.min(1, (apart - STILL) / (WENT - STILL)));
	}
	return { ...a, data };
}

/** The part `view` of a mask that shows `from`, as a mask of `w` by `h`: outside of it is nothing. */
export function moved({ data, width, height }, from, view, w = width, h = height) {
	const out = new Uint8Array(w * h);
	const [sx, sy] = [(view.width / w / from.width) * width, (view.height / h / from.height) * height];
	const [x0, y0] = [((view.left - from.left) / from.width) * width, ((view.top - from.top) / from.height) * height];
	const at = (x, y) => (x < 0 || y < 0 || x >= width || y >= height ? 0 : data[y * width + x]);
	for (let y = 0, i = 0; y < h; y++) {
		const v = y0 + (y + 0.5) * sy - 0.5;
		const top = Math.floor(v);
		const q = v - top;
		for (let x = 0; x < w; x++, i++) {
			const u = x0 + (x + 0.5) * sx - 0.5;
			const left = Math.floor(u);
			const p = u - left;
			out[i] = Math.round((at(left, top) * (1 - p) + at(left + 1, top) * p) * (1 - q) + (at(left, top + 1) * (1 - p) + at(left + 1, top + 1) * p) * q);
		}
	}
	return { data: out, width: w, height: h };
}
