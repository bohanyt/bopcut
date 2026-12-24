import { expect, test } from "bun:test";
import { add, minus, size, turned, turnOf, type Vec3 } from "@/agent/acting/rig";
import { inHand } from "./blocky-props";
import { pinchOf } from "./pinch";

/** A short, thick hand: its thumb to the front, and its index in two pieces. */
const INDEX: Vec3[] = [[0, -0.12, 0.07], [0, -0.2, 0.07]], THUMB: Vec3[] = [[0.015, -0.05, 0.075], [0.026, -0.08, 0.125]], THICK = 0.035;
const pinch = pinchOf(INDEX, THUMB, THICK)!;

test("thumb and finger meet on both sides of something thin, which goes on past the palm's side", () => {
	const { at, bend, ends, thumb } = pinch;
	expect([bend > 40, bend < 81, bend * (1 + 1.08 * ends)]).toEqual([true, true, expect.closeTo(102, 0)]);
	// The end of the thumb, turned at its base, is a thumb's thickness from the spot, on the wrist's side of it.
	const [root, joint] = THUMB, tip = add(root, turned(turnOf(...thumb), minus(add(joint, minus(joint, root), 0.9), root)));
	expect(Math.hypot(tip[0] - at[0], tip[1] - at[1] - THICK)).toBeLessThan(0.02);
	// The finger lies across, just below it.
	const middle = add(INDEX[0], turned(turnOf(0, 0, bend), minus(INDEX[1], INDEX[0])));
	expect([at[0] > middle[0], at[1] - middle[1] > 0.02, at[1] - middle[1] < 0.06]).toEqual([true, true, true]);
	const card = { from: [-0.085, -0.137, -0.02] as Vec3, to: [0.085, -0.131, 0.086] as Vec3, pinch: true }, held = inHand(card, { hand: 0.27, fingers: true, pinch });
	// Both stay on its near end, and most of it is seen.
	const near = held.at[0] - 0.085;
	expect([at[0] - near > 0.02, at[0] - near < 0.06, size(minus([at[1], at[2], 0], [held.at[1], held.at[2], 0]))]).toEqual([true, true, 0]);
	expect(inHand(card, { hand: 0.27, fingers: true }).at).not.toEqual(held.at);
});

test("a hand without a thumb, or with a finger in one piece, does not pinch", () => {
	expect([pinchOf(INDEX, [], THICK), pinchOf(INDEX.slice(1), THUMB, THICK)]).toEqual([undefined, undefined]);
});
