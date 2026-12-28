// The movement of a camera in somebody's hands, taken from a video: from what vid.stab measured (FFmpeg's vidstabdetect,
// the text form of its file) to the curve a clip keeps as `held.curve`. Only the shake is kept: where the person walked
// or panned is slow, and is taken out. The end goes over into the start. `picture/held.blood` plays it.

/** What is slower than about once in so many seconds is where the camera went. */
const SLOW = 2.4;
/** Moments kept a second, and how many seconds the end fades into the start. */
export const RATE = 20;
const FADE = 0.5;
/** Half of what a phone sees from corner to corner, in degrees. */
const HALF_VIEW = 39.5;
const PARTS = ["turn", "up", "roll", "near"];
/** What one of the whole numbers that are kept stands for: hundredths of a degree, ten-thousandths of how much nearer. */
const KEPT = { turn: 0.01, up: 0.01, roll: 0.01, near: 0.0001 };
/** A camera that turns and nears no further than this stood on something, in degrees and as a share. */
const STANDS = { turn: 0.05, near: 0.002 };
const DEGREES = 180 / Math.PI;
const NO_STEP = { x: 0, y: 0, roll: 0, near: 0 };

const each = (valueOf) => Object.fromEntries(PARTS.map((part) => [part, valueOf(part)]));
const mixed = (a, b, share) => each((part) => a[part] + (b[part] - a[part]) * share);
const median = (values) => (values.length ? [...values].sort((a, b) => a - b)[values.length >> 1] : 0);

/** The curve as a text. `motions` is vid.stab's file; `width`, `height` and `fps` are those of the video; `name` and `start` say where it is from. */
export function curveOf(motions, { width, height, fps, name = "", start = 0 }) {
	const frames = readMotions(motions);
	if (frames.length < fps / 2 || frames.length < 2) throw Error("The video has too few pictures there to measure.");
	// In the first picture there is nothing to compare with.
	if (frames.filter((fields) => fields.length >= 3).length < (frames.length - 1) / 2) throw Error("There is too little to follow in the video there: it is dark, blurred or plain. Take a brighter part with more in it.");
	const moments = shakeOf(stepsOf(frames), { width, height, fps });
	const far = each((part) => Math.max(...moments.map((moment) => Math.abs(moment[part]))));
	if (Math.max(far.turn, far.up, far.roll) < STANDS.turn && far.near < STANDS.near) throw Error("The camera of the video does not shake there, so there is no movement to take.");
	return textOf(moments, name, start);
}

/** The fields of each picture: where each is, in pixels from the top left, and how far from there it was a picture before. */
export function readMotions(text) {
	if (!text.startsWith("VID.STAB")) throw Error("This is no motions file of vid.stab in its text form.");
	const frames = [];
	for (const line of text.split("\n")) {
		if (!line.startsWith("Frame ")) continue;
		// (LM right down x y size contrast match)
		frames.push([...line.matchAll(/\(LM (-?\d+) (-?\d+) (-?\d+) (-?\d+) /g)].map(([, dx, dy, x, y]) => ({ x: Number(x), y: Number(y), dx: Number(dx), dy: Number(dy) })));
	}
	return frames;
}

/**
 * How the camera moved from one picture to the next: pixels to the right and down, radians clockwise, and the logarithm
 * of how much nearer. It is what fits most fields best; one that goes its own way, as on somebody who walks through, is
 * left out. `middle` is what it turns about.
 */
export function stepOf(fields, middle) {
	if (fields.length < 3) return NO_STEP;
	// First by the shift most fields have, then by the fit of those that go with it.
	let fit = { a: 0, b: 0, x: median(fields.map(({ dx }) => dx)), y: median(fields.map(({ dy }) => dy)) };
	for (let round = 0; round < 3; round++) {
		const off = fields.map(({ x, y, dx, dy }) => Math.hypot(dx - (fit.a * (x - middle.x) - fit.b * (y - middle.y) + fit.x), dy - (fit.b * (x - middle.x) + fit.a * (y - middle.y) + fit.y)));
		const most = Math.max(1.5, 2.5 * median(off));
		const kept = fields.filter((_, i) => off[i] <= most);
		if (kept.length < 3) break;
		const mean = (key) => kept.reduce((sum, field) => sum + field[key], 0) / kept.length;
		const [mx, my, mdx, mdy] = ["x", "y", "dx", "dy"].map(mean);
		let [spread, a, b] = [0, 0, 0];
		for (const { x, y, dx, dy } of kept) {
			const [qx, qy, vx, vy] = [x - mx, y - my, dx - mdx, dy - mdy];
			spread += qx * qx + qy * qy;
			a += qx * vx + qy * vy;
			b += qx * vy - qy * vx;
		}
		// Fields all in one spot say nothing of a turn.
		[a, b] = spread > 100 * kept.length ? [a / spread, b / spread] : [0, 0];
		fit = { a, b, x: mdx - (a * (mx - middle.x) - b * (my - middle.y)), y: mdy - (b * (mx - middle.x) + a * (my - middle.y)) };
	}
	return { x: fit.x, y: fit.y, roll: Math.atan2(fit.b, 1 + fit.a), near: -Math.log(Math.hypot(1 + fit.a, fit.b)) };
}

/** The step of every picture. One in which nothing was found moves as those around it do, or the way would stand still there. */
export function stepsOf(frames) {
	let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity];
	for (const { x, y } of frames.flat()) [left, right, top, bottom] = [Math.min(left, x), Math.max(right, x), Math.min(top, y), Math.max(bottom, y)];
	// A phone's video can be stored on its side: the middle of the picture is where the fields say it is.
	const middle = Number.isFinite(left) ? { x: (left + right) / 2, y: (top + bottom) / 2 } : { x: 0, y: 0 };
	const steps = frames.map((fields) => (fields.length < 3 ? null : stepOf(fields, middle)));
	const known = steps.flatMap((step, i) => (step ? [i] : []));
	return steps.map((step, i) => {
		if (step) return step;
		const [before, after] = [known.findLast((k) => k < i), known.find((k) => k > i)];
		if (i === 0 || before === undefined || after === undefined) return NO_STEP;
		const share = (i - before) / (after - before);
		return Object.fromEntries(Object.keys(NO_STEP).map((key) => [key, steps[before][key] + (steps[after][key] - steps[before][key]) * share]));
	});
}

/** The shake alone, `RATE` moments a second, going round. */
function shakeOf(steps, { width, height, fps }) {
	const lens = Math.hypot(width, height) / 2 / Math.tan(HALF_VIEW / DEGREES);
	// Every step added to those before. Each one's pixels are a turn by themselves: a camera that goes half round has not moved a long way in a flat picture.
	const way = [];
	let at = each(() => 0);
	for (const step of steps) way.push((at = { turn: at.turn + Math.atan(step.x / lens) * DEGREES, up: at.up - Math.atan(step.y / lens) * DEGREES, roll: at.roll + step.roll * DEGREES, near: at.near + step.near }));
	// Less the straight line that fits the way around each moment best, the nearer the heavier. A mean in place of a line would leave some of a steady pan at both ends.
	const reach = Math.max(1, Math.round((SLOW / 2) * fps));
	const bell = Array.from({ length: reach + 1 }, (_, away) => 0.5 + 0.5 * Math.cos((Math.PI * away) / (reach + 1)));
	const shake = way.map((moment, i) => {
		let [s0, s1, s2] = [0, 0, 0];
		const [t0, t1] = [each(() => 0), each(() => 0)];
		for (let k = Math.max(0, i - reach); k <= Math.min(way.length - 1, i + reach); k++) {
			const away = k - i;
			const weight = bell[Math.abs(away)];
			[s0, s1, s2] = [s0 + weight, s1 + weight * away, s2 + weight * away * away];
			for (const part of PARTS) {
				t0[part] += way[k][part] * weight;
				t1[part] += way[k][part] * weight * away;
			}
		}
		const bottom = s0 * s2 - s1 * s1;
		return each((part) => moment[part] - (bottom > 1e-9 ? (s2 * t0[part] - s1 * t1[part]) / bottom : t0[part] / s0));
	});
	const meanOf = (moments) => each((part) => moments.reduce((sum, moment) => sum + moment[part], 0) / Math.max(1, moments.length));
	// Of a video with many more pictures a second than are kept, first the mean of those around each.
	const around = Math.round(fps / RATE) >> 1;
	const even = around < 1 ? shake : shake.map((_, i) => meanOf(shake.slice(Math.max(0, i - around), i + around + 1)));
	const count = Math.floor(((even.length - 1) / fps) * RATE) + 1;
	const kept = Array.from({ length: count }, (_, k) => {
		const place = (k / RATE) * fps;
		const first = Math.min(even.length - 1, Math.floor(place));
		return mixed(even[first], even[Math.min(even.length - 1, first + 1)], place - first);
	});
	// The first moments fade in from what comes after the last one.
	const fade = Math.min(Math.round(FADE * RATE), count >> 2);
	const length = count - fade;
	const loop = kept.slice(0, length).map((moment, k) => {
		if (k >= fade) return moment;
		const share = (k + 0.5) / fade;
		return mixed(kept[k + length], moment, share * share * (3 - 2 * share));
	});
	const middle = meanOf(loop);
	return loop.map((moment) => each((part) => moment[part] - middle[part]));
}

/** `h1:<moments a second>:<numbers of 16 bits in base64, the low byte first>`, and after it the second and the name of the video. */
function textOf(moments, name, start) {
	let bytes = "";
	for (const moment of moments)
		for (const part of PARTS) {
			const value = Math.max(-32767, Math.min(32767, Math.round(moment[part] / KEPT[part])));
			bytes += String.fromCharCode(value & 255, (value >> 8) & 255);
		}
	const from = name.replace(/\s+/g, " ").trim().slice(0, 60);
	return `h1:${RATE}:${btoa(bytes)}${from ? `:${Math.round(Math.max(0, start) * 1000) / 1000}:${from}` : ""}`;
}
