import { expect, test } from "bun:test";
import { Body, SIT } from "./body";
import { type Legs, legsOf, solveLeg } from "./feet";
import { add, minus, size, turned, turnOf, type Vec3 } from "./rig";

/** A character whose legs are half as long. */
const SHORT: Legs = { R: { hip: [-0.12, 0.42, 0], upper: 0.2, lower: 0.22 }, L: { hip: [0.12, 0.42, 0], upper: 0.2, lower: 0.22 } };
const RATE = 30;
/** Where the soles are on every frame, from what was written: the place of the clip, its turn and the turns of the legs. */
function soles(legs: Legs, act: (body: Body) => void, start = { x: 0, z: 0, turned: 0 }, pose = {}) {
	const body = new Body(4, start, pose, 1, { legs });
	act(body);
	const { joints, heading, up, x, z } = (body as unknown as { moves(): { joints: Record<string, number[][]>; heading: number[]; up: number[]; x: number[]; z: number[] } }).moves();
	const at = (side: "R" | "L") => heading.map((way, i): Vec3 => {
		const { hip, upper, lower } = legs[side], [a, b, c] = joints[`leg${side}`].map((values) => values[i]);
		const below = add([0, -upper, 0], turned(turnOf(joints[`shin${side}`][0][i], 0, 0), [0, -lower, 0]));
		return add([x[i], up[i], z[i]], turned(turnOf(0, way, 0), add(hip, turned(turnOf(a, b, c), below))));
	});
	return { R: at("R"), L: at("L"), joints, x, up };
}
/** How far a sole goes over the floor from one frame to the next while it is on it, at most. */
const slides = (sole: Vec3[]) => Math.max(...sole.slice(1).map((at, i) => (Math.max(at[1], sole[i][1]) < 0.012 ? Math.hypot(at[0] - sole[i][0], at[2] - sole[i][2]) : 0)));
const steps = (sole: Vec3[]) => sole.filter((at, i) => i > 0 && at[1] > 0.03 && sole[i - 1][1] <= 0.03).length;

for (const [name, legs] of [["blocky", legsOf()], ["short", SHORT]] as const) {
	test(`a foot stays where it stands while the body goes by: ${name} legs`, () => {
		for (const [act, few] of [
			[(body: Body) => body.go(0.4, 2.6, 2, 0.3, false), 2],
			[(body: Body) => body.go(0.4, 1.9, 3, 0.3, true), 2],
			// One small step nearer.
			[(body: Body) => body.go(0.5, 1.1, 0.35, 0.1, false), 1],
			[(body: Body) => body.turn(1, 90), 1],
		] as const) {
			const { R, L } = soles(legs, act);
			for (const sole of [R, L]) {
				expect(slides(sole)).toBeLessThan(0.03);
				expect(steps(sole)).toBeGreaterThanOrEqual(few);
				expect(Math.min(...sole.map(([, y]) => y))).toBeGreaterThan(-0.02);
			}
			// Never both in the air, but for a run.
			expect(R.every(([, y], i) => Math.min(y, L[i][1]) < 0.05)).toBe(true);
		}
	});
}

test("it gets there, with both feet under it", () => {
	const { R, L, x } = soles(legsOf(), (body) => body.go(0.4, 2.2, 2, 0, false));
	expect(x.at(-1)).toBeCloseTo(2, 1);
	expect(Math.abs((R.at(-1)![0] + L.at(-1)![0]) / 2 - 2)).toBeLessThan(0.12);
});

test("who stands does not step, and who sits has the legs of the pose", () => {
	const still = soles(legsOf(), () => {});
	expect(steps(still.R) + steps(still.L)).toBe(0);
	const { joints } = soles(legsOf(), () => {}, undefined, SIT);
	expect(joints.legR[0].at(-1)).toBeLessThan(-60);
});

test("a leg turns so that the sole is where it should be, the knee to the front", () => {
	const leg = legsOf().R;
	for (const goal of [[0, -0.7, 0.1], [0.1, -0.6, -0.3], [-0.05, -0.5, 0.4]] as Vec3[]) {
		const { thigh, knee } = solveLeg(leg, goal, 0), turn = turnOf(...thigh), low = turned(turn, [0, -leg.upper, 0]);
		expect(size(minus(add(low, turned(turn, turned(turnOf(knee, 0, 0), [0, -leg.lower, 0]))), goal))).toBeLessThan(0.002);
		// In front of the straight line from the hip to the sole.
		expect(low[2] - goal[2] * (low[1] / goal[1])).toBeGreaterThan(0);
	}
	// Too far: it is straight that way, and nothing breaks.
	expect(solveLeg(leg, [0, -2, 0], 0).knee).toBeLessThan(6);
});

test("in a skirt the legs part little and the steps are more and lower", () => {
	const walk = (skirt?: true) => soles({ ...legsOf(), ...(skirt && { skirt }) }, (body) => body.go(0.4, 2.6, 1.6, 0, false), { x: 0, z: 0, turned: 90 }), [free, dressed] = [walk(), walk(true)];
	const apart = ({ R, L }: typeof free) => Math.max(...R.map(([x], i) => Math.abs(x - L[i][0]))), high = ({ R, L }: typeof free) => Math.max(...[...R, ...L].map(([, y]) => y));
	expect(apart(dressed)).toBeLessThan(apart(free) * 0.75);
	expect(high(dressed)).toBeLessThan(high(free));
	expect(steps(dressed.R) + steps(dressed.L)).toBeGreaterThan(steps(free.R) + steps(free.L));
	expect(dressed.x.at(-1)).toBeCloseTo(1.6, 1);
	expect(Math.max(slides(dressed.R), slides(dressed.L))).toBeLessThan(0.03);
});
