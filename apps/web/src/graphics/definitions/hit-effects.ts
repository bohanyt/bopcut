// Hit effects for gaming and meme clips (#1707): an impact burst, speed lines, sparkles and a slash, drawn
// in code for each moment of their clip from its own time. Nothing is a video file: they stay sharp at any
// size, have a transparent background and look the same in the preview and in an export. Each plays once
// over its clip's length (make the clip shorter or longer to change how long it lasts), and `seed` gives
// another variation of the same effect.
import type { ParamDefinition, ParamValues } from "@/params";
import type { GraphicDefinition, GraphicRenderContext } from "../types";

/** As in hand-drawn anime, the random parts change "on twos": 12 times a second. */
export const HIT_STEPS_PER_SECOND = 12;

/** Numbers from 0 to 1 that always follow from the same seed (mulberry32). */
function randomFrom(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const easeIn = (t: number) => t ** 3;

/** How far the effect has played (0 to 1 over its clip) and its drawing step. A still (no time) is the middle. */
export function hitPlay(time: GraphicRenderContext["time"]): { progress: number; step: number } {
	if (!time || !(time.duration > 0)) return { progress: 0.5, step: 0 };
	return { progress: clamp01(time.seconds / time.duration), step: Math.floor(Math.max(0, time.seconds) * HIT_STEPS_PER_SECOND) };
}

function numberParam(params: ParamValues, key: string, fallback: number, min: number, max: number): number {
	const value = Number(params[key] ?? fallback);
	return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}
const colorParam = (params: ParamValues, key: string, fallback: string) =>
	typeof params[key] === "string" ? (params[key] as string) : fallback;
/** The random numbers of one drawing step of one variation. */
const randomFor = (params: ParamValues, step: number, salt: number) =>
	randomFrom(Math.round(numberParam(params, "seed", 1, 0, 999)) * 7919 + step * 104729 + salt);

const COLOR: ParamDefinition = { key: "color", labelKey: "common.color", type: "color", default: "#ffffff" };
const ACCENT: ParamDefinition = { key: "accent", labelKey: "params.accentColor", type: "color", default: "#ffcc00" };
const SEED: ParamDefinition = {
	key: "seed",
	labelKey: "params.variation",
	type: "number",
	default: 1,
	min: 0,
	max: 999,
	step: 1,
	shortLabel: "#",
	slider: {},
};
const ANGLE: ParamDefinition = {
	key: "angle",
	labelKey: "params.rotation",
	type: "number",
	default: 0,
	min: -180,
	max: 180,
	step: 1,
	shortLabel: "°",
	slider: {},
};
const count = (fallback: number, min: number, max: number): ParamDefinition => ({
	key: "count",
	labelKey: "params.count",
	type: "number",
	default: fallback,
	min,
	max,
	step: 1,
	shortLabel: "N",
	slider: {},
});

/** A spiky burst that bursts out, flickers and fades, with streaks flying out of it. */
export const hitBurstGraphicDefinition: GraphicDefinition = {
	id: "hit-burst",
	name: "Impact burst",
	nameKey: "shapes.hitBurst",
	keywords: ["impact", "hit", "burst", "boom", "punch", "anime", "manga", "effect"],
	params: [COLOR, ACCENT, count(14, 4, 40), SEED],
	animated: { previewAt: 0.4 },
	render({ ctx, params, width, height, time }) {
		ctx.clearRect(0, 0, width, height);
		const { progress, step } = hitPlay(time);
		const grow = easeOut(clamp01(progress / 0.25));
		const fade = 1 - easeIn(clamp01((progress - 0.55) / 0.45));
		if (grow <= 0 || fade <= 0) return;
		const spikes = Math.round(numberParam(params, "count", 14, 4, 40));
		const random = randomFor(params, step, 1);
		const radius = (Math.min(width, height) / 2) * 0.95;
		const centerX = width / 2;
		const centerY = height / 2;
		const turn = random() * Math.PI;
		const lengths = Array.from({ length: spikes }, () => 0.6 + 0.4 * random());
		const star = (outer: number, inner: number, fill: string) => {
			ctx.beginPath();
			for (let index = 0; index < spikes * 2; index++) {
				const angle = turn + (index * Math.PI) / spikes;
				const reach = index % 2 === 0 ? outer * lengths[index / 2] : inner;
				const x = centerX + Math.cos(angle) * reach;
				const y = centerY + Math.sin(angle) * reach;
				if (index === 0) ctx.moveTo(x, y);
				else ctx.lineTo(x, y);
			}
			ctx.closePath();
			ctx.fillStyle = fill;
			ctx.fill();
		};
		ctx.save();
		ctx.globalAlpha *= fade;
		star(radius * 0.8 * grow, radius * 0.38 * grow, colorParam(params, "accent", "#ffcc00"));
		star(radius * 0.5 * grow, radius * 0.24 * grow, colorParam(params, "color", "#ffffff"));
		// Streaks flying out past the burst, inside the box.
		ctx.strokeStyle = colorParam(params, "color", "#ffffff");
		ctx.lineCap = "round";
		ctx.lineWidth = Math.max(1, radius * 0.03);
		for (let index = 0; index < spikes; index++) {
			const angle = random() * Math.PI * 2;
			const from = radius * (0.5 * grow + 0.3 * easeOut(progress));
			const to = Math.min(radius, from + radius * 0.15 * (0.5 + random()));
			ctx.beginPath();
			ctx.moveTo(centerX + Math.cos(angle) * from, centerY + Math.sin(angle) * from);
			ctx.lineTo(centerX + Math.cos(angle) * to, centerY + Math.sin(angle) * to);
			ctx.stroke();
		}
		ctx.restore();
	},
};

/** Thin wedges toward the middle (focus lines) or across the box, new ones on every step. */
export const speedLinesGraphicDefinition: GraphicDefinition = {
	id: "speed-lines",
	name: "Speed lines",
	nameKey: "shapes.speedLines",
	keywords: ["speed", "lines", "focus", "zoom", "action", "anime", "manga", "effect"],
	params: [
		COLOR,
		count(60, 8, 200),
		{
			key: "kind",
			labelKey: "params.lineDirection",
			type: "select",
			default: "focus",
			options: [
				{ value: "focus", labelKey: "params.towardTheMiddle" },
				{ value: "straight", labelKey: "params.straight" },
			],
		},
		{ ...ANGLE, dependencies: [{ param: "kind", equals: "straight" }] },
		{
			key: "opening",
			labelKey: "params.opening",
			type: "number",
			default: 45,
			min: 0,
			max: 90,
			step: 1,
			unit: "percent",
			shortLabel: "O",
			slider: {},
			dependencies: [{ param: "kind", equals: "focus" }],
		},
		SEED,
	],
	animated: { previewAt: 0.5 },
	render({ ctx, params, width, height, time }) {
		ctx.clearRect(0, 0, width, height);
		const { progress, step } = hitPlay(time);
		// Comes in and goes away quickly at the clip's edges.
		const alpha = Math.min(easeOut(clamp01(progress / 0.08)), 1 - easeIn(clamp01((progress - 0.85) / 0.15)));
		if (alpha <= 0) return;
		const lines = Math.round(numberParam(params, "count", 60, 8, 200));
		const random = randomFor(params, step, 2);
		const centerX = width / 2;
		const centerY = height / 2;
		const reach = Math.hypot(width, height) / 2;
		ctx.save();
		ctx.globalAlpha *= alpha;
		ctx.fillStyle = colorParam(params, "color", "#ffffff");
		ctx.beginPath();
		if (params.kind === "straight") {
			const angle = (numberParam(params, "angle", 0, -180, 180) * Math.PI) / 180;
			const along = { x: Math.cos(angle), y: Math.sin(angle) };
			const across = { x: -along.y, y: along.x };
			for (let index = 0; index < lines; index++) {
				// A line somewhere across the box, tapered at both ends.
				const offset = (random() * 2 - 1) * reach;
				const middle = (random() * 2 - 1) * reach * 0.6;
				const half = reach * (0.15 + 0.35 * random());
				const thick = (reach / lines) * (0.4 + 1.2 * random());
				const at = (distance: number, side: number) => ({
					x: centerX + across.x * (offset + side) + along.x * (middle + distance),
					y: centerY + across.y * (offset + side) + along.y * (middle + distance),
				});
				const points = [at(-half, 0), at(0, thick / 2), at(half, 0), at(0, -thick / 2)];
				ctx.moveTo(points[0].x, points[0].y);
				for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
				ctx.closePath();
			}
		} else {
			const inner = reach * (numberParam(params, "opening", 45, 0, 90) / 100);
			for (let index = 0; index < lines; index++) {
				// A wedge from past the box's corner to a point near the clear middle.
				const angle = random() * Math.PI * 2;
				const tip = inner * (0.85 + 0.3 * random());
				const spread = ((Math.PI * 2) / lines) * (0.1 + 0.45 * random());
				ctx.moveTo(centerX + Math.cos(angle) * tip, centerY + Math.sin(angle) * tip);
				ctx.lineTo(centerX + Math.cos(angle - spread / 2) * reach * 1.05, centerY + Math.sin(angle - spread / 2) * reach * 1.05);
				ctx.lineTo(centerX + Math.cos(angle + spread / 2) * reach * 1.05, centerY + Math.sin(angle + spread / 2) * reach * 1.05);
				ctx.closePath();
			}
		}
		ctx.fill();
		ctx.restore();
	},
};

/** Four-pointed sparkles that pop in and out one after another at their own places. */
export const sparklesGraphicDefinition: GraphicDefinition = {
	id: "sparkles",
	name: "Sparkles",
	nameKey: "shapes.sparkles",
	keywords: ["sparkle", "sparkles", "shine", "glitter", "twinkle", "star", "anime", "effect"],
	params: [COLOR, ACCENT, count(8, 1, 40), SEED],
	animated: { previewAt: 0.5 },
	render({ ctx, params, width, height, time }) {
		ctx.clearRect(0, 0, width, height);
		const { progress } = hitPlay(time);
		const sparkles = Math.round(numberParam(params, "count", 8, 1, 40));
		// The places and times stay for the whole clip: only the seed changes them.
		const random = randomFor(params, 0, 3);
		const side = Math.min(width, height);
		for (let index = 0; index < sparkles; index++) {
			const size = side * (0.06 + 0.1 * random());
			const x = size + random() * Math.max(0, width - size * 2);
			const y = size + random() * Math.max(0, height - size * 2);
			// One sparkle shines in the middle of its clip (where its picture is taken).
			const start = sparkles === 1 ? 0.3 : random() * 0.6;
			const local = (progress - start) / 0.4;
			if (local <= 0 || local >= 1) continue;
			const scale = Math.sin(Math.PI * local);
			const outer = size * scale;
			const inner = outer * 0.22;
			const turn = local * (Math.PI / 4);
			ctx.beginPath();
			for (let point = 0; point < 8; point++) {
				const angle = turn - Math.PI / 2 + (point * Math.PI) / 4;
				const reach = point % 2 === 0 ? outer : inner;
				const px = x + Math.cos(angle) * reach;
				const py = y + Math.sin(angle) * reach;
				if (point === 0) ctx.moveTo(px, py);
				else ctx.lineTo(px, py);
			}
			ctx.closePath();
			ctx.fillStyle = index % 3 === 0 ? colorParam(params, "accent", "#ffcc00") : colorParam(params, "color", "#ffffff");
			ctx.fill();
		}
	},
};

/** A crescent swipe: its leading edge sweeps along an arc, its tail catches up, and it is gone. */
export const slashGraphicDefinition: GraphicDefinition = {
	id: "slash",
	name: "Slash",
	nameKey: "shapes.slash",
	keywords: ["slash", "sword", "swipe", "cut", "strike", "anime", "effect"],
	params: [COLOR, ACCENT, { ...ANGLE, default: -30 }],
	animated: { previewAt: 0.3 },
	render({ ctx, params, width, height, time }) {
		ctx.clearRect(0, 0, width, height);
		const { progress } = hitPlay(time);
		const head = easeOut(clamp01(progress / 0.35));
		const tail = easeIn(clamp01((progress - 0.2) / 0.6));
		if (!(head > tail)) return;
		const radius = Math.min(width, height) * 0.38;
		const thickest = radius * 0.16;
		const turn = (numberParam(params, "angle", -30, -180, 180) * Math.PI) / 180;
		// A 140° arc over the top of its circle, turned by `angle`.
		const sweep = (Math.PI * 7) / 9;
		const from = turn - Math.PI / 2 - sweep / 2;
		const start = from + sweep * tail;
		const end = from + sweep * head;
		const centerX = width / 2;
		const centerY = height / 2;
		const crescent = (thickness: number, fill: string) => {
			const steps = 48;
			const edge = (index: number, side: 1 | -1) => {
				const share = index / steps;
				const angle = start + (end - start) * share;
				// Thickest just behind the leading edge, thin at both ends.
				const half = (thickness / 2) * Math.sin(Math.PI * share ** 0.7);
				const reach = radius + side * half;
				return { x: centerX + Math.cos(angle) * reach, y: centerY + Math.sin(angle) * reach };
			};
			ctx.beginPath();
			for (let index = 0; index <= steps; index++) {
				const point = edge(index, 1);
				if (index === 0) ctx.moveTo(point.x, point.y);
				else ctx.lineTo(point.x, point.y);
			}
			for (let index = steps; index >= 0; index--) {
				const point = edge(index, -1);
				ctx.lineTo(point.x, point.y);
			}
			ctx.closePath();
			ctx.fillStyle = fill;
			ctx.fill();
		};
		crescent(thickest, colorParam(params, "accent", "#ffcc00"));
		crescent(thickest * 0.45, colorParam(params, "color", "#ffffff"));
	},
};

export const hitEffectGraphicDefinitions = [
	hitBurstGraphicDefinition,
	speedLinesGraphicDefinition,
	sparklesGraphicDefinition,
	slashGraphicDefinition,
];
