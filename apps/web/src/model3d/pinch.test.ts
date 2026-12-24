import { expect, test } from "bun:test";
import { add, minus, size, turned, turnOf, type Vec3 } from "@/agent/acting/rig";
import { inHand } from "./blocky-props";
import { pinchAround, pinchOf } from "./pinch";

/** A short, thick hand: its thumb to the front, and its index in two pieces. */
const INDEX: Vec3[] = [[0, -0.12, 0.07], [0, -0.2, 0.07]], THUMB: Vec3[] = [[0.015, -0.05, 0.075], [0.026, -0.08, 0.125]], THICK = 0.035;
const pinch = pinchOf(INDEX, THUMB, THICK)!;

test("thumb and finger meet on both sides of something thin, which goes on past the palm's side (L048)", () => {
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
	expect([at[0] - near > 0.02, at[0] - near < 0.06, Math.abs(at[1] - held.at[1]) < 0.004]).toEqual([true, true, true]);
	// Its middle is above them, so that what is written on it is seen, and they still have it well above its lower edge (L048).
	const above = held.at[2] - at[2];
	expect([above > 0.02, above < 0.106 / 2 - 0.02]).toEqual([true, true]);
	expect(inHand(card, { hand: 0.27, fingers: true }).at).not.toEqual(held.at);
});

test("around something thicker they stay as far apart as it is thick, and hold it further in", () => {
	const deep = 0.05, wider = pinchAround(pinch, deep), [root, joint] = THUMB, tip = add(root, turned(turnOf(...wider.thumb), minus(add(joint, minus(joint, root), 0.9), root)));
	expect(Math.hypot(tip[0] - wider.at[0], tip[1] - wider.at[1] - THICK - deep / 2)).toBeLessThan(0.025);
	expect(pinchAround(pinch, 0)).toBe(pinch);
	// Asked for on every frame: worked out once for a hand and a thickness.
	expect(pinchAround(pinch, deep)).toBe(wider);
	expect(pinchAround(pinch, deep / 2)).not.toBe(wider);
	const held = (depth: number) => { const at = inHand({ from: [-0.15, -depth / 2, 0], to: [0.15, depth / 2, 0.2], pinch: true }, { hand: 0.27, fingers: true, pinch }).at[0] - 0.15; return pinchAround(pinch, depth).at[0] - at; };
	expect(held(0.05)).toBeGreaterThan(held(0.005) + 0.02);
});

test("the end of the thumb lies on what is held, by its skin, also on something thick", () => {
	const [base, joint] = THUMB, way = minus(joint, base), skin = [0.4, 0.8, 1.2, 1.6, 2, 2.1].flatMap((far) => [[0, 0], [0.03, 0], [-0.03, 0], [0, 0.03], [0, -0.03]].map(([x, y]) => add(add(base, way, far), [x, y, 0] as Vec3)));
	for (const deep of [0, 0.02, 0.05]) {
		const { at, thumb } = pinchOf(INDEX, THUMB, THICK, deep, { skin })!, turn = turnOf(...thumb), lies = skin.map((point) => add(base, turned(turn, minus(point, base)))), top = at[1] + deep / 2, end = lies.slice(-10);
		expect(Math.min(...lies.slice(5).filter(([x]) => x > 0).map(([, y]) => y))).toBeGreaterThan(top - 0.004);
		expect(Math.min(...end.map(([, y]) => y))).toBeLessThan(top + 0.01);
	}
});

test("a hand without a thumb, or with a finger in one piece, does not pinch", () => {
	expect([pinchOf(INDEX, [], THICK), pinchOf(INDEX.slice(1), THUMB, THICK)]).toEqual([undefined, undefined]);
});
