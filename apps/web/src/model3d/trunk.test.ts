import { expect, test } from "bun:test";
import { add, elbowOut, LEVEL, size, minus, swingCost, swung, turned, turnOf, type Rig, type Vec3 } from "@/agent/acting/rig";
import { depthIn, grownTrunk, trunkOf } from "./trunk";

/** A round belly, 0.35 to the sides and 0.3 deep, and arms 0.05 thick. */
const belly: Vec3[] = Array.from({ length: 400 }, (_, i) => { const angle = i * 0.7; return [0.35 * Math.cos(angle), -0.45 + (i % 20) * 0.036, 0.3 * Math.sin(angle)]; });
const arm: Vec3[] = Array.from({ length: 40 }, (_, i) => [0.05 * Math.cos(i), -i * 0.005, 0.05 * Math.sin(i)]);
const trunk = trunkOf(belly, arm, [-0.42, 0.24, 0])!;
const rig: Rig = { joints: { ArmR: { at: [-0.42, 0.24, 0] }, ForearmR: { on: "ArmR", at: [0, -0.34, 0] }, HandR: { on: "ForearmR", at: [0, -0.34, 0] } }, hand: 0.2, trunk };

test("a body is known by its belts: what is in it, what is beside it, and at any size", () => {
	expect(trunk.arm).toBeCloseTo(0.05, 2);
	expect(depthIn(trunk, [0, 0, 0])).toBeGreaterThan(0.25);
	expect(depthIn(trunk, [0.4, 0, 0])).toBeLessThan(0);
	expect(depthIn(trunk, [0.4, 0, 0], 0.1)).toBeGreaterThan(0);
	expect(depthIn(trunk, [0, -0.8, 0])).toBeLessThan(0);
	expect(depthIn(grownTrunk(trunk, 2), [0.6, 0, 0])).toBeCloseTo(2 * depthIn(trunk, [0.3, 0, 0]), 5);
	expect(trunkOf(belly.slice(0, 5), arm, [-0.42, 0.24, 0])).toBeUndefined();
});

test("an elbow swings out of the body just as far as it takes, and the wrist stays", () => {
	const upper = turnOf(-20, 0, 50), fore = turnOf(-70, 0, 0), at = rig.joints.ArmR!.at, elbow = (turn: typeof upper) => add(at, turned(turn, [0, -0.34, 0])), wrist = (turn: typeof upper) => add(elbow(turn), turned(turn, turned(fore, [0, -0.34, 0])));
	expect(depthIn(trunk, elbow(upper))).toBeGreaterThan(0.05);
	const ways = [...elbowOut(rig, "R", at, upper, fore)], out = swung(rig, "R", upper, fore, ways.sort((a, b) => swingCost(a) - swingCost(b))[0].angle);
	expect(ways[0].left).toBe(0);
	expect(depthIn(trunk, elbow(out))).toBeLessThan(0.03);
	expect(size(minus(wrist(out), wrist(upper)))).toBeLessThan(1e-6);
	// One that is out already stays where it is, and so does that of somebody whose body is not known.
	expect(elbowOut(rig, "R", at, turnOf(0, 0, -40), LEVEL).map(swingCost)).toEqual([0, 0]);
	expect(elbowOut({ ...rig, trunk: undefined }, "R", at, upper, fore).map(swingCost)).toEqual([0, 0]);
});
