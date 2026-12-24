import { afterAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { TICKS_PER_SECOND } from "@/wasm";
import type { AgentElement } from "../elements";
import type { Clip } from "./kept";
import { gestureOfMove, type Move, moveOf, readMoves } from "./moves";
import { keepMoves, keptMoves } from "./moves-server";
import { ACTIONS, buildAnimation, readAnimation } from "./script";

const canvas = { width: 1080, height: 1920 }, media = (name: string) => ({ mediaId: name });
const read = (actions: object[], moves: Record<string, Move> = {}, cast: object = {}) => readAnimation({ alive: 0, scenes: [{ place: "yard", cast: [{ who: "Ann", at: "left", faces: "camera", ...cast }], actions }] }, ["Ann"], { heard: null, length: 6, moves });
const ann = (actions: object[], moves?: Record<string, Move>, cast?: object) => {
	const { animation, problems } = read(actions, moves, cast);
	expect(problems).toEqual([]);
	return buildAnimation(animation, { canvas, assets: { character: media, place: media, sky: media }, id: "a" }).scenes[0].compound!.elements!.find(({ name }) => name === "Ann")!;
};
const at = ({ keyframes = [] }: AgentElement, joint: string, time: number): number => {
	const keys = keyframes.filter((key) => key.path === `part.${joint}`), next = keys.findIndex((key) => key.time > time);
	if (next <= 0) return Number((next < 0 ? keys.at(-1) : keys[0])?.value ?? 0);
	const [a, b] = [keys[next - 1], keys[next]];
	return Number(a.value) + ((Number(b.value) - Number(a.value)) * (time - a.time)) / (b.time - a.time);
};
const most = (clip: AgentElement, joint: string, from = 0, to = 6) => Math.max(...Array.from({ length: Math.round((to - from) * 20) }, (_, i) => Math.abs(at(clip, joint, from + i / 20))));

test("a gesture with the other arm, stronger or weaker, faster or slower", () => {
	const right = ann([{ who: "Ann", do: "wave", when: 1 }]), left = ann([{ who: "Ann", do: "wave", when: 1, side: "left" }]);
	expect(at(right, "ArmR.rotationZ", 1.8)).toBeLessThan(-110);
	expect(at(left, "ArmL.rotationZ", 1.8)).toBeCloseTo(-at(right, "ArmR.rotationZ", 1.8), 0);
	expect(most(left, "ArmR.rotationZ")).toBeLessThan(12);
	const nods = (strength: number) => most(ann([{ who: "Ann", do: "nod", when: 1, strength }]), "Head.rotationX");
	expect(nods(0.4)).toBeLessThan(nods(1) * 0.6);
	expect(nods(1.8)).toBeGreaterThan(nods(1) * 1.4);
	// Twice as fast is over in half the time.
	const quick = ann([{ who: "Ann", do: "shrug", when: 1, speed: 2 }]), slow = ann([{ who: "Ann", do: "shrug", when: 1, speed: 0.5 }]);
	expect(most(quick, "ForearmR.rotationX", 2.2)).toBeLessThan(25);
	expect(most(slow, "ForearmR.rotationX", 2.2, 3)).toBeGreaterThan(70);
});

test("one gesture with each arm at once, and two with one arm are told", () => {
	const both = ann([{ who: "Ann", do: "point", when: 1, until: 3 }, { who: "Ann", do: "wave", when: 1.3, until: 2.6, side: "left" }]);
	expect(at(both, "ArmL.rotationZ", 2.2)).toBeGreaterThan(110);
	// The one that ends first leaves the other arm where it is.
	expect(at(both, "ArmR.rotationX", 2.85)).toBeLessThan(-70);
	expect(read([{ who: "Ann", do: "point", when: 1, until: 3 }, { who: "Ann", do: "wave", when: 1.3 }]).problems[0]).toContain("Ann still does point until 3.0 s with that arm. Give one of them the other side, start later");
	expect(read([{ who: "Ann", do: "angry", when: 1, until: 3 }, { who: "Ann", do: "wave", when: 1.3, side: "left" }]).problems).toHaveLength(1);
	// A full hand stays with what it holds.
	expect(at(ann([{ who: "Ann", do: "wave", when: 1 }], {}, { holds: "Phone" }), "ArmL.rotationZ", 1.8)).toBeGreaterThan(110);
	const { problems } = read([{ who: "Ann", do: "walk", to: "right", speed: 2 }, { who: "Ann", do: "nod", strength: 5 }, { who: "Ann", do: "nod", side: "lift", when: 2 }]);
	for (const part of ["walk takes until: the sooner, the faster", "0.2 (hardly seen) to 2", "did you mean left"]) expect(problems.join("; ")).toContain(part);
});

test("a pose and a movement of one's own, by name", () => {
	const { moves, problems } = readMoves([{ name: "proud", pose: { ArmR: [10, 0, -40], ArmL: [10, 0, 40], Chest: [-8, 0, 0] } }, { name: "knock", keys: [{ at: 0, ForearmR: [-100, 0, 0], ArmR: [-60, 0, 0] }, { at: 0.2, ForearmR: [-60, 0, 0] }, { at: 0.4, ForearmR: [-100, 0, 0] }], repeat: true }], ACTIONS);
	expect(problems).toEqual([]);
	const proud = ann([{ who: "Ann", do: "proud", when: 1 }], moves);
	expect(at(proud, "ArmR.rotationZ", 0.7)).toBeGreaterThan(-12);
	expect(at(proud, "ArmR.rotationZ", 5.5)).toBeCloseTo(-40, 0);
	// Asked to end, it does.
	expect(Math.abs(at(ann([{ who: "Ann", do: "proud", when: 1, until: 2.5 }], moves), "ArmR.rotationZ", 5))).toBeLessThan(8);
	expect(Math.abs(at(ann([{ who: "Ann", do: "cross-arms", when: 1, until: 2.5 }, { who: "Ann", do: "nod", when: 3 }]), "ArmR.rotationX", 5))).toBeLessThan(8);
	const knock = ann([{ who: "Ann", do: "knock", when: 1, until: 3 }], moves), dips = Array.from({ length: 40 }, (_, i) => at(knock, "ForearmR.rotationX", 1 + i / 20));
	expect(dips.filter((value, i) => i > 0 && value > -80 && dips[i - 1] <= -80).length).toBeGreaterThanOrEqual(4);
	expect(at(knock, "ArmR.rotationX", 4.5)).toBeGreaterThan(-10);
	// Only the arm it is about is busy.
	expect(gestureOfMove(moves.knock).arms).toEqual(["R"]);
	expect(ann([{ who: "Ann", do: "knock", when: 1, until: 3 }, { who: "Ann", do: "wave", side: "left", when: 1.2 }], moves)).toBeDefined();
	expect(read([{ who: "Ann", do: "prod" }], moves).problems[0]).toContain("proud");
});

test("what is wrong with a move is told with what to write", () => {
	const wrong = (move: object) => readMoves([move], ACTIONS).problems.join("; ");
	expect(wrong({ name: "wave", pose: { ArmR: [0, 0, 0] } })).toContain("wave is there already");
	expect(wrong({ name: "a", pose: { Arm: [0, 0, 0] } })).toContain("moves[0].pose has no joint Arm. Joints: ArmR");
	expect(wrong({ name: "a", pose: { ArmR: 90 } })).toContain("three angles in degrees");
	expect(wrong({ name: "a" })).toContain("one of pose");
	expect(wrong({ name: "a", from: { who: "Ann" } })).toContain("at: seconds on the timeline");
	expect(readMoves([{ name: "a", from: { who: "Ann", at: 2 } }], ACTIONS).wanted).toEqual({ a: { who: "Ann", at: 2 } });
});

test("a pose or a movement taken from a clip, without the joints that rest", () => {
	const T = TICKS_PER_SECOND, clip = { startTime: T, params: { "part.Head.rotationX": 0.4, "part.ArmL.rotationZ": 30 }, animations: { "part.ArmR.rotationX": { keys: [{ time: 0, value: 0 }, { time: 2 * T, value: -90 }] } } } as unknown as Clip;
	expect(moveOf(clip, 2)).toEqual([{ at: 0, ArmR: [-45, 0, 0], ArmL: [0, 0, 30] }] as never);
	const keys = moveOf(clip, 1, 3);
	expect(keys).toHaveLength(21);
	expect(keys.at(-1)).toEqual({ at: 2, ArmR: [-90, 0, 0], ArmL: [0, 0, 30] } as never);
});

const folder = await fs.mkdtemp(path.join(os.tmpdir(), "moves-"));
afterAll(() => fs.rm(folder, { recursive: true, force: true }));
test("moves are kept, and a broken file does no harm", async () => {
	expect(await keptMoves(folder, ACTIONS)).toEqual({});
	const { moves } = readMoves([{ name: "proud", pose: { ArmR: [10, 0, -40] } }, { name: "knock", keys: [{ at: 0.1, ArmR: [1, 2, 3] }], repeat: true }], ACTIONS);
	await keepMoves(folder, moves);
	expect(await keptMoves(folder, ACTIONS)).toEqual(moves);
	await fs.writeFile(path.join(folder, "moves.json"), "{");
	expect(await keptMoves(folder, ACTIONS)).toEqual({});
});
