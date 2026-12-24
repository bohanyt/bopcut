// How a hand holds something thin between its thumb and its fingers, worked out from where its finger bones are: the
// fingers bend until their ends lie across the palm's side, and the thumb turns to meet them. Seen from the wrist of a
// right hand that hangs: fingers down, palm to +x, thumb to +z.
import { add, anglesOf, minus, size, turned, turnOf, turnTo, type Vec3 } from "@/agent/acting/rig";

/** `at`: the spot between thumb and fingers, from the wrist; `bend`: of the fingers at the palm, and `ends`: how far the rest bends beside that; `thumb`: how it turns at its base. Degrees. */
export type Pinch = { at: Vec3; bend: number; ends: number; thumb: Vec3; /** The bones it was worked out from, for something thicker. */ of?: Bones };
type Bones = { finger: readonly Vec3[]; thumb: readonly Vec3[]; thick: number };

/** How far the ends of the fingers are turned, a little past straight across, and how far they bend at the palm where the thumb reaches them either way. */
const ACROSS = 102, EASY = 66;
/** The joints of a finger, from the wrist, and as much again as its last piece for its end. */
const withEnd = (joints: readonly Vec3[]): Vec3[] => { const last = joints[joints.length - 1], before = joints[joints.length - 2]; return [...joints, add(last, minus(last, before), 0.9)]; };

/** The same hand around something this thick (units). */
export const pinchAround = (pinch: Pinch, apart: number): Pinch => (pinch.of && apart > 0.002 ? pinchOf(pinch.of.finger, pinch.of.thumb, pinch.of.thick, apart) ?? pinch : pinch);

/** `finger`: the one that meets the thumb. `thick`: half of how thick a finger is; `between`: how thick what lies between them is. */
export function pinchOf(finger: readonly Vec3[], thumb: readonly Vec3[], thick: number, between = 0): Pinch | undefined {
	if (finger.length < 2 || thumb.length < 2) return undefined;
	const row = withEnd(finger), way = minus(withEnd(thumb).at(-1)!, thumb[0]), long = size(way), more = finger.length > 2 ? 1.08 + 0.7 : 1.08;
	let best: Pinch | undefined, off = Number.POSITIVE_INFINITY;
	for (let bend = 30; bend <= 80; bend += 2) {
		const ends = (ACROSS - bend) / (bend * more);
		let turn = 0, at = row[0];
		const bends = [bend, bend * 1.08 * ends, bend * 0.7 * ends];
		row.slice(1).forEach((joint, i, rest) => { turn += bends[i]; at = add(at, turned(turnOf(0, 0, turn), minus(joint, row[i])), i === rest.length - 1 ? 0.75 : 1); });
		// The side of its end that looks back at the thumb.
		const spot = add(at, turned(turnOf(0, 0, turn), [1, 0, 0]), thick), goal = minus(add(spot, [0, thick + between, 0]), thumb[0]), apart = Math.abs(size(goal) - long) / long + Math.abs(bend - EASY) / 300;
		if (apart >= off) continue;
		off = apart;
		best = { of: { finger, thumb, thick }, at: [spot[0], spot[1] + between / 2, (spot[2] + thumb[0][2]) / 2], bend, ends, thumb: anglesOf(turnTo(way, goal)).map((angle) => Math.round(angle * 10) / 10) as Vec3 };
	}
	return best;
}
