// A camera held by hand: the small turns of a phone in somebody's hands, laid on top of a camera's (or a clip's) own
// movement. The movement is a curve kept with the clip: one made by code (calm hands, walking, running, a jolt), or
// one measured from a video (agent/held-measure.ts) and kept as a short text. A frame reads the curve at its own
// time and nothing else, so any frame can be drawn alone.
import type { ParamValues } from "@/params";
import type { Transform } from "./index";

/** The movements made by code. */
export const HELD_MOVES = ["calm", "walk", "run", "jolt"] as const;
export type HeldMove = (typeof HELD_MOVES)[number];
/** What `held.like` takes: none, a movement made by code, or the curve in `held.curve`. */
export const HELD_LIKES = ["none", ...HELD_MOVES, "video"] as const;

/** Where the camera is turned at a moment, away from where it would be: degrees to the right, up and clockwise, and how much nearer (the natural logarithm of how much larger things get). */
export type HeldAt = { turn: number; up: number; roll: number; near: number };
const STILL: HeldAt = { turn: 0, up: 0, roll: 0, near: 0 };
const PARTS = ["turn", "up", "roll", "near"] as const;

/** A measured movement: `rate` moments a second, each a turn, up, roll and near, and the end goes over into the start. */
export type HeldCurve = { rate: number; values: Int16Array; /** The video it was measured from, and the second it starts at there. */ from?: HeldFrom };
export type HeldFrom = { name: string; at: number };
/** What one step of a kept number is: a hundredth of a degree, and a ten-thousandth for nearer. */
const KEPT = { turn: 0.01, up: 0.01, roll: 0.01, near: 0.0001 } as const;
/** The longest curve that is kept, in moments (20 a second: one minute). */
export const MOST_HELD_MOMENTS = 1200;

export type HeldSettings = {
	move: HeldMove | HeldCurve;
	/** 0 to 2: how much of the movement. */
	strength: number;
	/** 0 to 1: how much of the fast trembling is taken out (1: what is faster than about twice a second). */
	smooth: number;
	/** Where in the movement the clip begins, in seconds; for a jolt, minus the second of the clip it comes at. */
	start: number;
	/** A camera of a 3D scene turns where it stands; another clip is moved, turned and scaled in the picture. */
	on: "camera" | "clip";
};

/** A curve as the text it is kept as: `h1:<rate>:<its numbers, 16 bits each, in base64>`, then `:<second>:<name>` of the video it is from. */
export function heldText({ rate, values, from }: HeldCurve): string {
	let bytes = "";
	for (const value of values) bytes += String.fromCharCode(value & 255, (value >> 8) & 255);
	const name = from?.name.replace(/\s+/g, " ").trim().slice(0, 60);
	return `h1:${rate}:${btoa(bytes)}${name ? `:${Math.round(Math.max(0, from!.at) * 1000) / 1000}:${name}` : ""}`;
}

const read = new Map<string, HeldCurve | null>();

/** The curve a text holds, or null for one that is none. */
export function heldCurve(text: string): HeldCurve | null {
	const known = read.get(text);
	if (known !== undefined) return known;
	let curve: HeldCurve | null = null;
	const [, rate, data, at, name] = /^h1:(\d{1,3}):([A-Za-z0-9+/]+={0,2})(?::(\d+(?:\.\d+)?):(.{1,60}))?$/.exec(text) ?? [];
	if (data && Number(rate) >= 1 && Number(rate) <= 120) {
		try {
			const bytes = atob(data), values = new Int16Array(bytes.length >> 1);
			for (let i = 0; i < values.length; i++) values[i] = (bytes.charCodeAt(2 * i) | (bytes.charCodeAt(2 * i + 1) << 8)) << 16 >> 16;
			if (values.length >= 4 * 2 && values.length % 4 === 0 && values.length <= 4 * MOST_HELD_MOMENTS) curve = { rate: Number(rate), values, ...(name && { from: { name, at: Number(at) } }) };
		} catch { /* Not base64: no curve. */ }
	}
	if (read.size >= 32) read.clear();
	read.set(text, curve);
	return curve;
}

/** What a kept curve is called where its numbers say nothing: `walk.mp4 from 0 s #1f0k3ab`. The mark is made of the whole text, so another curve has another name. */
export function heldShort(text: string): string {
	const curve = heldCurve(text);
	if (!curve) return text;
	let mark = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) mark = Math.imul(mark ^ text.charCodeAt(i), 0x01000193) >>> 0;
	return `${curve.from ? `${curve.from.name} from ${curve.from.at} s` : "a video"} #${mark.toString(36).padStart(7, "0")}`;
}
/** Whether a text is such a name of a curve. */
export const isHeldShort = (text: string): boolean => /^.+ #[0-9a-z]{7}$/.test(text);

/** A curve from moments: each is rounded to what is kept. */
export function heldFrom(rate: number, moments: readonly HeldAt[]): HeldCurve {
	const values = new Int16Array(moments.length * 4);
	moments.forEach((moment, i) => PARTS.forEach((part, k) => { values[4 * i + k] = Math.max(-32767, Math.min(32767, Math.round(moment[part] / KEPT[part]))); }));
	return { rate, values };
}

/** How long a curve is before it starts again, in seconds. */
export const heldSeconds = ({ rate, values }: HeldCurve): number => values.length / 4 / rate;

/** The curve at a second: a smooth line through its moments, going round at the end. */
function curveAt({ rate, values }: HeldCurve, seconds: number): HeldAt {
	const count = values.length / 4, place = (((seconds * rate) % count) + count) % count, first = Math.floor(place), t = place - first;
	const at = (moment: number, part: number) => values[4 * (((first + moment) % count + count) % count) + part];
	const out = { ...STILL };
	PARTS.forEach((name, part) => {
		const [a, b, c, d] = [at(-1, part), at(0, part), at(1, part), at(2, part)];
		// Catmull-Rom: through b and c, as steep there as their neighbours say.
		out[name] = (b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))) * KEPT[name];
	});
	return out;
}

const TURN = 2 * Math.PI;
/** Some waves on top of each other: [how far, how often a second, where it starts]. */
const waves = (seconds: number, ...parts: readonly (readonly [number, number, number])[]) => parts.reduce((sum, [far, often, from]) => sum + far * Math.sin(TURN * often * seconds + from), 0);

/** Hands that hold a phone still: a slow drift and a slight tremble. */
const calm = (s: number): HeldAt => ({
	turn: waves(s, [0.34, 0.23, 1.1], [0.2, 0.61, 0.4], [0.05, 2.9, 2]),
	up: waves(s, [0.3, 0.19, 2.6], [0.17, 0.53, 5.1], [0.05, 3.3, 0.9]),
	roll: waves(s, [0.24, 0.17, 4], [0.1, 0.71, 1.7]),
	near: waves(s, [0.004, 0.13, 0.5]),
});
const plus = (a: HeldAt, b: HeldAt, much = 1): HeldAt => ({ turn: a.turn + b.turn * much, up: a.up + b.up * much, roll: a.roll + b.roll * much, near: a.near + b.near * much });

const MOVES: Record<HeldMove, (seconds: number) => HeldAt> = {
	calm,
	// A step 1.8 times a second: up and down with each step, to the sides with each pair of them.
	walk: (s) => plus({
		turn: waves(s, [0.6, 0.9, 0.6], [0.1, 2.7, 1.9]),
		up: waves(s, [0.55, 1.8, 0], [0.15, 3.6, 0.8]),
		roll: waves(s, [0.5, 0.9, 2.1]),
		near: waves(s, [0.012, 1.8, 1.3]),
	}, calm(s), 0.7),
	// 2.8 steps a second, each one harder, with the shaking of the landing.
	run: (s) => plus({
		turn: waves(s, [1, 1.4, 0.3], [0.25, 7.3, 2.4]),
		up: waves(s, [1.3, 2.8, 0], [0.4, 5.6, 1.1], [0.2, 8.1, 0.2]),
		roll: waves(s, [0.9, 1.4, 1.8], [0.2, 6.7, 4.4]),
		near: waves(s, [0.025, 2.8, 1]),
	}, calm(s), 0.7),
	// Calm hands, and at second 0 something bumps into the camera: it swings from where it was and comes to rest in about half a second.
	jolt: (s) => {
		const rest = calm(s), left = s < 0 ? 0 : Math.exp(-s / 0.16);
		return plus({ turn: rest.turn * 0.6, up: rest.up * 0.6, roll: rest.roll * 0.6, near: rest.near * 0.6 }, {
			turn: 1.1 * Math.sin(TURN * 5.3 * s), up: -2.4 * Math.sin(TURN * 6.5 * s), roll: 1.6 * Math.sin(TURN * 4.6 * s), near: 0.03 * Math.sin(TURN * 5 * s),
		}, left);
	},
};

/** Looked at around a moment to smooth it: this far to each side at `smooth` 1, at so many places. */
const SMOOTH_REACH = 0.25, SMOOTH_PLACES = 4;

/** Where the camera is turned `seconds` into its clip. */
export function heldAt({ move, strength, smooth, start }: HeldSettings, seconds: number): HeldAt {
	if (!(strength > 0)) return STILL;
	const raw = (at: number) => (typeof move === "string" ? MOVES[move](at) : curveAt(move, at));
	const from = start + seconds, reach = Math.max(0, Math.min(1, smooth)) * SMOOTH_REACH;
	let sum = STILL, weights = 0;
	if (reach > 0) {
		// The weights of a bell over the places around it.
		for (let place = -SMOOTH_PLACES; place <= SMOOTH_PLACES; place++) {
			const weight = 0.5 + 0.5 * Math.cos((Math.PI * place) / (SMOOTH_PLACES + 1));
			sum = plus(sum, raw(from + (place / SMOOTH_PLACES) * reach), weight);
			weights += weight;
		}
	} else [sum, weights] = [raw(from), 1];
	const much = strength / weights;
	return { turn: sum.turn * much, up: sum.up * much, roll: sum.roll * much, near: sum.near * much };
}

const num = (value: unknown, fallback: number) => (typeof value === "number" && Number.isFinite(value) ? value : fallback);

/** A clip's hand-held movement as its settings say (`held.like`, `held.curve`, `held.strength`, `held.smooth`, `held.start`), or none. */
export function readHeld(params: ParamValues, on: HeldSettings["on"] = "clip"): HeldSettings | undefined {
	const like = params["held.like"], strength = Math.max(0, Math.min(2, num(params["held.strength"], 1)));
	if (typeof like !== "string" || like === "none" || !(strength > 0)) return undefined;
	const move = (HELD_MOVES as readonly string[]).includes(like) ? like as HeldMove : like === "video" && typeof params["held.curve"] === "string" ? heldCurve(params["held.curve"]) : null;
	if (!move) return undefined;
	// `held.start` of a jolt is the second of the clip it comes at.
	const start = num(params["held.start"], 0);
	return { move, strength, smooth: Math.max(0, Math.min(1, num(params["held.smooth"], 0))), start: move === "jolt" ? -start : start, on };
}

/** Half of what a phone's lens sees from corner to corner, in degrees: with it a shift in pixels is a turn. */
export const PHONE_HALF_VIEW = 39.5;
/** How far from a picture `width` by `height` a phone's lens is, in its pixels. */
export const lensOf = (width: number, height: number): number => Math.hypot(width, height) / 2 / Math.tan((PHONE_HALF_VIEW * Math.PI) / 180);

/**
 * A clip's transform as a hand-held camera would show it `seconds` into the clip: the picture goes left when the
 * camera turns right and down when it turns up, turns against its roll, and grows when it comes nearer.
 */
export function applyHeld({ transform, settings, seconds, canvas }: { transform: Transform; settings: HeldSettings | undefined; seconds: number; canvas: { width: number; height: number } }): Transform {
	if (!settings || settings.on !== "clip") return transform;
	const { turn, up, roll, near } = heldAt(settings, seconds);
	if (!turn && !up && !roll && !near) return transform;
	const lens = lensOf(canvas.width, canvas.height), radians = Math.PI / 180, larger = Math.exp(near);
	return {
		...transform,
		position: { x: transform.position.x - lens * Math.tan(turn * radians), y: transform.position.y + lens * Math.tan(up * radians) },
		rotate: transform.rotate - roll,
		scaleX: transform.scaleX * larger,
		scaleY: transform.scaleY * larger,
	};
}
