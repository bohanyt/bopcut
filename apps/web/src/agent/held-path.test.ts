import { expect, test } from "bun:test";
import { heldAt, heldSeconds, lensOf } from "@/rendering/held";
import { type Field, HELD_RATE, heldOfSteps, middleOf, readMotions, type Step, stepOf, stepsOf } from "./held-path";

const [WIDTH, HEIGHT, FPS] = [1280, 720, 30];
/** The places of the fields of a made-up frame: a grid over the picture, as vid.stab lays them. */
const grid: { x: number; y: number }[] = [];
for (let y = 60; y < HEIGHT; y += 100) for (let x = 60; x < WIDTH; x += 100) grid.push({ x, y });
const middle = { x: 660, y: 360 };

/** The fields of a frame whose camera moved by `step` from the frame before, in whole pixels as vid.stab writes them; `strays` of them are on something that moves on its own. */
function fieldsOf({ x, y, roll, near }: Step, strays = 0): Field[] {
	const size = Math.exp(-near), [a, b] = [size * Math.cos(roll) - 1, size * Math.sin(roll)];
	return grid.map((at, i) => {
		const [qx, qy] = [at.x - middle.x, at.y - middle.y];
		return i < strays ? { ...at, dx: 23, dy: -31 } : { ...at, dx: Math.round(a * qx - b * qy + x), dy: Math.round(b * qx + a * qy + y) };
	});
}
/** A motions file as vid.stab writes it in text. */
const fileOf = (frames: Field[][]) => `VID.STAB 1\n#      accuracy = 15\n#     shakiness = 10\n${frames.map((fields, i) => `Frame ${i + 1} (List ${fields.length} [${fields.map(({ x, y, dx, dy }) => `(LM ${dx} ${dy} ${x} ${y} 32 0.61 0.02)`).join(",")}])`).join("\n")}\n`;

test("vid.stab's motions file is read frame by frame, and its binary form says what it is", () => {
	const frames = readMotions(fileOf([[], fieldsOf({ x: 4, y: -2, roll: 0, near: 0 }).slice(0, 3)]));
	expect(frames).toEqual([[], [{ x: 60, y: 60, dx: 4, dy: -2 }, { x: 160, y: 60, dx: 4, dy: -2 }, { x: 260, y: 60, dx: 4, dy: -2 }]]);
	expect(middleOf([grid.map((at) => ({ ...at, dx: 0, dy: 0 }))])).toEqual(middle);
	expect(() => readMotions("TRF1\u0000\u0001")).toThrow("The motions were written in vid.stab's binary form.");
	expect(() => readMotions("ftypisom")).toThrow("This is no vid.stab motions file.");
});

test("a frame's shift, turn and scale are found from its fields, also with some of them on somebody who walks through", () => {
	for (const strays of [0, 12]) {
		// 7 pixels right and 3 up, a third of a degree clockwise, half a percent nearer.
		const step = stepOf(fieldsOf({ x: 7, y: -3, roll: 0.006, near: 0.005 }, strays), middle);
		expect(step.x).toBeCloseTo(7, 0);
		expect(step.y).toBeCloseTo(-3, 0);
		expect(Math.abs(step.x - 7)).toBeLessThan(0.15);
		expect(Math.abs(step.roll - 0.006)).toBeLessThan(0.0006);
		expect(Math.abs(step.near - 0.005)).toBeLessThan(0.0006);
	}
	// Each sign on its own: to the right and down are positive shifts, clockwise a positive roll, nearer a positive near.
	expect(stepOf(fieldsOf({ x: 5, y: 0, roll: 0, near: 0 }), middle)).toEqual({ x: 5, y: 0, roll: 0, near: -0 });
	expect(stepOf(fieldsOf({ x: 0, y: 0, roll: 0.01, near: 0 }), middle).roll).toBeGreaterThan(0.009);
	expect(stepOf(fieldsOf({ x: 0, y: 0, roll: 0, near: 0.02 }), middle).near).toBeGreaterThan(0.018);
	// Too few fields say nothing.
	expect(stepOf(fieldsOf({ x: 5, y: 0, roll: 0, near: 0 }).slice(0, 2), middle)).toEqual({ x: 0, y: 0, roll: 0, near: 0 });
});

test("a frame without fields moves as the frames around it do", () => {
	const moving = (x: number) => fieldsOf({ x, y: 0, roll: 0, near: 0 });
	const steps = stepsOf([[], moving(4), [], [], moving(10), moving(10), []], middle);
	expect(steps.map(({ x }) => Math.round(x * 100) / 100)).toEqual([0, 4, 6, 8, 10, 10, 0]);
});

/** A made-up video: 8 seconds of a camera that pans to the right all the time, shakes in a known way, and is turned and pushed a little. */
const SECONDS = 8, lens = lensOf(WIDTH, HEIGHT), radians = Math.PI / 180;
const shake = (t: number) => ({ turn: 0.9 * Math.sin(2 * Math.PI * 1.7 * t) + 0.4 * Math.sin(2 * Math.PI * 3.1 * t + 1), up: 0.7 * Math.sin(2 * Math.PI * 2.3 * t + 2), roll: 0.8 * Math.sin(2 * Math.PI * 1.3 * t + 0.5), near: 0.02 * Math.sin(2 * Math.PI * 1.1 * t + 4) });
/** Where the camera looks at a second, in pixels and radians: the pan of 150 pixels a second, and the shake. */
const pathAt = (t: number) => ({ x: 150 * t + lens * Math.tan(shake(t).turn * radians), y: -lens * Math.tan(shake(t).up * radians), roll: shake(t).roll * radians, near: shake(t).near });
const video = Array.from({ length: SECONDS * FPS }, (_, i) => {
	if (i === 0) return [];
	const [now, before] = [pathAt(i / FPS), pathAt((i - 1) / FPS)];
	// Every 50th frame vid.stab finds nothing, and a few fields are on somebody who walks through.
	return i % 50 === 49 ? [] : fieldsOf({ x: now.x - before.x, y: now.y - before.y, roll: now.roll - before.roll, near: now.near - before.near }, 6);
});

test("the shake of a made-up video with a known movement is what the curve holds: the pan is gone, the end meets the start", () => {
	const curve = heldOfSteps(stepsOf(readMotions(fileOf(video))), { fps: FPS, width: WIDTH, height: HEIGHT });
	expect(curve.rate).toBe(HELD_RATE);
	// Half a second of its 8 is the fade of the end into the start.
	expect(heldSeconds(curve)).toBe(7.5);
	expect(curve.values.length).toBe(150 * 4);
	const held = { move: curve, strength: 1, smooth: 0, start: 0, on: "camera" as const };
	// Away from its two ends, where the fade and the short average are: the known shake, within a tenth of a degree and a little more for the roll and nearer, which few pixels say.
	const off = { turn: 0, up: 0, roll: 0, near: 0 };
	for (let t = 1.5; t <= 6.5; t += 0.05) {
		const [got, want] = [heldAt(held, t), shake(t)];
		for (const part of ["turn", "up", "roll", "near"] as const) off[part] = Math.max(off[part], Math.abs(got[part] - want[part]));
	}
	expect(off.turn).toBeLessThan(0.15);
	expect(off.up).toBeLessThan(0.15);
	expect(off.roll).toBeLessThan(0.25);
	expect(off.near).toBeLessThan(0.008);
	// The pan of 150 pixels a second (about 7 degrees a second) is not in it: it never turns further than the shake does.
	const far = Math.max(...Array.from({ length: 150 }, (_, i) => Math.abs(heldAt(held, i / 20).turn)));
	expect(far).toBeLessThan(1.6);
	// It comes round: the same a loop later, and no step at the seam larger than the largest elsewhere.
	expect(heldAt(held, 7.5 + 2.2)).toEqual(heldAt(held, 2.2));
	const step = (t: number) => Math.abs(heldAt(held, t + 1 / 60).turn - heldAt(held, t).turn);
	expect(Math.max(step(7.45), step(7.48), step(7.5))).toBeLessThanOrEqual(Math.max(...Array.from({ length: 440 }, (_, i) => step(i / 60))));
});

test("a video too short for a loop still gives a curve, and one with no movement a still one", () => {
	const still = heldOfSteps(stepsOf(Array.from({ length: 45 }, (_, i) => (i ? fieldsOf({ x: 0, y: 0, roll: 0, near: 0 }) : [])), middle), { fps: FPS, width: WIDTH, height: HEIGHT });
	expect(heldSeconds(still)).toBeCloseTo(1.15, 9);
	expect([...still.values].every((value) => value === 0)).toBe(true);
});
