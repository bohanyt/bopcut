import { expect, test } from "bun:test";
import type { AgentElement } from "../elements";
import { Body } from "./body";
import { grip, moveFingers } from "./hands";
import { BLOCKY_RIG } from "./rig";
import { buildAnimation, readAnimation } from "./script";

const FINGERS = ["Index", "Middle", "Ring", "Pinky", "Thumb"].flatMap((finger) => ["R", "L"].flatMap((side) => [`${finger}${side}`, `${finger}${side}2`]));
const own = { joints: new Set([...Object.keys(BLOCKY_RIG.joints), ...FINGERS]), neck: 1.5, hips: 0.75, head: 1, rig: { ...BLOCKY_RIG, hand: 0.2, fingers: true } };
const assets = { character: (name: string) => ({ mediaId: name, ...(name === "Ann" && { own }) }), place: (name: string) => ({ mediaId: name }), sky: (name: string) => ({ mediaId: name }) };
const people = (actions: object[], holds?: string) => {
	const { animation, problems } = readAnimation({ scenes: [{ place: "yard", cast: [{ who: "Ann", at: "left", ...(holds && { holds }) }, { who: "Dad", at: "right" }], actions }] }, ["Ann", "Dad"], { heard: null, length: 6 });
	expect(problems).toEqual([]);
	const { scenes, notes } = buildAnimation(animation, { canvas: { width: 1080, height: 1920 }, assets, id: "a" });
	expect(notes).toEqual([]);
	return (name: string) => scenes[0].compound!.elements!.find((element) => element.name === name)!;
};
const bend = ({ keyframes = [] }: AgentElement, joint: string, time: number) => {
	const keys = keyframes.filter(({ path }) => path === `part.${joint}.rotationZ`), next = keys.findIndex((key) => key.time > time);
	if (next <= 0) return Number(keys.at(next < 0 ? -1 : 0)?.value ?? 0);
	const [a, b] = [keys[next - 1], keys[next]];
	return Number(a.value) + ((Number(b.value) - Number(a.value)) * (time - a.time)) / (b.time - a.time);
};

test("one finger points, an open hand waves, and hands that do nothing are loose and never the same for long", () => {
	const ann = people([{ who: "Ann", do: "point", at: "Dad", when: 1, until: 2 }, { who: "Ann", do: "wave", when: 3, until: 4.4 }])("Ann");
	expect([bend(ann, "IndexR", 1.6) < 12, bend(ann, "MiddleR", 1.6) > 65, bend(ann, "PinkyR2", 1.6) > 65]).toEqual([true, true, true]);
	for (const finger of ["Index", "Middle", "Ring", "Pinky"]) expect(Math.abs(bend(ann, `${finger}R`, 3.8))).toBeLessThan(10);
	// The other hand bends the other way, to its own palm.
	const left = Array.from({ length: 28 }, (_, i) => i / 5).map((time) => bend(ann, "MiddleL", time));
	expect(Math.max(...left)).toBeLessThan(0);
	expect(Math.max(...left) - Math.min(...left)).toBeGreaterThan(3);
});

test("a hand closes around what it holds and opens to take it and to let go", () => {
	const ann = people([{ who: "Ann", do: "give", when: 1 }, { who: "Ann", do: "take", when: 3.4 }], "Phone")("Ann");
	expect(bend(ann, "MiddleR", 0.5)).toBeGreaterThan(55);
	const [low, held] = [Math.min(...Array.from({ length: 30 }, (_, i) => bend(ann, "MiddleR", 1.2 + i / 20))), bend(ann, "MiddleR", 5)];
	expect([low < 12, held > 55]).toEqual([true, true]);
	expect(grip(0.02, 0.2).fingers[1]).toBeGreaterThan(grip(0.2, 0.2).fingers[1] + 15);
});

test("a hand does what is asked for by name, with any action, on the arm that acts", () => {
	const ann = people([{ who: "Ann", do: "hold-up", hand: "thumbs-up", when: 1, until: 2 }, { who: "Ann", do: "nod", hand: "peace", when: 3, until: 4 }, { who: "Ann", do: "hold-out", hand: "palm-up", side: "left", when: 4.6, until: 5.8 }])("Ann");
	expect([bend(ann, "IndexR", 1.7) > 65, bend(ann, "ThumbR", 1.7) < -10]).toEqual([true, true]);
	expect([bend(ann, "IndexR", 3.7) < 12, bend(ann, "MiddleR", 3.7) < 12, bend(ann, "RingR", 3.7) > 65]).toEqual([true, true, true]);
	const turn = (side: string, time: number) => { const keys = (ann.keyframes ?? []).filter(({ path }) => path === `part.Hand${side}.rotationY`); return Number(keys.findLast((key) => key.time <= time)?.value ?? 0); };
	// The left palm is turned up, and back again.
	expect([turn("L", 5.5) > 60, Math.abs(turn("L", 3)) < 5, turn("R", 5.5)]).toEqual([true, true, 0]);
	// Dad is a blocky character without fingers.
	const { animation, problems } = readAnimation({ scenes: [{ place: "yard", cast: [{ who: "Dad", at: "left" }], actions: [{ who: "Dad", do: "hold-up", hand: "fist", when: 1 }] }] }, ["Dad"], { heard: null, length: 3 });
	expect([problems, buildAnimation(animation, { canvas: { width: 1080, height: 1920 }, assets, id: "a" }).notes]).toEqual([[], ["scenes[0].actions[0]: the model of Dad has no fingers, so nobody sees hand: fist"]]);
	expect(readAnimation({ scenes: [{ place: "yard", cast: [{ who: "Dad", at: "left" }], actions: [{ who: "Dad", do: "wave", hand: "thumb-up", when: 1 }] }] }, ["Dad"], { heard: null, length: 3 }).problems.join()).toContain("did you mean thumbs-up?");
});

test("a mitten bends as most of its fingers do, and statues keep still", () => {
	const body = new Body(4, { x: 0, z: 0, turned: 0 }, {}, 1, { alive: 0 });
	moveFingers(body, new Set(["FingersR"]), { doing: [{ do: "cheer", from: 1, to: 2, arms: ["R", "L"], stays: false }], held: [], talks: [], seed: 1 });
	const keys = body.keyframes(100).filter(({ path }) => path === "part.FingersR.rotationZ");
	expect(Math.max(...keys.map(({ value }) => Number(value)))).toBeGreaterThan(70);
	expect(new Set(keys.filter(({ time }) => time > 3.2).map(({ value }) => Math.round(Number(value)))).size).toBe(1);
	expect(body.keyframes(100).some(({ path }) => path.includes("FingersL"))).toBe(false);
});
