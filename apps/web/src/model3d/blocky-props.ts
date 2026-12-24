// Things a blocky character can hold, as boxes in the space of the right wrist (skin pixels: x to the character's
// left, y up along the hanging arm, z forward). With the forearm raised, z points up and -y away from the character.
import { COLORS, readColor } from "./colors";
import { type Pinch, pinchAround } from "./pinch";
import type { Rgb } from "./skin-face";

type PropBox = { from: [number, number, number]; to: [number, number, number]; color: Rgb };
const box = (from: PropBox["from"], to: PropBox["to"], color: string): PropBox => ({ from, to, color: readColor(color)! });

const BOXES = {
	Phone: [box([-1.6, -3, -1], [1.6, -2.1, 5], COLORS.black), box([-1.3, -3.1, -0.4], [1.3, -3, 4.6], "#8fd0ff")],
	Mic: [box([-0.6, -1.8, -2.5], [0.6, -0.6, 4], "#26262b"), box([-1.2, -2.4, 4], [1.2, 0, 6.6], "#8d9199"), box([-0.7, -1.9, 3.2], [0.7, -0.5, 4], "#d8b04a")],
	Book: [box([-3, -3.4, -1], [3, -3, 7], "#7a2f38"), box([-3, -2, -1], [3, -1.6, 7], "#7a2f38"), box([-2.7, -3, -0.7], [2.7, -2, 6.7], COLORS.white)],
	Paper: [box([-3.4, -2.6, -1], [3.4, -2.3, 8], COLORS.white), ...[1, 2.5, 4, 5.5].map((z) => box([-2.4, -2.7, z], [2.4, -2.6, z + 0.5], "#9aa0aa"))],
	Cup: [box([-1.5, -3.2, 0], [1.5, -0.2, 3.6], "#e9e4da"), box([-1.1, -2.8, 3.6], [1.1, -0.6, 3.7], "#5a3620")],
	Sword: [box([-0.5, -1.6, -2.5], [0.5, -0.6, 2], "#5c3a20"), box([-2.2, -1.7, 2], [2.2, -0.5, 3], "#3a3a44"), box([-0.9, -1.4, 3], [0.9, -0.8, 17], "#cfd8e2")],
	Shovel: [box([-0.5, -1.6, -8], [0.5, -0.6, 10], "#7b5130"), box([-1.8, -1.8, 10], [1.8, -0.4, 15], "#9aa3ad")],
} as const satisfies Record<string, PropBox[]>;

export type PropName = keyof typeof BOXES;
export const PROPS = Object.keys(BOXES) as PropName[];
/** The space a thing takes, in units, seen from the wrist. */
export type Space = { from: [number, number, number]; to: [number, number, number]; /** How thick it is where the hand closes around it, when that is not its whole width. */ thick?: number; /** Held by its lower edge: something small still comes out over the hand. */ edge?: boolean; /** Held by its side, between thumb and fingers, where a hand has them. */ pinch?: boolean; /** Handed over lying level. */ level?: boolean };
export function propSpace(name: PropName): Space {
	const boxes: readonly PropBox[] = BOXES[name], end = (side: "from" | "to", pick: (...values: number[]) => number) => [0, 1, 2].map((axis) => pick(...boxes.map((each) => each[side][axis])) / 16) as [number, number, number];
	return { from: end("from", Math.min), to: end("to", Math.max) };
}
/**
 * Where a thing hangs in a hand: `at` from the wrist, turning about it, `shift` what is drawn there. At the end of a
 * blocky fist; in a hand with fingers, something flat has its edge in them and anything else lies in the palm.
 */
export function inHand({ from, to, thick = to[0] - from[0], edge, pinch }: Space, { hand, fingers, pinch: thin }: { /** How long the hand is, in units. */ hand: number; fingers?: boolean; pinch?: Pinch }): { at: [number, number, number]; shift: [number, number, number] } {
	if (!fingers) return { at: [0, 0, 0], shift: [0, 0, 0] };
	const middle = [0, 1, 2].map((axis) => (from[axis] + to[axis]) / 2), wide = to[0] - from[0];
	// From between thumb and fingers it goes on past the palm's side, and nearly all of it is seen.
	if (pinch && thin) {
		const deep = to[1] - from[1], { at, of } = pinchAround(thin, deep);
		// Something thick is held further in, or the thumb would be behind it, but not in the palm.
		return { at: [at[0] + wide / 2 - Math.min(0.25 * wide, 0.16 * hand + 0.7 * deep, Math.max(0.02, at[0] - (of?.palm ?? 0))), at[1], at[2]], shift: [-middle[0], -middle[1], -middle[2]] };
	}
	return { at: [0.12 * hand + thick / 2, -0.52 * hand, 0], shift: [-middle[0], -middle[1], edge ? Math.max(0, 0.4 * hand + 0.5 * (to[2] - from[2]) - to[2]) : 0] };
}
export const propBoxes = (name: PropName): readonly PropBox[] => BOXES[name];
