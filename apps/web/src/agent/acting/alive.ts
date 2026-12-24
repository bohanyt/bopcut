// What nobody asks for and everybody misses: the body goes before the hands and settles after them, the weight goes from
// leg to leg at uneven times while the feet stay, arms and head trail behind the body, and nothing is ever quite still.
// All of it is added to the pose before a hand reaches for something, so hands stay on what they hold.
import type { Vec3 } from "./rig";

export const RATE = 30;
/** Each joint's degrees about x, y and z, frame by frame. */
type Angles = Record<"armR" | "armL" | "foreR" | "foreL" | "legR" | "legL" | "shinR" | "shinL" | "chest" | "body" | "head", number[][]>;

const limit = (value: number, most: number) => Math.max(-most, Math.min(most, value));

/** Follows its goals: swings a second, how fast it calms (1: no overshoot), and how many frames ahead it aims. */
export function spring(goals: readonly number[], [swings, calm, ahead]: readonly [number, number, number], /** The fastest it goes, a second. */ fastest = Number.POSITIVE_INFINITY): number[] {
	const speed = 2 * Math.PI * swings, steps = 4, dt = 1 / RATE / steps, out = [goals[0]];
	let value = goals[0], moving = 0;
	for (let i = 1; i < goals.length; i++) {
		const goal = goals[Math.min(goals.length - 1, i + ahead)];
		for (let step = 0; step < steps; step++) {
			moving += (speed * speed * (goal - value) - 2 * calm * speed * moving) * dt;
			moving = Math.max(-fastest, Math.min(fastest, moving));
			value += moving * dt;
		}
		out.push(value);
	}
	return out;
}

/** 0 to 1, the same ones for the same seed. */
export function randomOf(seed: number): () => number {
	let state = (Math.abs(Math.round(seed * 7919)) % 2147483646) + 1;
	const next = () => ((state = (state * 48271) % 2147483647) / 2147483647);
	next();
	return next;
}
/** -1 to 1, soft, and never seen to repeat. */
const drift = (time: number, often: number, seed: number) =>
	0.55 * Math.sin(2 * Math.PI * (often * time + seed * 0.37)) + 0.3 * Math.sin(2 * Math.PI * (often * 1.73 * time + seed * 0.71 + 0.2)) + 0.15 * Math.sin(2 * Math.PI * (often * 2.91 * time + seed * 0.13 + 0.6));
export const middleOf = (values: readonly number[]) => [...values].sort((a, b) => a - b)[values.length >> 1];
export function smooth(values: readonly number[], reach: number): number[] {
	return values.map((_, i) => {
		let sum = 0, weights = 0;
		for (let j = -reach; j <= reach; j++) { const weight = 1 - Math.abs(j) / (reach + 1); sum += values[Math.max(0, Math.min(values.length - 1, i + j))] * weight; weights += weight; }
		return sum / weights;
	});
}

/** What an arm with nothing to do does now and then: the elbow bends, the hand comes forward a little and goes back. 0 to 1. */
function fidgets(frames: number, seed: number): number[] {
	const random = randomOf(seed + 0.9), goals = new Array<number>(frames).fill(0);
	for (let from = Math.round((0.4 + 1.6 * random()) * RATE); from < frames;) {
		const long = Math.round((0.7 + 1.3 * random()) * RATE), how = 0.45 + 0.55 * random();
		for (let i = from; i < Math.min(frames, from + long); i++) goals[i] = how;
		from += long + Math.round((0.9 + 2.2 * random()) * RATE);
	}
	return spring(goals, [1.1, 0.8, 0]);
}

/** On which leg the weight is, 1 the left and -1 the right: it changes when it likes. */
function weight(frames: number, seed: number): number[] {
	const random = randomOf(seed + 0.5), goals: number[] = [];
	for (let side = random() < 0.5 ? 1 : -1; goals.length < frames; side = random() < 0.8 ? -side : side) {
		const long = Math.round((1.1 + 1.2 * random()) * RATE), how = side * (0.55 + 0.45 * random());
		for (let i = 0; i < long; i++) goals.push(how);
	}
	return spring(goals.slice(0, frames), [0.73, 0.62, 0]);
}

type Living = {
	joints: Angles; heading: readonly number[];
	/** Where the pose has the hands, seen from the chest (units). */
	hands: { R: readonly Vec3[]; L: readonly Vec3[] };
	/** 1 where the feet stand still, 0 while they walk; and 1 where somebody stands, 0 where they sit. */
	still: readonly number[]; stands: readonly number[];
	/** How high the hips are (units). */
	hips: number; seed: number; strength: number;
};

/** Adds it to the joints. Answers how far the hips go to the character's left on each frame (units); the feet stay (see feet.ts). */
export function enliven({ joints, heading, hands, still, stands, hips, seed, strength }: Living): number[] {
	const frames = heading.length, on = weight(frames, seed), more = (joint: keyof Angles, axis: 0 | 1 | 2, by: (i: number) => number) => { const values = joints[joint][axis]; for (let i = 0; i < frames; i++) values[i] += strength * by(i); };
	// The body answers to where the hands go, a moment before they do.
	const off = (side: "R" | "L", axis: 0 | 1 | 2) => { const values = hands[side].map((hand) => hand[axis]), rest = middleOf(values); return values.map((value, i) => limit(value - rest, 0.25) * still[i]); };
	const [rx, ry, rz, lx, ly, lz] = [off("R", 0), off("R", 1), off("R", 2), off("L", 0), off("L", 1), off("L", 2)], first = [2.2, 0.44, 5] as const, hipsFirst = [1.7, 0.5, 7] as const;
	const turns = rz.map((_, i) => limit(42 * (rz[i] - lz[i]), 8)), leans = rz.map((_, i) => limit(20 * (rz[i] + lz[i]) - 9 * (ry[i] + ly[i]), 6)), tilts = rz.map((_, i) => limit(-16 * (ry[i] - ly[i]) - 10 * (rx[i] + lx[i]), 6));
	const turn = spring(turns, first), lean = spring(leans, first), tilt = spring(tilts, first), hipTurn = spring(turns, hipsFirst), hipTilt = spring(tilts, hipsFirst);
	/** Whoever sits only shifts a little, and whoever walks has no time for it. */
	const shift = on.map((value, i) => value * still[i] * (0.4 + 0.6 * stands[i])), time = (i: number) => i / RATE;

	more("body", 1, (i) => 2.1 * shift[i] + 0.55 * hipTurn[i]);
	more("body", 2, (i) => 2.7 * shift[i] * stands[i] + 0.55 * hipTilt[i]);
	more("chest", 0, (i) => 1.6 * lean[i] + 1.3 * drift(time(i), 0.55, seed));
	more("chest", 1, (i) => turn[i] + 1.8 * drift(time(i), 0.47, seed + 3));
	more("chest", 2, (i) => tilt[i] - 5.2 * shift[i]);
	more("head", 0, (i) => -0.9 * lean[i] + 1.4 * drift(time(i), 0.9, seed + 5));
	more("head", 1, (i) => -turn[i] + 1.9 * drift(time(i), 0.42, seed + 8));
	more("head", 2, (i) => -0.7 * tilt[i] + 3 * shift[i] + 1.3 * drift(time(i), 0.6, seed + 9));

	// Arms hang on to where the body was.
	const sum = (axis: 0 | 1 | 2) => joints.chest[axis].map((value, i) => value + joints.body[axis][i] + (axis === 1 ? heading[i] : 0));
	const behind = (values: number[], most: number) => spring(values, [1.75, 0.36, 0]).map((value, i) => limit(value - values[i], most));
	const pitch = behind(sum(0), 13), swing = behind(sum(1), 45), roll = behind(sum(2), 13);
	for (const [side, sign] of [["R", -1], ["L", 1]] as const) {
		// Only an arm that hangs: one that holds a pose is at work.
		const hangs = spring(joints[`fore${side}`][0].map((value, i) => (value > -34 && Math.abs(joints[`arm${side}`][0][i]) < 24 && Math.abs(joints[`arm${side}`][2][i]) < 24 ? still[i] : 0)), [2, 1, 3]), idle = fidgets(frames, seed + 2.3 * sign);
		more(`fore${side}`, 0, (i) => -(7 + 24 * idle[i]) * hangs[i]);
		more(`arm${side}`, 0, (i) => -8 * idle[i] * hangs[i]);
		more(`arm${side}`, 1, (i) => sign * -10 * idle[i] * hangs[i]);
		more(`arm${side}`, 0, (i) => 0.85 * pitch[i] + sign * 0.24 * swing[i] + 2.6 * drift(time(i), 0.5, seed + sign));
		more(`arm${side}`, 2, (i) => 0.85 * roll[i] + sign * 1.9 * (1 + drift(time(i), 0.43, seed + 2 * sign)));
		more(`fore${side}`, 0, (i) => -3.5 * (1 + drift(time(i), 0.58, seed + 4 * sign)) - Math.abs(0.12 * swing[i]));
	}

	// The hips go over the leg that carries; the other knee is loose.
	const side = shift.map((value, i) => 0.032 * strength * value * stands[i] * (hips / 0.75));
	for (const leg of ["R", "L"] as const) {
		const loose = (i: number) => Math.max(0, leg === "R" ? shift[i] : -shift[i]) * stands[i];
		more(`leg${leg}`, 0, (i) => -5 * loose(i));
		more(`shin${leg}`, 0, (i) => 11 * loose(i));
	}
	return side;
}

/** A head goes round in a bow, not on a level: how far it dips on each frame (degrees). And when it turns so quickly that the eyes close. */
export function dips(turns: readonly number[]): { dip: number[]; quick: number[] } {
	const speed = turns.map((value, i) => (i ? Math.abs(value - turns[i - 1]) * RATE : 0));
	return { dip: smooth(speed.map((value) => Math.min(7, value * 0.04)), 3), quick: speed.flatMap((value, i) => (value > 150 && value >= speed[i - 1] && value > (speed[i + 1] ?? 0) ? [i / RATE] : [])) };
}

/** When the eyes close: at uneven times, at times twice, and as the head turns quickly. */
export function blinks(length: number, seed: number, quick: readonly number[] = []): number[] {
	const random = randomOf(seed + 0.25), times = quick.map((time) => time - 0.05);
	for (let time = 0.5 + 1.4 * random(); time < length; time += 1.5 + 2.3 * random()) { times.push(time); if (random() < 0.18) times.push(time + 0.24); }
	return times.filter((time) => time >= 0 && time < length - 0.12).sort((a, b) => a - b).filter((time, i, list) => i === 0 || time - list[i - 1] > 0.2);
}
