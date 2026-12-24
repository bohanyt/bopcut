// What the fingers do, of a character that has some: loose and never quite still, open to wave, one out to point, and
// closed around what is held, as far as that is thick. A blocky hand has none, and nothing here is written for it.
import type { FingerJoint } from "@/model3d/own-character";
import { randomOf } from "./alive";
import { type Closed, closedOn, closedOver, type Digits, type FingerName, FINGERS, type Solid } from "@/model3d/closing";
import type { Pinch } from "@/model3d/pinch";
import type { Body } from "./body";
import type { Side } from "./rig";
import type { ActionName } from "./script";

/** How far the fingers bend from the index to the little one, in degrees; the thumb across the palm; `apart`: spread. */
export type HandShape = { /** Degrees the palm is turned up from beside the body (below 0: down). */ roll?: number; fingers: readonly [number, number, number, number]; thumb: number; apart?: number; /** How much the ends bend beside that; 1: a little more. */ ends?: number; /** How the thumb turns at its base instead, in a right hand (degrees). */ thumbAt?: readonly [number, number, number]; /** The fingers its thumb lies over, or the last of them there is. */ over?: readonly FingerName[]; /** Its fingertip is on the thumb: of all of them, or of the index alone. */ meets?: "all" | "index"; /** Each joint as it was worked out for this very hand. */ exact?: Closed };
const all = (bend: number, thumb: number, more: Omit<HandShape, "fingers" | "thumb"> = {}): HandShape => ({ fingers: [bend * 0.92, bend, bend * 1.06, bend * 1.12], thumb, ...more });
const LOOSE = all(17, 9), OPEN = all(3, -6, { apart: 7 }), POINTS: HandShape = { fingers: [2, 85, 87, 90], thumb: 46, over: ["Middle"] }, FIST: HandShape = { fingers: [86, 88, 90, 92], thumb: 48, ends: 1.1, over: ["Middle", "Index"] }, LIGHTLY = all(62, 34, { over: ["Index", "Middle"] });

/** Hands to ask for by name, on any action. */
export const HANDS = {
	loose: LOOSE, open: OPEN, flat: all(3, 16), fist: FIST, point: POINTS,
	pinch: { fingers: [50, 40, 30, 24], thumb: 44, meets: "all" }, claw: all(46, 24, { apart: 6 }), "thumbs-up": { fingers: [84, 86, 88, 90], thumb: -28, over: [] },
	peace: { fingers: [2, 2, 84, 88], thumb: 50, apart: 8, over: ["Pinky", "Ring"] }, ok: { fingers: [58, 14, 8, 4], thumb: 46, apart: 5, meets: "index" },
	"palm-up": { ...all(8, -2), roll: 85 }, "palm-down": { ...all(6, 4), roll: -75 },
} as const satisfies Record<string, HandShape>;
/** Under what stands on it, the thumb out of its way. */
export const TRAY: HandShape = all(1, -24);
export type HandName = keyof typeof HANDS;
export const HAND_NAMES = Object.keys(HANDS) as HandName[];
/** Whether there is any finger to move. */
export const hasFingers = (joints: ReadonlySet<string>) => [...joints].some((name) => /^(Thumb|Index|Middle|Ring|Pinky|Fingers)[RL]/.test(name));

/** What a hand does during an action: both hands, or the right one alone. */
const SHAPES: Partial<Record<ActionName, { R?: HandShape; L?: HandShape }>> = {
	wave: { R: OPEN }, point: { R: POINTS }, "point-at-camera": { R: POINTS }, angry: { R: POINTS, L: all(48, 20) }, shout: { R: all(34, 6, { apart: 6 }), L: all(34, 6, { apart: 6 }) }, shocked: { R: OPEN, L: OPEN },
	cheer: { R: FIST, L: FIST }, shrug: { R: OPEN, L: OPEN }, type: { R: all(36, 14), L: all(36, 14) }, think: { R: { fingers: [16, 66, 74, 80], thumb: 12 }, L: all(30, 14) }, "hold-out": { R: OPEN }, "hold-up": { R: OPEN }, "cross-arms": { R: all(26, 10), L: all(26, 10) }, run: { R: LIGHTLY, L: LIGHTLY },
};

/** A hand around something `thick` units thick, when the hand itself is `long`. */
export function grip(thick: number, long: number): HandShape {
	const bend = Math.max(38, Math.min(84, 88 - (46 * thick) / Math.max(0.05, long)));
	return all(bend, bend * 0.5, { ends: 0.8 });
}

/** How the bend of a finger is shared out over its joints. */
const SHARES = [1, 1.08, 0.7];
/** A hand around something that is there. */
export const around = (digits: Digits, solids: readonly Solid[]): HandShape => ({ ...LOOSE, exact: closedOn(digits, solids) });
/** A shape as this hand makes it: its thumb lies on its own fingers, however long they are. */
function asMade(shape: HandShape, digits: Digits | undefined, pinch: Pinch | undefined): HandShape {
	const { fingers, over, meets, ends = 1 } = shape;
	if (meets && pinch) { const own = pinching(pinch); return meets === "all" ? own : { ...own, apart: shape.apart, fingers: [own.fingers[0], fingers[1], fingers[2], fingers[3]] }; }
	if (!over || !digits?.thumb) return shape;
	const named = FINGERS.filter((name) => digits.fingers[name]), bends = Object.fromEntries(named.map((name) => { const bend = fingers[FINGERS.indexOf(name)]; return [name, SHARES.slice(0, digits.fingers[name]!.joints.length - 1).map((share, i) => bend * share * (i ? ends : 1))]; }));
	return { ...shape, exact: closedOver(digits, bends, over) };
}

/** Thumb and fingers on both sides of something thin; `open`: 0 closed on it, 1 as it gets there. */
export function pinching({ bend, ends, thumb, clear }: Pinch, open = 0): HandShape {
	const by = bend - 20 * open;
	return { fingers: [by, by + 2, by + 6, by + 10], thumb: 0, ends, thumbAt: thumb.map((angle, i) => angle + (clear[i] - angle) * open) as [number, number, number] };
}

type Held = { from: number; to: number; shape: HandShape; /** How the hand is before it closes, and after it lets go. */ opens?: HandShape };
type Doing = { do: ActionName; from: number; to: number; /** The arms it needs; `flips`: each does what the other one would. */ arms: readonly Side[]; flips?: boolean; /** Until these hands do something else. */ stays: boolean; /** Asked for by name. */ hand?: HandName };

/**
 * The fingers of one character over a scene. `held`: when its right hand holds something, and how; `talks`: when it
 * speaks, with looser and livelier hands.
 */
export function moveFingers(body: Body, joints: ReadonlySet<string>, { doing, held, grips = [], talks, seed }: { /** What its right hand closes to for a while, whatever it holds. */ grips?: readonly { from: number; to: number; closed: Closed }[]; doing: readonly Doing[]; held: readonly Held[]; talks: readonly { from: number; to: number }[]; seed: number }): void {
	for (const side of ["R", "L"] as const) {
		if (![...joints].some((name) => new RegExp(`^(Thumb|Index|Middle|Ring|Pinky|Fingers)${side}`).test(name))) continue;
		const steps: { from: number; to: number; shape: HandShape }[] = [], { digits, pinch } = body.rig;
		doing.forEach((each, i) => {
			const shape = !each.arms.includes(side) ? undefined : each.hand ? HANDS[each.hand] : SHAPES[each.do]?.[each.flips ? (side === "R" ? "L" : "R") : side];
			if (shape) steps.push({ from: each.from - 0.08, to: each.stays ? doing.slice(i + 1).find(({ arms }) => arms.includes(side))?.from ?? body.length : each.to, shape });
		});
		for (const { from, to } of body.points.filter((point) => point.side === side)) steps.push({ from: from - 0.05, to, shape: POINTS });
		if (side === "R") for (const { from, to, shape, opens = OPEN } of held) {
			// The hand opens before it closes on something, and after it lets go.
			if (from > 0.05) steps.push({ from: from - 0.36, to: from - 0.03, shape: opens });
			steps.push({ from: from > 0.05 ? from - 0.03 : 0, to, shape });
			if (to < body.length) steps.push({ from: to, to: to + 0.3, shape: opens });
		}
		if (side === "R") for (const { closed, ...when } of grips) steps.push({ ...when, shape: { ...LOOSE, exact: closed } });
		for (const step of steps) step.shape = asMade(step.shape, digits, pinch);
		const rolls = steps.some(({ shape }) => shape.roll), thumbs = steps.some(({ shape }) => shape.thumbAt || shape.exact?.thumb), ends = steps.some(({ shape }) => shape.exact?.thumb), leans = steps.some(({ shape }) => shape.exact?.turns);
		const times = [0, ...steps.flatMap(({ from, to }) => [from, to])], random = randomOf(seed + (side === "R" ? 0.2 : 0.8));
		// A hand nobody asks anything of still changes now and then.
		for (let time = 0.4 + random(); time < body.length && body.alive; time += (1.3 + 1.9 * random()) / Math.max(0.5, body.alive)) times.push(time);
		let before = "";
		for (const time of [...new Set(times)].filter((time) => time < body.length).sort((a, b) => a - b)) {
			const now = steps.filter(({ from, to }) => from <= time + 1e-6 && to > time + 1e-6).at(-1), at = Math.max(0, time), speaks = talks.some(({ from, to }) => from <= time && to > time);
			if (now && before === `${now.from}`) continue;
			before = now ? `${now.from}` : "";
			const by = (random() - 0.5) * (speaks ? 26 : 18) * body.alive, one = (random() - 0.5) * 9 * body.alive;
			put(body, joints, side, at, now?.shape ?? { ...LOOSE, fingers: LOOSE.fingers.map((bend, i) => Math.max(3, bend + by + one * (i - 1.5) * 0.6)) as [number, number, number, number], thumb: LOOSE.thumb + by * 0.4 }, rolls, thumbs, ends, leans);
		}
	}
}

/** Fingers bend about z, to the palm, which looks to the body. */
function put(body: Body, joints: ReadonlySet<string>, side: Side, time: number, { fingers, thumb, apart = 0, ends = 1, roll, thumbAt, exact }: HandShape, rolls: boolean, thumbs: boolean, whole: boolean, leans: boolean): void {
	const sign = side === "R" ? 1 : -1, set = (joint: FingerJoint, axis: "X" | "Y" | "Z", value: number) => { if (joints.has(joint)) body.ease(`part.${joint}.rotation${axis}`, time, Math.round(value * 10) / 10); };
	if (rolls && joints.has(`Hand${side}`)) body.ease(`part.Hand${side}.rotationY`, time, -sign * (roll ?? 0));
	// A mitten goes with most of its fingers.
	const most = (fingers[1] + fingers[2] + fingers[3]) / 3, mitten = fingers[1] - fingers[0] > 30 ? (fingers[0] + most) / 2 : most;
	(["Index", "Middle", "Ring", "Pinky", "Fingers"] as const).forEach((finger, i) => {
		const turns = i < 4 ? exact?.turns?.[finger as FingerName] : undefined;
		if (turns) { ([finger + side, `${finger}${side}2`, `${finger}${side}3`] as FingerJoint[]).forEach((joint, at) => { const [x, y, z] = turns[at] ?? [0, 0, 0]; set(joint, "X", x); set(joint, "Y", sign * y); set(joint, "Z", sign * z); }); return; }
		// The fingers of a fist turn about more than one axis; every other shape puts that back.
		if (leans && i < 4) { set(`${finger}${side}`, "Y", 0); for (const joint of [2, 3] as const) for (const axis of ["X", "Y"] as const) set(`${finger}${side}${joint}`, axis, 0); }
		const bend = fingers[i] ?? mitten, own = i < 4 ? exact?.fingers[finger as FingerName] : undefined;
		set(`${finger}${side}`, "Z", sign * (own?.[0] ?? bend));
		if (i < 4) set(`${finger}${side}`, "X", (i - 1.3) * apart);
		set(`${finger}${side}2`, "Z", sign * (own?.[1] ?? bend * SHARES[1] * ends));
		set(`${finger}${side}3`, "Z", sign * (own?.[2] ?? bend * SHARES[2] * ends));
	});
	if (whole) {
		// The joints of a thumb do not turn about the axis the fingers bend about.
		const [base, ...others] = exact?.thumb ?? [thumbAt ?? [Math.max(0, thumb) * 0.3, 0, thumb * 0.8], [0, 0, thumb * 0.6], [0, 0, thumb * 0.4]];
		for (const [joint, angles] of [[`Thumb${side}`, base], [`Thumb${side}2`, others[0]], [`Thumb${side}3`, others[1]]] as const) if (angles) { set(joint, "X", angles[0]); set(joint, "Y", sign * angles[1]); set(joint, "Z", sign * angles[2]); }
		return;
	}
	const [x, y, z] = thumbAt ?? [Math.max(0, thumb) * 0.3, 0, thumb * 0.8];
	set(`Thumb${side}`, "Z", sign * z);
	set(`Thumb${side}`, "X", x);
	if (thumbs) set(`Thumb${side}`, "Y", sign * y);
	set(`Thumb${side}2`, "Z", sign * thumb * 0.6);
	set(`Thumb${side}3`, "Z", sign * thumb * 0.4);
}
