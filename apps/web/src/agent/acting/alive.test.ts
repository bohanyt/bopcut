import { expect, test } from "bun:test";
import { HIPS } from "@/model3d/own-character";
import { CANVAS_UNITS } from "@/space3d/units";
import type { AgentElement } from "../elements";
import { blinks, dips, enliven, spring } from "./alive";
import type { Vec3 } from "./rig";
import { buildAnimation, readAnimation } from "./script";

const canvas = { width: 1080, height: 1920 }, media = (name: string) => ({ mediaId: name });
const read = (alive?: unknown, actions: object[] = []) => readAnimation({ ...(alive !== undefined && { alive }), scenes: [{ place: "yard", cast: [{ who: "Ann", at: "left", faces: "camera" }], actions }] }, ["Ann"], { heard: null, length: 8 });
const ann = (alive?: number, actions?: object[]) => {
	const { animation, problems } = read(alive, actions);
	expect(problems).toEqual([]);
	return buildAnimation(animation, { canvas, assets: { character: media, place: media, sky: media }, id: "a" }).scenes[0].compound!.elements!.find(({ name }) => name === "Ann")!;
};
const valueAt = ({ keyframes = [] }: AgentElement, path: string, time: number): number => {
	const keys = keyframes.filter((key) => key.path === path), next = keys.findIndex((key) => key.time > time);
	if (next <= 0) return Number((next < 0 ? keys.at(-1) : keys[0])?.value ?? 0);
	const [a, b] = [keys[next - 1], keys[next]];
	return Number(a.value) + ((Number(b.value) - Number(a.value)) * (time - a.time)) / (b.time - a.time);
};
const every = Array.from({ length: 78 }, (_, i) => i / 10), range = (values: number[]) => Math.max(...values) - Math.min(...values);

test("the hips go from leg to leg at uneven times while the feet stay where they are", () => {
	const person = ann();
	const hips = every.map((time) => valueAt(person, "transform.positionX", time));
	expect(range(hips)).toBeGreaterThan(15);
	// The foot hangs from the hips by a leg that leans against them.
	const foot = every.map((time, i) => hips[i] + HIPS * (canvas.height / CANVAS_UNITS) * Math.sin((valueAt(person, "part.LegL.rotationZ", time) * Math.PI) / 180));
	expect(range(foot)).toBeLessThan(range(hips) * 0.25);
	// From one side to the other and back, but not like a clock.
	const middle = (Math.max(...hips) + Math.min(...hips)) / 2, times = every.filter((_, i) => i && hips[i] > middle !== hips[i - 1] > middle), gaps = times.slice(1).map((time, i) => time - times[i]);
	expect(times.length).toBeGreaterThan(2);
	expect(range(gaps)).toBeGreaterThan(0.2);
});

test("the body starts before the hand it goes with, and settles after it", () => {
	const frames = 90, still = Array.from({ length: frames }, () => 1), rest = still.map((): Vec3 => [0, -0.6, 0]), level = () => [0, 1, 2].map(() => still.map(() => 0));
	const joints = () => ({ armR: level(), armL: level(), foreR: level(), foreL: level(), legR: level(), legL: level(), shinR: level(), shinL: level(), chest: level(), body: level(), head: level() });
	const run = (hand: Vec3[]) => { const all = joints(); enliven({ joints: all, heading: still.map(() => 0), hands: { R: hand, L: rest }, still, stands: still, hips: 0.75, seed: 1, strength: 1 }); return all.chest[1]; };
	const quiet = run(rest), chest = run(rest.map((at, i) => (i >= 30 && i < 40 ? [0, 0, 0.6] : at))).map((value, i) => value - quiet[i]), hand = spring(still.map((_, i) => (i >= 30 ? 1 : 0)), [4.6, 0.58, 2]);
	expect(chest.findIndex((value) => Math.abs(value) > 0.2)).toBeLessThan(hand.findIndex((value) => value > 0.02));
	expect(Math.max(...chest)).toBeGreaterThan(4);
	// Past where it was, then back to it.
	expect(Math.min(...chest.slice(40))).toBeLessThan(-0.8);
	expect(Math.abs(chest[89])).toBeLessThan(0.3);
});

test("whoever turns takes steps, and the head dips on the way", () => {
	const person = ann(1, [{ who: "Ann", do: "turn", faces: "left", when: 3 }]);
	expect(Math.max(...[3.05, 3.1, 3.15, 3.2].map((time) => valueAt(person, "part.ShinR.rotationX", time)))).toBeGreaterThan(18);
	expect(Math.max(...[3.2, 3.25, 3.3, 3.35, 3.4].map((time) => valueAt(person, "part.ShinL.rotationX", time)))).toBeGreaterThan(18);
	const { dip, quick } = dips(Array.from({ length: 60 }, (_, i) => Math.min(60, Math.max(0, (i - 20) * 8))));
	expect(dip[5]).toBe(0);
	expect(Math.max(...dip)).toBeGreaterThan(4);
	expect(quick.length).toBeLessThan(2);
});

test("eyes blink at uneven times, the same ones each time", () => {
	const times = blinks(30, 2);
	expect(blinks(30, 2)).toEqual(times);
	expect(blinks(30, 3)).not.toEqual(times);
	expect(times.length).toBeGreaterThan(7);
	expect(range(times.slice(1).map((time, i) => time - times[i]))).toBeGreaterThan(0.8);
	// And as the head turns quickly.
	expect(blinks(30, 2, [12.05]).some((time) => Math.abs(time - 12) < 0.21)).toBe(true);
});

test("alive says how much: 0 leaves whoever has nothing to do quite still", () => {
	const moving = (person: AgentElement) => new Set(person.keyframes!.map(({ path }) => path).filter((path) => range(every.map((time) => valueAt(person, path, time))) > 0.5 && !/Eyelids|Mouth/.test(path)));
	expect([...moving(ann(0))]).toEqual([]);
	expect(moving(ann()).size).toBeGreaterThan(10);
	const sway = (alive: number) => range(every.map((time) => valueAt(ann(alive), "part.Chest.rotationZ", time)));
	expect(sway(2)).toBeGreaterThan(sway(0.5) * 2.5);
	expect(read(3).problems).toEqual(["alive: 0 (still between actions) to 2 (restless), 1 when left out"]);
});

test("arms that do nothing are not two straight sticks", () => {
	const person = ann(), bent = (side: string) => every.map((time) => Math.abs(valueAt(person, `part.Forearm${side}.rotationX`, time)));
	for (const side of ["R", "L"]) {
		expect(Math.min(...bent(side))).toBeGreaterThan(4);
		expect(range(bent(side))).toBeGreaterThan(5);
	}
	expect(bent("R")).not.toEqual(bent("L"));
});
