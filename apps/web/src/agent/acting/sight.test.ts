import { expect, test } from "bun:test";
import { buildPlace } from "@/model3d/blocky-place";
import type { Vec3 } from "@/model3d/own-character";
import { trianglesOf } from "@/model3d/surface";
import { turnOf } from "./rig";
import { type Person, type Shot, viewOf } from "./shots";
import { between, solidOf } from "./sight";

const canvas = { width: 1080, height: 1920 };
/** A wall one wide and three high, that looks to the camera's side at z = 0. */
const wall = Float32Array.from([-0.5, 0, 0, 0.5, 0, 0, 0.5, 3, 0, -0.5, 0, 0, 0.5, 3, 0, -0.5, 3, 0]);
const eyeOf = ({ x, y, z, distance, orbit, elevation }: ReturnType<typeof viewOf>): Vec3 => { const [turn, up] = [orbit, elevation].map((value) => (value * Math.PI) / 180); return [x + Math.sin(turn) * Math.cos(up) * distance, y + Math.sin(up) * distance, z + Math.cos(turn) * Math.cos(up) * distance]; };
const ann = (at: Person["at"], facing = 0): Person => ({ name: "Ann", at, facing: () => facing, low: () => false, hand: (time) => ({ x: at(time).x, y: 1.1, z: at(time).z + 0.4 }) });
const shot = (name: Shot["shot"], more: Partial<Shot> = {}): Shot => ({ shot: name, on: ["Ann"], from: 0, to: 2, move: "still", ...more });

test("a straight way goes through a wall, not beside it, behind it or short of it", () => {
	const solid = solidOf(wall, "Wall", { place: [2, 0, 1], turn: turnOf(0, 90, 0) }, 2);
	expect([solid.from, solid.to].map((at) => at.map((value) => Math.round(value * 100) / 100))).toEqual([[2, 0, 0], [2, 6, 2]]);
	expect(between([solid], [0, 1, 1], [4, 1, 1])?.name).toBe("Wall");
	for (const [a, b] of [[[0, 1, 1], [1.9, 1, 1]], [[0, 1, 3], [4, 1, 3]], [[0, 7, 1], [4, 7, 1]], [[3, 1, 1], [4, 1, 1]]] as [Vec3, Vec3][]) expect(between([solid], a, b)).toBeUndefined();
});

test("the camera stands where no machine and no lamp post hides one person or their hand (L051)", () => {
	const stands = ann(() => ({ x: 0, z: 0 })), before = [solidOf(wall, "Machine", { place: [0, 0, 1.2] })];
	for (const each of [shot("close"), shot("face"), shot("hand")]) {
		const free = viewOf(each, [stands], canvas), seen = viewOf(each, [stands], canvas, undefined, before);
		expect(between(before, [free.x, free.y, free.z], eyeOf(free))?.name).toBe("Machine");
		expect(between(before, [seen.x, seen.y, seen.z], eyeOf(seen))).toBeUndefined();
		expect(seen.blocked).toBe(false);
		// What stands elsewhere changes nothing.
		expect(viewOf(each, [stands], canvas, undefined, [solidOf(wall, "Machine", { place: [0, 0, -1] })])).toEqual(free);
	}
	// It goes along with a hand that comes behind the machine only later.
	const walks = ann((time) => ({ x: time < 1 ? -2 : 0, z: 0 })), later = viewOf(shot("hand", { to: 3 }), [walks], canvas, undefined, before), [ex, ey, ez] = eyeOf(later);
	expect(between(before, [0, 1.1, 0.4], [ex - later.x, ey, ez])).toBeUndefined();
	// A street has its lamp posts.
	const street = [solidOf(trianglesOf(buildPlace("street"))!)], beside = ann(() => ({ x: -3.2, z: -1.2 }), -60), close = viewOf(shot("close"), [beside], canvas, undefined, street);
	expect(between(street, [close.x, close.y, close.z], eyeOf(close))).toBeUndefined();
	// Shut in from all sides: what it is that hides them.
	const box = [0, 90, 180, 270].map((turn) => solidOf(wall, "Booth", { place: [Math.sin((turn * Math.PI) / 180) * 0.5, 0, Math.cos((turn * Math.PI) / 180) * 0.5], turn: turnOf(0, turn, 0) }));
	expect(viewOf(shot("close"), [stands], canvas, undefined, box).blocked).toBe("Booth");
});
