// Motion blur: the moments a clip is drawn at while the shutter of its frame is open, how far it goes in
// them, and how it is placed at each next to where it is at the frame's own time.
import type { Transform } from "@/rendering";
import type { EffectPass } from "@/effects/types";
import type { Model3dState } from "@/model3d/state";
import type { FrameSize, QuadTransformDescriptor } from "./compositor/types";

/** A clip at one moment of a frame. */
export interface ClipMoment {
	localTime: number;
	transform: Transform;
	opacity: number;
	effectPasses: EffectPass[][];
	/** The letters of a 3D text. */
	solid?: Model3dState;
}

/** Point (x, y) goes to (a x + c y + e, b x + d y + f). */
export type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

/** Pixels of the output between two moments at most, until a clip is so fast that it takes the most moments. */
const STEP = 2;
/** A clip that goes less than this many pixels of the output while the shutter is open is drawn once. */
const STILL = 0.5;
/** A clip that grows more than this many times in one frame is drawn once: its picture at the frame's time is too small for the rest. */
const MOST_GROWTH = 8;
/** Where a clip is looked at to see how far it goes: often enough for a shake within one frame. */
const PROBES = 9;

/** The most moments of a clip in a frame, by what it takes to draw one; fewer while playing. */
export type MomentCost = "placed" | "layered" | "masked" | "space";
const MOST: Record<MomentCost, { full: number; quick: number }> = {
	/** The same picture placed elsewhere: all in one pass. */
	placed: { full: 64, quick: 16 },
	/** Effects or masks that go with the clip: some passes for each. */
	layered: { full: 32, quick: 8 },
	/** Masks that are another shape at each moment, drawn for each. */
	masked: { full: 16, quick: 4 },
	/** Drawn anew by the 3D code at each. */
	space: { full: 32, quick: 4 },
};

/** The time at a share (0 to 1) of the open shutter, whose middle is the frame's time. It stays within the clip, which holds still before its start and after its end. */
export function shutterTime({ time, ticksPerFrame, angle, start, end }: { time: number; ticksPerFrame: number; angle: number; start: number; end: number }): (share: number) => number {
	const open = (ticksPerFrame * angle) / 360;
	return (share) => Math.min(Math.max(Math.round(time + (share - 0.5) * open), start), Math.max(start, end - 1));
}

const multiply = (m: Matrix, n: Matrix): Matrix => [
	m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
	m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
	m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];

function inverse([a, b, c, d, e, f]: Matrix): Matrix | null {
	const det = a * d - b * c;
	if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
	return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

/**
 * From a clip's own canvas pixels, around its anchor, to the output. A picture is scaled and then turned; a
 * text is turned and then scaled (`renderTextToContext`).
 */
export function placeOnOutput({ position, rotate, scaleX, scaleY }: Transform, kind: "picture" | "text", size: FrameSize): Matrix {
	const radians = (rotate * Math.PI) / 180;
	const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
	const [x, y] = [size.outputWidth / size.width, size.outputHeight / size.height];
	const place = [(size.width / 2 + position.x) * x, (size.height / 2 + position.y) * y] as const;
	return kind === "text"
		? [scaleX * cos * x, scaleY * sin * y, -scaleX * sin * x, scaleY * cos * y, ...place]
		: [scaleX * cos * x, scaleX * sin * y, -scaleY * sin * x, scaleY * cos * y, ...place];
}

type Box = { left: number; top: number; width: number; height: number };

const cornersOf = ({ left, top, width, height }: Box, [a, b, c, d, e, f]: Matrix) =>
	[[left, top], [left + width, top], [left + width, top + height], [left, top + height]].map(([x, y]) => [a * x + c * y + e, b * x + d * y + f] as const);

/** How far the corner of the box that goes furthest goes, over all these places. */
export function travel(box: Box, places: readonly Matrix[]): number {
	const gone = [0, 0, 0, 0];
	let before = places.length > 0 ? cornersOf(box, places[0]) : [];
	for (const place of places.slice(1)) {
		const now = cornersOf(box, place);
		now.forEach(([x, y], corner) => { gone[corner] += Math.hypot(x - before[corner][0], y - before[corner][1]); });
		before = now;
	}
	return Math.max(...gone);
}

/** The shares of the open shutter at which a clip is looked at for `travel`. */
export const PROBE_SHARES: readonly number[] = Array.from({ length: PROBES }, (_, index) => index / (PROBES - 1));

/**
 * The shares of the open shutter a clip is drawn at, or none for one that stands still. `reduced`: it would
 * take more when not playing.
 */
export function momentShares({ travelled, cost, quick, reshaped }: {
	travelled: number; cost: MomentCost; quick: boolean;
	/** A mask changes its shape in the meantime, which the clip's own way does not tell. */
	reshaped: boolean;
}): { shares: number[]; reduced: boolean } {
	const { full, quick: few } = MOST[cost];
	if (!Number.isFinite(travelled) || (travelled < STILL && !reshaped)) return { shares: [], reduced: false };
	const wanted = reshaped ? full : Math.min(full, Math.max(2, Math.ceil(travelled / STEP)));
	const count = quick ? Math.min(few, wanted) : wanted;
	return { shares: Array.from({ length: count }, (_, index) => (index + 0.5) / count), reduced: count < wanted };
}

/**
 * What takes a clip's picture from where it is at the frame's time to where it is at a moment; undefined
 * where that picture cannot stand for it: it is shrunk to nothing, or tiny next to the moment's.
 */
export function carry(from: Matrix, to: Matrix): Matrix | undefined {
	const back = inverse(from);
	if (!back) return undefined;
	const moved = multiply(to, back);
	const grown = Math.max(Math.hypot(moved[0], moved[1]), Math.hypot(moved[2], moved[3]));
	return moved.every(Number.isFinite) && grown <= MOST_GROWTH ? moved : undefined;
}

/**
 * A quad moved, turned and scaled by `m`. One that is also slanted (a turned text that grows more one way) is
 * taken as the nearest quad: within one frame that is less than a pixel off.
 */
export function carryQuad({ centerX, centerY, width, height, rotationDegrees, flipX, flipY }: QuadTransformDescriptor, m: Matrix): QuadTransformDescriptor {
	const radians = (rotationDegrees * Math.PI) / 180;
	const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
	const across = [m[0] * cos + m[2] * sin, m[1] * cos + m[3] * sin];
	const down = [m[2] * cos - m[0] * sin, m[3] * cos - m[1] * sin];
	return {
		centerX: m[0] * centerX + m[2] * centerY + m[4],
		centerY: m[1] * centerX + m[3] * centerY + m[5],
		width: width * Math.hypot(across[0], across[1]),
		height: height * Math.hypot(down[0], down[1]),
		rotationDegrees: (Math.atan2(across[1], across[0]) * 180) / Math.PI,
		flipX,
		flipY: flipY !== m[0] * m[3] - m[1] * m[2] < 0,
	};
}

/**
 * The part of the output a picture at the frame's time is needed on, so that what it shows at every moment is
 * there: at most `limit` pixels a side (a texture's), and half an output more than the output on each.
 */
export function neededArea(output: { width: number; height: number }, moves: readonly Matrix[], limit = Infinity): Box {
	const whole: Box = { left: 0, top: 0, ...output };
	let [left, top, right, bottom] = [0, 0, output.width, output.height];
	for (const move of moves) {
		const back = inverse(move);
		if (!back) continue;
		for (const [x, y] of cornersOf(whole, back)) {
			[left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x), Math.max(bottom, y)];
		}
	}
	// What is further out passes by at the edge only, and a texture has a largest size.
	const spare = (size: number) => Math.max(0, Math.min(size / 2, Math.floor((limit - size) / 2)));
	const [beside, above] = [spare(output.width), spare(output.height)];
	[left, top] = [Math.max(0 - beside, Math.floor(left)), Math.max(0 - above, Math.floor(top))];
	[right, bottom] = [Math.min(output.width + beside, Math.ceil(right)), Math.min(output.height + above, Math.ceil(bottom))];
	return { left, top, width: right - left, height: bottom - top };
}
