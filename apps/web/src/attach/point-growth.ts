// A clip on a point of a video can go along with more than the point's place: with how large the thing there
// gets, and how far it turns. Both are counted from the moment the point was picked (pure).
import { getChannel, resolveAnimationPathValueAtTime } from "@/animation";
import type { ElementAnimations, ScalarAnimationKey } from "@/animation/types";
import { generateUUID } from "@/utils/id";
import type { Attachment } from "./follow";

type Point = { x: number; y: number };
/** How many times as large as at the pick, and how many degrees further round (clockwise on the canvas). */
export interface Grown { scale: number; turn: number }
export const SAME: Grown = { scale: 1, turn: 0 };

/** The settings whose keyframes are the thing's size and turn, for a clip that goes along with those. */
export const SIZE_PATHS = ["transform.scaleX", "transform.scaleY"] as const;
export const TURN_PATH = "transform.rotate";
type Along = Pick<Attachment, "size" | "turn">;
export const alongPaths = ({ size, turn }: Along): string[] => [...(size !== undefined ? SIZE_PATHS : []), ...(turn !== undefined ? [TURN_PATH] : [])];

/** How the thing is at a moment, as the clip's own width and turn then say. What it does not go along with counts as the same. */
export const grownOf = ({ size, turn }: Along, own: { scaleX: number; rotate: number }): Grown =>
	({ scale: size ? own.scaleX / size : 1, turn: turn !== undefined ? own.rotate - turn : 0 });

/** The same, read off its keyframes at a moment of the clip (ticks). */
export const grownAt = (link: Along, animations: ElementAnimations | undefined, localTime: number): Grown => {
	const at = (propertyPath: string, fallbackValue: number) => resolveAnimationPathValueAtTime({ animations, propertyPath, localTime, fallbackValue });
	return grownOf(link, { scaleX: at(SIZE_PATHS[0], link.size ?? 1), rotate: at(TURN_PATH, link.turn ?? 0) });
};

/** The moments of its keyframes for that (ticks of the clip): where what it goes along with bends. */
export const growthTimes = (link: Along, animations: ElementAnimations | undefined): number[] =>
	alongPaths(link).flatMap((propertyPath) => getChannel({ animations, propertyPath })?.keys.map(({ time }) => time) ?? []);

/** A distance from the point at the pick, as it is when the thing has grown and turned. */
export function grownBy({ x, y }: Point, { scale, turn }: Grown): Point {
	const [sin, cos] = [Math.sin((turn * Math.PI) / 180) * scale, Math.cos((turn * Math.PI) / 180) * scale];
	return { x: x * cos - y * sin, y: x * sin + y * cos };
}
/** The other way round: what a distance now was at the pick. */
export const ungrown = (distance: Point, { scale, turn }: Grown): Point => grownBy(distance, { scale: 1 / scale, turn: -turn });

/** A match less alike than this says where the point is, but not well how large it is. */
const CLEAR = 0.8;
/** So many frames on each side make a measured size and turn steady. */
const AROUND = 6;

/**
 * The measured sizes and turns (degrees) without their trembling and their odd ones out: at each frame, the line
 * through those around it. Where nothing was measured, as it was last.
 */
export function steadyGrowth(measured: readonly (Grown & { lost: boolean; score?: number })[]): Grown[] {
	const clear = measured.map(({ lost, score }) => !lost && (score ?? 1) >= CLEAR);
	const usable = clear.some(Boolean) ? clear : measured.map(({ lost }) => !lost);
	const middle = (values: number[]) => { values.sort((one, other) => one - other); return (values[(values.length - 1) >> 1] + values[values.length >> 1]) / 2; };
	const near = (i: number, reach: number) => Array.from({ length: 2 * reach + 1 }, (_, n) => i + n - reach).filter((n) => usable[n]);
	const calm = (of: (grown: Grown) => number) => {
		const values = measured.map(of);
		// The middle one of those around it, each brought to this frame by the middle of their slopes: an odd one counts for nothing, also at an end.
		const plain = values.map((_, i) => {
			if (!usable[i]) return 0;
			const around = near(i, 3);
			const slopes = around.flatMap((to, n) => around.slice(0, n).map((from) => (values[to] - values[from]) / (to - from)));
			const slope = slopes.length > 0 ? middle(slopes) : 0;
			return middle(around.map((n) => values[n] - slope * (n - i)));
		});
		return (i: number): number | undefined => {
			let sum = 0, at = 0, value = 0, squares = 0, cross = 0;
			const around = near(i, AROUND);
			if (around.length === 0) return undefined;
			const weight = (n: number) => 1 - Math.abs(n - i) / (AROUND + 1);
			for (const n of around) { sum += weight(n); at += weight(n) * (n - i); value += weight(n) * plain[n]; }
			at /= sum; value /= sum;
			for (const n of around) { squares += weight(n) * (n - i - at) ** 2; cross += weight(n) * (n - i - at) * (plain[n] - value); }
			return value - (squares > 1e-9 ? (cross / squares) * at : 0);
		};
	};
	// A size doubles as it halves: it is made steady as how often it doubled.
	const [size, turn] = [calm(({ scale }) => Math.log(scale)), calm(({ turn }) => turn)];
	let last: Grown | undefined;
	const steady = measured.map((_, i) => {
		const [grown, turned] = [size(i), turn(i)];
		return grown === undefined || turned === undefined ? last : (last = { scale: Math.exp(grown), turn: turned });
	});
	const first = steady.find((grown) => grown !== undefined) ?? SAME;
	return steady.map((grown) => grown ?? first);
}

/** Keyframes with each value times `by`, and `plus` more. */
export const keysTimes = (keys: readonly ScalarAnimationKey[], by: number, plus = 0, steps = 100): ScalarAnimationKey[] => keys.map((key) => ({
	...key, id: generateUUID(), value: Math.round((key.value * by + plus) * steps) / steps + 0,
	...(key.leftHandle && { leftHandle: { ...key.leftHandle, dv: key.leftHandle.dv * by } }),
	...(key.rightHandle && { rightHandle: { ...key.rightHandle, dv: key.rightHandle.dv * by } }),
}));
