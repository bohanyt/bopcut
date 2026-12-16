// Hand-drawn annotations (#1704): a circle, an arrow, an underline, a box and brackets in a sketchy
// marker look that draw themselves on from their clip's start and then stay. The wobble is made here in
// code and follows from `seed`, so a frame looks the same in the preview and in an export. Each line can
// be traced more than once (`passes`), as a pen going over it again; the circle goes round that many times.
import type { ParamDefinition, ParamValues } from "@/params";
import type { GraphicDefinition, GraphicRenderContext } from "../types";
import { numberParam, randomFrom, SEED } from "./hit-effects";

type Point = [number, number];
/** One trace of a line: points close together, in drawing order. */
type Trace = Point[];
/** One line of a drawing: the pen draws all its traces at the same time. */
type PenLine = Trace[];

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
/** A pen speeds up and slows down along each line: half even speed, half smoothstep. */
const penEase = (t: number) => (t + t * t * (3 - 2 * t)) / 2;
/** Between two lines the pen lifts for as long as drawing this share of the whole drawing takes. */
const PEN_LIFT = 0.05;
/** Points along a line are about this many pixels apart. */
const SPACING = 3;

/**
 * How much of the drawing is done (0 to 1): it draws over `drawTime` seconds from its clip's start (over
 * the clip's length if that is shorter), at most as far as `drawProgress`. A still (no time) is drawn as
 * far as `drawProgress`.
 */
export function drawnShare(params: ParamValues, time: GraphicRenderContext["time"]): number {
	const manual = numberParam(params, "drawProgress", 1, 0, 1);
	if (!time) return manual;
	const drawTime = Math.min(numberParam(params, "drawTime", 0.8, 0, 10), time.duration > 0 ? time.duration : 0);
	return Math.min(manual, drawTime > 0 ? clamp01(time.seconds / drawTime) : 1);
}

function traceLength(trace: Trace): number {
	let length = 0;
	for (let index = 1; index < trace.length; index++) {
		length += Math.hypot(trace[index][0] - trace[index - 1][0], trace[index][1] - trace[index - 1][1]);
	}
	return length;
}

/** Strokes the first `visible` pixels of a trace. */
function strokeTrace(ctx: GraphicRenderContext["ctx"], trace: Trace, visible: number) {
	if (!(visible > 0) || trace.length < 2) return;
	ctx.beginPath();
	ctx.moveTo(trace[0][0], trace[0][1]);
	let left = visible;
	for (let index = 1; index < trace.length; index++) {
		const [x0, y0] = trace[index - 1];
		const [x1, y1] = trace[index];
		const segment = Math.hypot(x1 - x0, y1 - y0);
		if (segment >= left) {
			const share = segment > 0 ? left / segment : 0;
			ctx.lineTo(x0 + (x1 - x0) * share, y0 + (y1 - y0) * share);
			break;
		}
		ctx.lineTo(x1, y1);
		left -= segment;
	}
	ctx.stroke();
}

/** Draws the lines one after another, each taking time for its length, as far as `share` (0 to 1) of the whole. */
export function drawLines(ctx: GraphicRenderContext["ctx"], lines: PenLine[], share: number) {
	const lengths = lines.map((line) => Math.max(0, ...line.map(traceLength)));
	const total = lengths.reduce((sum, length) => sum + length, 0);
	if (!(total > 0) || share <= 0) return;
	const finished = share >= 1;
	const lift = total * PEN_LIFT;
	let at = share * (total + lift * (lines.length - 1));
	lines.forEach((line, index) => {
		if (!finished && at <= 0) return;
		const done = finished ? 1 : penEase(clamp01(lengths[index] > 0 ? at / lengths[index] : 1));
		for (const trace of line) strokeTrace(ctx, trace, finished ? Infinity : done * traceLength(trace));
		at -= lengths[index] + lift;
	});
}

/** Points along straight lines between `corners`, about SPACING apart. */
function along(corners: Point[]): Trace {
	const points: Trace = [corners[0]];
	for (let index = 1; index < corners.length; index++) {
		const [x0, y0] = corners[index - 1];
		const [x1, y1] = corners[index];
		const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / SPACING));
		for (let step = 1; step <= steps; step++) {
			points.push([x0 + ((x1 - x0) * step) / steps, y0 + ((y1 - y0) * step) / steps]);
		}
	}
	return points;
}

/**
 * The trace pushed sideways as a hand draws it: its ends up to `rough` × 0.7 line widths off, and a slow
 * bow and wave of up to about `rough` × 1.8 % of its length. Its own random numbers make each trace of a
 * line a little different, so a line traced twice shows both.
 */
function roughen(trace: Trace, rough: number, lineWidth: number, random: () => number): Trace {
	const length = traceLength(trace);
	const startShift = (random() * 2 - 1) * 0.7 * rough * lineWidth;
	const endShift = (random() * 2 - 1) * 0.7 * rough * lineWidth;
	const bow = (random() * 2 - 1) * 0.012 * rough * length;
	const wave = (random() * 2 - 1) * 0.006 * rough * length;
	const bowPhase = random() * 0.6 - 0.3;
	const wavePhase = random() * Math.PI * 2;
	if (!(length > 0) || rough === 0) return trace;
	let travelled = 0;
	return trace.map(([x, y], index) => {
		if (index > 0) travelled += Math.hypot(x - trace[index - 1][0], y - trace[index - 1][1]);
		const before = trace[Math.max(0, index - 1)];
		const after = trace[Math.min(trace.length - 1, index + 1)];
		const dx = after[0] - before[0];
		const dy = after[1] - before[1];
		const run = Math.hypot(dx, dy) || 1;
		const t = travelled / length;
		const push =
			startShift * (1 - t) + endShift * t + bow * Math.sin(Math.PI * t + bowPhase) + wave * Math.sin(2 * Math.PI * t + wavePhase);
		return [x - (dy / run) * push, y + (dx / run) * push];
	});
}

/** A straight line from `from` to `to` as a hand draws it: its ends a little off, often past the end. */
function handLine(from: Point, to: Point, rough: number, lineWidth: number, random: () => number, overshoot = 0): Trace {
	const length = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
	const ux = (to[0] - from[0]) / length;
	const uy = (to[1] - from[1]) / length;
	const start = (random() - 0.5) * 0.02 * rough * length;
	const end = (random() - 0.3) * overshoot * rough * length;
	const side = (random() - 0.5) * 0.012 * rough * length;
	const sideEnd = (random() - 0.5) * 0.012 * rough * length;
	return roughen(
		along([
			[from[0] - ux * start - uy * side, from[1] - uy * start + ux * side],
			[to[0] + ux * end - uy * sideEnd, to[1] + uy * end + ux * sideEnd],
		]),
		rough,
		lineWidth,
		random,
	);
}

/**
 * Moves (and if needed shrinks) the drawing along one axis so that it stays between `min` and `max`. A
 * stroke wider than the box itself cannot stay inside: the drawing is then flattened onto the box's middle.
 */
function fitAxis(low: number, high: number, min: number, max: number): (value: number) => number {
	const room = max - min;
	if (room <= 0) return () => (min + max) / 2;
	if (high - low <= room) {
		const shift = low < min ? min - low : high > max ? max - high : 0;
		return (value) => value + shift;
	}
	const scale = room / (high - low);
	return (value) => min + (value - low) * scale;
}

/** Keeps the whole drawing, its stroke too, inside its box. */
function fitInBox(lines: PenLine[], width: number, height: number, lineWidth: number): PenLine[] {
	let left = Infinity;
	let top = Infinity;
	let right = -Infinity;
	let bottom = -Infinity;
	for (const line of lines) {
		for (const trace of line) {
			for (const [x, y] of trace) {
				left = Math.min(left, x);
				right = Math.max(right, x);
				top = Math.min(top, y);
				bottom = Math.max(bottom, y);
			}
		}
	}
	if (!Number.isFinite(left)) return lines;
	const pad = lineWidth / 2 + 1;
	const fitX = fitAxis(left, right, pad, width - pad);
	const fitY = fitAxis(top, bottom, pad, height - pad);
	return lines.map((line) => line.map((trace) => trace.map(([x, y]) => [fitX(x), fitY(y)] as Point)));
}

interface Sketch {
	width: number;
	height: number;
	lineWidth: number;
	/** 0 is clean lines; 1 a steady hand; 3 a hurried one. */
	rough: number;
	passes: number;
	params: ParamValues;
	random: () => number;
}

function renderSketch(context: GraphicRenderContext, salt: number, sketch: (shape: Sketch) => PenLine[]) {
	const { ctx, params, width, height, time } = context;
	const share = drawnShare(params, time);
	const lineWidth = numberParam(params, "strokeWidth", 6, 0, 64);
	if (share <= 0 || lineWidth <= 0 || !(width > 0) || !(height > 0)) return;
	const lines = fitInBox(
		sketch({
			width,
			height,
			lineWidth,
			rough: numberParam(params, "roughness", 1, 0, 3),
			passes: Math.round(numberParam(params, "passes", 2, 1, 3)),
			params,
			random: randomFrom(Math.round(numberParam(params, "seed", 1, 0, 999)) * 7919 + salt),
		}),
		width,
		height,
		lineWidth,
	);
	ctx.save();
	ctx.strokeStyle = typeof params.color === "string" ? params.color : "#ff3b30";
	ctx.lineWidth = lineWidth;
	ctx.lineCap = "round";
	ctx.lineJoin = "round";
	drawLines(ctx, lines, share);
	ctx.restore();
}

const COLOR: ParamDefinition = { key: "color", labelKey: "common.color", type: "color", default: "#ff3b30" };
const WIDTH: ParamDefinition = {
	key: "strokeWidth",
	labelKey: "common.width",
	type: "number",
	default: 6,
	min: 0,
	max: 64,
	step: 1,
	slider: { max: 32, curve: "quadratic" },
};
const ROUGHNESS: ParamDefinition = {
	key: "roughness",
	labelKey: "params.roughness",
	type: "number",
	default: 1,
	min: 0,
	max: 3,
	step: 0.1,
	slider: {},
};
const PASSES: ParamDefinition = {
	key: "passes",
	labelKey: "params.passes",
	type: "number",
	default: 2,
	min: 1,
	max: 3,
	step: 1,
	shortLabel: "×",
	slider: {},
};
const DRAW_TIME: ParamDefinition = {
	key: "drawTime",
	labelKey: "params.drawTime",
	type: "number",
	default: 0.8,
	min: 0,
	max: 10,
	step: 0.05,
	slider: { max: 3 },
};
const DRAW_PROGRESS: ParamDefinition = {
	key: "drawProgress",
	labelKey: "params.drawProgress",
	type: "number",
	default: 1,
	min: 0,
	max: 1,
	step: 0.01,
	keyframable: true,
	slider: {},
};
const COMMON = [COLOR, WIDTH, ROUGHNESS, PASSES, DRAW_TIME, DRAW_PROGRESS, SEED];
const KEYWORDS = ["hand-drawn", "sketch", "scribble", "doodle", "marker", "annotation", "draw on"];

/** A loop round the box, starting at its top left and going round `passes` times, a bit past where it began. */
export const handCircleGraphicDefinition: GraphicDefinition = {
	id: "hand-circle",
	name: "Hand-drawn circle",
	nameKey: "shapes.handCircle",
	keywords: [...KEYWORDS, "circle", "ellipse", "loop", "highlight"],
	params: COMMON,
	animated: { previewAt: 1 },
	render(context) {
		renderSketch(context, 11, ({ width, height, lineWidth, rough, passes, random }) => {
			const radiusX = Math.max(1, width / 2 - lineWidth / 2 - 1);
			const radiusY = Math.max(1, height / 2 - lineWidth / 2 - 1);
			const tilt = (random() - 0.5) * 0.12 * rough;
			const start = -0.75 * Math.PI + (random() - 0.5) * 0.5 * rough;
			const turns = passes + rough * (0.05 + 0.07 * random());
			// Each time round, the loop lands about a line width inside or outside the last one.
			const smaller = Math.min(radiusX, radiusY);
			const drift = (random() < 0.5 ? -1 : 1) * (0.6 + 0.4 * random()) * rough * (lineWidth * 0.9 + 0.02 * smaller);
			const wobble = [0.03 * random() * rough * smaller, 0.015 * random() * rough * smaller];
			const phases = [random() * Math.PI * 2, random() * Math.PI * 2];
			const steps = Math.max(24, Math.ceil((turns * Math.PI * 2 * Math.max(radiusX, radiusY)) / SPACING));
			const trace: Trace = [];
			for (let step = 0; step <= steps; step++) {
				const share = step / steps;
				const angle = start + turns * Math.PI * 2 * share;
				const out =
					drift * (2 * share - 1) + wobble[0] * Math.sin(2 * angle + phases[0]) + wobble[1] * Math.sin(3 * angle + phases[1]);
				const x = (radiusX + out) * Math.cos(angle);
				const y = (radiusY + out) * Math.sin(angle);
				trace.push([
					width / 2 + x * Math.cos(tilt) - y * Math.sin(tilt),
					height / 2 + x * Math.sin(tilt) + y * Math.cos(tilt),
				]);
			}
			return [[trace]];
		});
	},
};

/** An arrow from the box's left to its right, bowed by `bend`, then its head as one more stroke. */
export const handArrowGraphicDefinition: GraphicDefinition = {
	id: "hand-arrow",
	name: "Hand-drawn arrow",
	nameKey: "shapes.handArrow",
	keywords: [...KEYWORDS, "arrow", "pointer", "connector"],
	params: [
		...COMMON,
		{ key: "bend", labelKey: "params.bend", type: "number", default: 0.3, min: -1, max: 1, step: 0.05, slider: { detent: 0 } },
		{ key: "headSize", labelKey: "params.headSize", type: "number", default: 16, min: 4, max: 40, step: 1, slider: {} },
	],
	animated: { previewAt: 1 },
	render(context) {
		renderSketch(context, 23, ({ width, height, lineWidth, rough, passes, params, random }) => {
			const pad = lineWidth / 2 + 1;
			const bend = numberParam(params, "bend", 0.3, -1, 1);
			// A curve whose middle is up to the top of the box (the bottom for a negative bend).
			const lift = bend * Math.max(0, height / 2 - pad) * 2;
			const from: Point = [pad, height / 2];
			const to: Point = [width - pad, height / 2];
			const steps = Math.max(8, Math.ceil((to[0] - from[0]) / SPACING));
			const curve: Trace = Array.from({ length: steps + 1 }, (_, step) => {
				const t = step / steps;
				return [from[0] + (to[0] - from[0]) * t, from[1] - lift * 2 * t * (1 - t)];
			});
			const shafts = Array.from({ length: passes }, () => roughen(curve, rough, lineWidth, random));
			// The head follows the first trace's end.
			const shaft = shafts[0];
			const tip = shaft[shaft.length - 1];
			const back = shaft[Math.max(0, shaft.length - 1 - Math.ceil((lineWidth * 2 + 6) / SPACING))];
			const run = Math.hypot(tip[0] - back[0], tip[1] - back[1]) || 1;
			const ux = (tip[0] - back[0]) / run;
			const uy = (tip[1] - back[1]) / run;
			const headLength = (numberParam(params, "headSize", 16, 4, 40) / 100) * traceLength(shaft);
			const heads = Array.from({ length: passes }, () => {
				const spread = 0.5 + (random() - 0.5) * 0.15 * rough;
				const wing = (sign: number): Point => {
					const angle = Math.PI + sign * spread;
					return [
						tip[0] + (ux * Math.cos(angle) - uy * Math.sin(angle)) * headLength,
						tip[1] + (ux * Math.sin(angle) + uy * Math.cos(angle)) * headLength,
					];
				};
				return roughen(along([wing(-1), tip, wing(1)]), rough * 0.5, lineWidth, random);
			});
			return [shafts, heads];
		});
	},
};

/** A line along the middle of the box from left to right, to put under a word. */
export const handUnderlineGraphicDefinition: GraphicDefinition = {
	id: "hand-underline",
	name: "Hand-drawn underline",
	nameKey: "shapes.handUnderline",
	keywords: [...KEYWORDS, "underline", "line", "emphasis"],
	params: COMMON,
	animated: { previewAt: 1 },
	render(context) {
		renderSketch(context, 37, ({ width, height, lineWidth, rough, passes, random }) => {
			const pad = lineWidth / 2 + 1;
			const tilt = (random() - 0.5) * 0.03 * rough * width;
			return [
				Array.from({ length: passes }, () =>
					handLine([pad, height / 2 + tilt / 2], [width - pad, height / 2 - tilt / 2], rough, lineWidth, random, 0.02),
				),
			];
		});
	},
};

/** Four sides drawn one after another from the top left, each running a little past its corner. */
export const handBoxGraphicDefinition: GraphicDefinition = {
	id: "hand-box",
	name: "Hand-drawn box",
	nameKey: "shapes.handBox",
	keywords: [...KEYWORDS, "box", "rectangle", "frame", "highlight"],
	params: COMMON,
	animated: { previewAt: 1 },
	render(context) {
		renderSketch(context, 41, ({ width, height, lineWidth, rough, passes, random }) => {
			const inset = lineWidth / 2 + 1 + 0.03 * rough * Math.min(width, height);
			const corners: Point[] = [
				[inset, inset],
				[width - inset, inset],
				[width - inset, height - inset],
				[inset, height - inset],
			];
			return corners.map((corner, index) =>
				Array.from({ length: passes }, () => handLine(corner, corners[(index + 1) % 4], rough, lineWidth, random, 0.06)),
			);
		});
	},
};

/** Square brackets at the box's sides, to mark a group of lines or a part of the picture. */
export const handBracketsGraphicDefinition: GraphicDefinition = {
	id: "hand-brackets",
	name: "Hand-drawn brackets",
	nameKey: "shapes.handBrackets",
	keywords: [...KEYWORDS, "bracket", "brackets", "group"],
	params: [
		...COMMON,
		{
			key: "sides",
			labelKey: "params.sides",
			type: "select",
			default: "both",
			options: [
				{ value: "both", labelKey: "params.bothSides" },
				{ value: "left", labelKey: "params.left" },
				{ value: "right", labelKey: "params.right" },
			],
		},
	],
	animated: { previewAt: 1 },
	render(context) {
		renderSketch(context, 53, ({ width, height, lineWidth, rough, passes, params, random }) => {
			const pad = lineWidth / 2 + 1;
			// The arms are long enough to see under a thick stroke, but never reach the box's middle.
			const arm = Math.min(Math.max(lineWidth * 1.5, Math.min(width * 0.12, height * 0.25)), Math.max(0, width - 2 * pad) * 0.4);
			const bracket = (edge: number, inward: number): PenLine =>
				Array.from({ length: passes }, () =>
					roughen(
						along([
							[edge + inward * arm, pad],
							[edge, pad],
							[edge, height - pad],
							[edge + inward * arm, height - pad],
						]),
						rough,
						lineWidth,
						random,
					),
				);
			const sides = params.sides === "left" || params.sides === "right" ? params.sides : "both";
			// Both are always made, and each is kept inside the box by itself, so a bracket stays as it was
			// when the other side is turned off.
			const [left] = fitInBox([bracket(pad, 1)], width, height, lineWidth);
			const [right] = fitInBox([bracket(width - pad, -1)], width, height, lineWidth);
			return [...(sides !== "right" ? [left] : []), ...(sides !== "left" ? [right] : [])];
		});
	},
};

export const handDrawnGraphicDefinitions = [
	handCircleGraphicDefinition,
	handArrowGraphicDefinition,
	handUnderlineGraphicDefinition,
	handBoxGraphicDefinition,
	handBracketsGraphicDefinition,
];
