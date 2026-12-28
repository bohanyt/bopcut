// The path of a hand-held camera from what vid.stab's vidstabdetect writes (the first pass of Stabilize): how each small
// field of the picture moved from one frame to the next. From those, each frame's shift, turn and scale; added up, they
// are the camera's path, and the path without its slow part (where the person walked or panned) is the shake that is
// kept as a curve (rendering/held.ts).
import { type HeldAt, type HeldCurve, heldFrom, lensOf } from "@/rendering/held";

/** One field of a frame: where it is (pixels from the top left) and how far it is from there to where it was a frame before. */
export type Field = { x: number; y: number; dx: number; dy: number };
/** How the camera moved from the frame before: pixels to the right and down, radians clockwise, and the natural logarithm of how much nearer. */
export type Step = { x: number; y: number; roll: number; near: number };
const NO_STEP: Step = { x: 0, y: 0, roll: 0, near: 0 };

/** The fields of each frame of a vid.stab motions file (its text form). */
export function readMotions(text: string): Field[][] {
	if (!text.startsWith("VID.STAB")) throw new Error(text.startsWith("TRF") ? "The motions were written in vid.stab's binary form." : "This is no vid.stab motions file.");
	const frames: Field[][] = [];
	for (const line of text.split("\n")) {
		if (!line.startsWith("Frame ")) continue;
		const fields: Field[] = [];
		// (LM vx vy x y size contrast match)
		for (const [, dx, dy, x, y] of line.matchAll(/\(LM (-?\d+) (-?\d+) (-?\d+) (-?\d+) /g)) fields.push({ x: Number(x), y: Number(y), dx: Number(dx), dy: Number(dy) });
		frames.push(fields);
	}
	return frames;
}

const median = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b); return sorted.length ? sorted[sorted.length >> 1] : 0; };

/**
 * The camera's step of one frame from its fields: the shift, turn and scale that fit most of them best (least
 * squares; a field that does not go with the others, such as one on somebody who walks through, is left out).
 * `middle`: the middle of the picture, about which it turns.
 */
export function stepOf(fields: readonly Field[], middle: { x: number; y: number }): Step {
	if (fields.length < 3) return NO_STEP;
	// First by the shift most fields have, then twice by the fit of those that go with it.
	let fit = { a: 0, b: 0, x: median(fields.map(({ dx }) => dx)), y: median(fields.map(({ dy }) => dy)) };
	for (let round = 0; round < 3; round++) {
		const off = fields.map(({ x, y, dx, dy }) => Math.hypot(dx - (fit.a * (x - middle.x) - fit.b * (y - middle.y) + fit.x), dy - (fit.b * (x - middle.x) + fit.a * (y - middle.y) + fit.y)));
		const most = Math.max(1.5, 2.5 * median(off)), kept = fields.filter((_, i) => off[i] <= most);
		if (kept.length < 3) break;
		const mean = (of: (field: Field) => number) => kept.reduce((sum, field) => sum + of(field), 0) / kept.length;
		const [mx, my, mdx, mdy] = [mean(({ x }) => x), mean(({ y }) => y), mean(({ dx }) => dx), mean(({ dy }) => dy)];
		let spread = 0, a = 0, b = 0;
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
	// A field of this frame is found a frame before at [1 + a, -b; b, 1 + a] of its place, plus the shift.
	return { x: fit.x, y: fit.y, roll: Math.atan2(fit.b, 1 + fit.a), near: -Math.log(Math.hypot(1 + fit.a, fit.b)) };
}

/**
 * The camera's step of every frame. vid.stab finds no fields in a frame now and then (and never in the first): such a
 * frame moves as the measured ones around it do, or the path would stand still there.
 */
export function stepsOf(frames: readonly (readonly Field[])[], middle = middleOf(frames)): Step[] {
	const steps = frames.map((fields) => (fields.length < 3 ? null : stepOf(fields, middle)));
	const known = steps.flatMap((step, i) => (step ? [i] : []));
	return steps.map((step, i) => {
		if (step) return step;
		const before = known.findLast((k) => k < i), after = known.find((k) => k > i);
		if (i === 0 || before === undefined || after === undefined) return NO_STEP;
		const [a, b, share] = [steps[before]!, steps[after]!, (i - before) / (after - before)];
		return { x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share, roll: a.roll + (b.roll - a.roll) * share, near: a.near + (b.near - a.near) * share };
	});
}

/** What is slower than about once in this many seconds is where the camera went, not how it shook: taken out. */
const SLOW = 2.4;
/** Moments kept a second, and how long the end fades into the start. */
export const HELD_RATE = 20, LOOP_FADE = 0.5;

/**
 * The curve of a camera's shake from its steps (`steps[i]`: from frame i - 1 to frame i; the first is none), `fps`
 * frames a second, in a picture `width` by `height`. Its end goes over into its start.
 */
export function heldOfSteps(steps: readonly Step[], { fps, width, height }: { fps: number; width: number; height: number }): HeldCurve {
	const lens = lensOf(width, height), degrees = 180 / Math.PI;
	// The path: every step added to the ones before. A step's pixels are a turn by what the lens makes of them (each step,
	// not their sum: a camera that pans half round has not moved a long way in a flat picture).
	const path: HeldAt[] = [];
	let at: HeldAt = { turn: 0, up: 0, roll: 0, near: 0 };
	for (const step of steps) path.push(at = { turn: at.turn + Math.atan(step.x / lens) * degrees, up: at.up - Math.atan(step.y / lens) * degrees, roll: at.roll + step.roll * degrees, near: at.near + step.near });
	const parts = ["turn", "up", "roll", "near"] as const;
	const mixed = (a: HeldAt, b: HeldAt, share: number) => Object.fromEntries(parts.map((part) => [part, a[part] + (b[part] - a[part]) * share])) as HeldAt;
	// Without its slow part: the straight line that fits the path around each moment best, the nearer the heavier (a bell
	// `SLOW` wide). A line and not an average: at the two ends, where there is path to one side only, a steady pan is still all gone.
	const reach = Math.max(1, Math.round((SLOW / 2) * fps)), bell = Array.from({ length: reach + 1 }, (_, away) => 0.5 + 0.5 * Math.cos((Math.PI * away) / (reach + 1)));
	const shake = path.map((moment, i) => {
		let [s0, s1, s2] = [0, 0, 0];
		const t0 = { turn: 0, up: 0, roll: 0, near: 0 }, t1 = { turn: 0, up: 0, roll: 0, near: 0 };
		for (let k = Math.max(0, i - reach); k <= Math.min(path.length - 1, i + reach); k++) {
			const away = k - i, weight = bell[Math.abs(away)];
			[s0, s1, s2] = [s0 + weight, s1 + weight * away, s2 + weight * away * away];
			for (const part of parts) { t0[part] += path[k][part] * weight; t1[part] += path[k][part] * weight * away; }
		}
		const bottom = s0 * s2 - s1 * s1;
		return Object.fromEntries(parts.map((part) => [part, moment[part] - (bottom > 1e-9 ? (s2 * t0[part] - s1 * t1[part]) / bottom : t0[part] / s0)])) as HeldAt;
	});
	// At the kept rate: where the line through the frames is at each kept moment. Of a video with many more frames, first the average of those around each.
	const around = Math.round(fps / HELD_RATE) >> 1;
	const even = around < 1 ? shake : shake.map((_, i) => {
		const near = shake.slice(Math.max(0, i - around), i + around + 1);
		return Object.fromEntries(parts.map((part) => [part, near.reduce((sum, moment) => sum + moment[part], 0) / near.length])) as HeldAt;
	});
	const count = Math.floor(((even.length - 1) / fps) * HELD_RATE) + 1;
	const sampled = Array.from({ length: Math.max(0, count) }, (_, k) => {
		const place = (k / HELD_RATE) * fps, first = Math.min(even.length - 1, Math.floor(place));
		return mixed(even[first], even[Math.min(even.length - 1, first + 1)], place - first);
	});
	// The loop: its first moments are faded from what comes after its last one.
	const fade = Math.min(Math.round(LOOP_FADE * HELD_RATE), count >> 2), length = count - fade;
	const loop = sampled.slice(0, length).map((moment, k) => {
		if (k >= fade) return moment;
		const share = (k + 0.5) / fade, own = share * share * (3 - 2 * share);
		return Object.fromEntries(parts.map((part) => [part, own * moment[part] + (1 - own) * sampled[k + length][part]])) as HeldAt;
	});
	const middle = Object.fromEntries(parts.map((part) => [part, loop.reduce((sum, moment) => sum + moment[part], 0) / Math.max(1, loop.length)])) as HeldAt;
	return heldFrom(HELD_RATE, loop.map((moment) => ({ turn: moment.turn - middle.turn, up: moment.up - middle.up, roll: moment.roll - middle.roll, near: moment.near - middle.near })));
}

/** The middle of the picture the fields are in: halfway between the outermost of them. */
export function middleOf(frames: readonly (readonly Field[])[]): { x: number; y: number } {
	let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity];
	for (const fields of frames) for (const { x, y } of fields) [left, right, top, bottom] = [Math.min(left, x), Math.max(right, x), Math.min(top, y), Math.max(bottom, y)];
	return Number.isFinite(left) ? { x: (left + right) / 2, y: (top + bottom) / 2 } : { x: 0, y: 0 };
}
