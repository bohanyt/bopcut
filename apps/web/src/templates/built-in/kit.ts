// What the built-in designs are drawn with: places and sizes as shares of the frame, and the few ways they move.
import type { AgentEasing, AgentElement, AgentKeyframe } from "@/agent/elements";
import type { AgentMask } from "@/agent/masks";
import type { ParamValues } from "@/params";
import type { Frame } from "../definition";

export const SETTLE: AgentEasing = [0.16, 1, 0.3, 1];
export const LEAVE: AgentEasing = [0.7, 0, 0.84, 0];
export const TRAVEL: AgentEasing = [0.65, 0, 0.35, 1];

/** Text sizes are written for a frame 90 units high (`text/typography.ts`), a box's padding for a text of 15 of them. */
const FONT_UNITS = 90, PADDING_AT = 15;

type Move = Pick<AgentElement, "keyframes" | "masks">;
export type TextSpec = {
	id: string;
	text: string;
	font: string;
	bold?: boolean;
	italic?: boolean;
	color: string;
	/** Height of its letters, in short sides of the frame. */
	size: number;
	lineHeight?: number;
	/** The frame's edge-to-edge place of its box (px from the left): its left or right edge, or its middle. */
	left?: number;
	right?: number;
	center?: number;
	/** Px from the top: the top, the bottom or the middle of its box with one line. */
	top?: number;
	bottom?: number;
	middle?: number;
	/** The most it may take (px), and in how many lines. */
	width: number;
	lines: number;
	/** Its box: padding in short sides of the frame. */
	box?: { color: string; x: number; y: number; shape?: "block" | "line" };
	turn?: number;
	params?: ParamValues;
};

/** Where a text is, for what moves with it. */
export type Placed = { element: Omit<AgentElement, "start" | "duration">; x: number; y: number; /** Height of its box with one line. */ height: number };

export const kit = ({ width: W, height: H }: Frame) => {
	const u = Math.min(W, H);
	const text = (spec: TextSpec): Placed => {
		const pixels = spec.size * u;
		const line = pixels * (spec.lineHeight ?? 1.2);
		const pad = { x: (spec.box?.x ?? 0) * u, y: (spec.box?.y ?? 0) * u };
		const height = line + 2 * pad.y;
		const x = (spec.left !== undefined ? spec.left + pad.x : spec.right !== undefined ? spec.right - pad.x : spec.center ?? W / 2) - W / 2;
		const y = (spec.top !== undefined ? spec.top + height / 2 : spec.bottom !== undefined ? spec.bottom - height / 2 : spec.middle ?? H / 2) - H / 2;
		const fontSize = (pixels * FONT_UNITS) / H;
		const padding = (value: number) => (value * PADDING_AT) / fontSize;
		return {
			x, y, height,
			element: {
				agent_id: spec.id, name: spec.id, text: spec.text,
				params: {
					fontFamily: spec.font, fontWeight: spec.bold ? "bold" : "normal", fontStyle: spec.italic ? "italic" : "normal",
					fontSize, lineHeight: spec.lineHeight ?? 1.2, color: spec.color,
					textAlign: spec.left !== undefined ? "left" : spec.right !== undefined ? "right" : "center",
					"transform.positionX": x, "transform.positionY": y, "transform.rotate": spec.turn ?? 0,
					"fit.width": Math.round(spec.width), "fit.lines": spec.lines,
					"fit.grow": spec.lines === 1 || spec.middle !== undefined ? "both" : spec.top !== undefined ? "down" : "up",
					"background.enabled": !!spec.box,
					...(spec.box && {
						"background.color": spec.box.color, "background.paddingX": padding(pad.x), "background.paddingY": padding(pad.y),
						"background.cornerRadius": 0, "background.shape": spec.box.shape ?? "block",
					}),
					...spec.params,
				},
			},
		};
	};
	/** A filled rectangle from edge to edge of `box` (px). */
	const plate = (id: string, color: string, box: { left: number; top: number; width: number; height: number }): Placed => {
		const x = box.left + box.width / 2 - W / 2, y = box.top + box.height / 2 - H / 2;
		return {
			x, y, height: box.height,
			element: {
				agent_id: id, name: id, size: [box.width, box.height],
				graphic: { definitionId: "rectangle", params: { fill: color, strokeWidth: 0, cornerRadius: 0 } },
				params: { "transform.positionX": x, "transform.positionY": y },
			},
		};
	};
	return { W, H, u, tall: H > W, text, plate };
};

const CENTER_X = "masks.rectangle.params.centerX", CENTER_Y = "masks.rectangle.params.centerY";
const window = (width: number, height: number): AgentMask[] => [{ type: "rectangle", params: { centerX: 0, centerY: 0, width, height, feather: 0 } }];
export const key = (path: string, time: number, value: number, easing?: AgentEasing): AgentKeyframe =>
	({ path, time, value, ...(easing === undefined ? {} : { easing }) });
const hold = (path: string, time: number, value: number): AgentKeyframe => ({ path, time, value, interpolation: "hold" });

/** Uncovered from its left edge between two moments. */
export const wipeIn = (from: number, to: number, easing: AgentEasing = SETTLE): Move =>
	({ masks: window(1.1, 1.4), keyframes: [...(from > 0 ? [hold(CENTER_X, 0, -1.15)] : []), key(CENTER_X, from, -1.15, easing), key(CENTER_X, to, 0)] });
/** Uncovered from its top edge between two moments. */
export const uncoverDown = (from: number, to: number, easing: AgentEasing = SETTLE): Move =>
	({ masks: window(1.4, 1.1), keyframes: [...(from > 0 ? [hold(CENTER_Y, 0, -1.15)] : []), key(CENTER_Y, from, -1.15, easing), key(CENTER_Y, to, 0)] });
/** Uncovered from its left edge in jumps, as a printer does: each a moment and where the window then is. */
export const wipeSteps = (steps: readonly (readonly [time: number, at: number])[]): Move =>
	({ masks: window(1.1, 1.4), keyframes: steps.map(([time, at], index) => (index < steps.length - 1 ? hold(CENTER_X, time, at) : key(CENTER_X, time, at))) });
/** Covered again towards its right edge. */
export const wipeOut = (from: number, to: number): Move =>
	({ masks: window(1.1, 1.4), keyframes: [key(CENTER_X, from, 0, LEAVE), key(CENTER_X, to, 1.15)] });
/** Comes up from behind a still edge at the bottom of where it ends. */
export const riseIn = ({ y, height }: Placed, from: number, to: number): Move => ({
	masks: window(1.2, 1),
	keyframes: [
		...(from > 0 ? [hold(CENTER_Y, 0, -1.1), hold("transform.positionY", 0, y + 1.1 * height)] : []),
		key(CENTER_Y, from, -1.1, SETTLE), key(CENTER_Y, to, 0),
		key("transform.positionY", from, y + 1.1 * height, SETTLE), key("transform.positionY", to, y),
	],
});
/** A property from one value to another between two moments, at the first value before. */
export const move = (path: string, from: [time: number, value: number], to: [time: number, value: number], easing: AgentEasing = SETTLE): Move =>
	({ keyframes: [key(path, from[0], from[1], easing), key(path, to[0], to[1])] });

/** The clip for the whole length of the design, with all of its moves. */
export const clip = ({ element }: Placed, duration: number, ...moves: Move[]): AgentElement => {
	const masks = moves.flatMap((one) => one.masks ?? []);
	return {
		...element, start: 0, duration,
		// Moves share one window: its size is that of the first.
		...(masks.length && { masks: [masks[0]] }),
		keyframes: moves.flatMap(({ keyframes }) => keyframes ?? []),
	};
};
