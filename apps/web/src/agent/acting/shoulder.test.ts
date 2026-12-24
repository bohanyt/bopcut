import { expect, test } from "bun:test";
import type { AgentKeyframe } from "../elements";
import { Body, type Pose } from "./body";
import { add, BLOCKY_RIG, minus, size, turned, twistOf, turnOf, type Rig, type Vec3 } from "./rig";

/** The same body, its arms on collarbones that begin near the middle of the chest. */
const CHEST = BLOCKY_RIG.joints.ArmR!.on!, collar = (out: number, joint: "ArmR" | "ArmL") => [out * 0.06, BLOCKY_RIG.joints[joint]!.at[1], 0] as Vec3;
const boned: Rig = { ...BLOCKY_RIG, fingers: true, twists: ["R"], joints: { ...BLOCKY_RIG.joints, ShoulderR: { on: CHEST, at: collar(-1, "ArmR") }, ShoulderL: { on: CHEST, at: collar(1, "ArmL") }, ArmR: { on: "ShoulderR", at: minus(BLOCKY_RIG.joints.ArmR!.at, collar(-1, "ArmR")) }, ArmL: { on: "ShoulderL", at: minus(BLOCKY_RIG.joints.ArmL!.at, collar(1, "ArmL")) } } };
const plain: Rig = { ...BLOCKY_RIG, fingers: true };
const start = { x: 0, z: 0, turned: 0 }, bodyOf = (rig: Rig, pose?: Pose) => { const body = new Body(3, start, {}, 1, { rig, alive: 0 }); if (pose) body.settle(1, pose); return body; };
const most = (keys: AgentKeyframe[], path: string) => keys.filter((key) => key.path === path).map(({ value }) => Number(value)).sort((a, b) => Math.abs(b) - Math.abs(a))[0] ?? 0;
const alongArm = (body: Body, frame: number) => turned(body.placed("ArmR", frame).turn, [0, -1, 0]);

test("a collarbone goes up with a raised arm and forward with one that reaches there, and the arm goes where it did", () => {
	const hangs = bodyOf(boned).keyframes(100);
	expect(hangs.filter(({ path }) => path.includes("Shoulder"))).toEqual([]);
	expect(hangs.filter(({ path }) => path.includes("Arm"))).toEqual(bodyOf(plain).keyframes(100).filter(({ path }) => path.includes("Arm")));
	const pose: Pose = { armR: [-150, 0, -10], armL: [-90, 0, 0] }, up = bodyOf(boned, pose), without = bodyOf(plain, pose), keys = up.keyframes(100);
	// The right one goes up about minus z, the left one about z.
	expect([most(keys, "part.ShoulderR.rotationZ") < -25, most(keys, "part.ShoulderL.rotationZ") > 8, most(keys, "part.ShoulderL.rotationY") < -12]).toEqual([true, true, true]);
	without.settleAll();
	expect(size(minus(alongArm(up, 80), alongArm(without, 80)))).toBeLessThan(0.01);
	expect(up.placed("ArmR", 80).place[1]).toBeGreaterThan(without.placed("ArmR", 80).place[1] + 0.05);
});

test("a hand still gets where it is to go when its collarbone moves, without a jump", () => {
	const body = bodyOf(boned), goal: Vec3 = [-0.25, 1.75, 0.35], reach = body.reach({ side: "R", from: 0.6, to: 2.2, calm: true, goal: () => goal });
	body.settleAll();
	expect(reach.off!).toBeLessThan(0.01);
	expect(size(minus(body.placed("HandR", 60).place, goal))).toBeLessThan(0.02);
	/** The furthest an elbow goes from one frame to the next. */
	const quickest = (of: Body) => { const elbows = Array.from({ length: of.frames }, (_, i) => of.placed("ForearmR", i).place); return Math.max(...elbows.slice(1).map((place, i) => size(minus(place, elbows[i])))); };
	const without = bodyOf(plain);
	without.reach({ side: "R", from: 0.6, to: 2.2, calm: true, goal: () => goal });
	expect(quickest(body)).toBeLessThan(1.2 * quickest(without));
	expect(size(add(body.placed("ShoulderR", 60).turn.slice(0, 3) as Vec3, [1, 0, 0], -1))).toBeGreaterThan(0.1);
});

test("the skin before the wrist takes about half of the turn of a hand, also past half a turn", () => {
	const body = bodyOf(boned);
	body.wrist({ side: "R", from: 0.5, to: 2.5, way: () => ({ point: [0, -1, 0], palm: [0.05, 0, 1] }) });
	const keys = body.keyframes(100), hand = most(keys, "part.HandR.rotationY"), twist = most(keys, "part.TwistR.rotationY");
	expect(Math.abs(hand)).toBeGreaterThan(50);
	expect(twist / hand).toBeCloseTo(0.55, 1);
	expect([twistOf(turnOf(0, -170, 0), 175), twistOf(turnOf(0, 20, 0), 0)]).toEqual([expect.closeTo(190), expect.closeTo(20)]);
	expect(bodyOf(plain).keyframes(100).some(({ path }) => /Twist|Shoulder/.test(path))).toBe(false);
});
