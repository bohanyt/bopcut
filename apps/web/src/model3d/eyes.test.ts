import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { followsEye } from "./eyes";
import { readOwnCharacter, type Vec3 } from "./own-character";

/** A piece of a ball that looks to the front, `far` from its middle in the first place. */
const BALL = 0.05, height = (x: number, y: number) => Math.sqrt(BALL * BALL - x * x - y * y);
function white(z = 0): Float32Array {
	const all: number[] = [], step = 0.004, corner = (i: number, j: number) => [i * step, j * step, height(i * step, j * step) + z];
	for (let i = -8; i < 8; i++) for (let j = -8; j < 8; j++) all.push(...corner(i, j), ...corner(i + 1, j), ...corner(i + 1, j + 1), ...corner(i, j), ...corner(i + 1, j + 1), ...corner(i, j + 1));
	return Float32Array.from(all);
}
/** A pupil that lies 0.001 before it, off its middle. */
const pupil = Array.from({ length: 40 }, (_, i): Vec3 => { const [x, y] = [0.012 + 0.006 * Math.cos(i) * ((i % 4) / 3), 0.006 * Math.sin(i) * ((i % 4) / 3)]; return [x, y, height(x, y) + 0.001]; });

test("a pupil that goes over a round eye comes to the front as much as the white does", () => {
	const follows = followsEye(pupil, [white(-0.02), white()])!;
	expect(follows(0, 0)).toBeCloseTo(0, 6);
	expect(follows(-0.012, 0)).toBeGreaterThan(0.002);
	expect(follows(0.012, 0)).toBeLessThan(-0.002);
	for (const [x, y] of [[-0.009, 0], [0.006, 0.003], [0.01, -0.005]]) for (const [px, py, pz] of pupil) expect(pz + follows(x, y) - height(px + x, py + y)).toBeGreaterThan(-0.0004);
});

test("a flat eye asks for nothing, and without a white there is nothing to follow", () => {
	const flat = Float32Array.from([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]), disc = pupil.map(([x, y]): Vec3 => [x, y, 0.001]);
	expect(followsEye(disc, [flat])!(0.01, 0.002)).toBeCloseTo(0, 6);
	expect(followsEye(disc, [])).toBeUndefined();
	expect(followsEye([], [flat])).toBeUndefined();
});

test("the pupils of a character made elsewhere follow its eyes, each to its own side", () => {
	const { pupils } = readOwnCharacter(new Uint8Array(readFileSync(path.join(import.meta.dir, "../../public/characters/streamer.glb"))), {});
	expect([pupils!.R!(0.011, 0) > 0.004, pupils!.L!(-0.011, 0) > 0.004, pupils!.R!(-0.011, 0) < 0]).toEqual([true, true, true]);
});
