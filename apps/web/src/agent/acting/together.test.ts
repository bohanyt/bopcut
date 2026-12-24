import { expect, test } from "bun:test";
import { CANVAS_UNITS } from "@/space3d/units";
import type { AgentElement } from "../elements";
import { Body, CARRY, RATE } from "./body";
import { armLength, BLOCKY_RIG, minus, nearestAngles, anglesOf, size, turnOf, type Vec3 } from "./rig";
import { buildAnimation, propsUsed, readAnimation, squeezeAnimation } from "./script";
import { roomFor } from "./together";

const canvas = { width: 1080, height: 1920 };
const assets = { character: (name: string) => ({ mediaId: name }), place: (name: string) => ({ mediaId: name }), sky: (name: string) => ({ mediaId: name }) };
const lines = [{ who: "Ann", says: "dad can you send this", from: 0.6, to: 2 }, { who: "Dad", says: "sure", from: 2.6, to: 3 }];
const cast = [{ who: "Ann", at: "left", holds: "Phone" }, { who: "Dad", at: "right" }];
const read = (actions: object[], more: object = {}) => readAnimation({ lines, scenes: [{ place: "yard", cast, actions, ...more }] }, ["Ann", "Dad"], { heard: null, length: 6 });
const built = (actions: object[], more: object = {}) => {
	const { animation, problems } = read(actions, more);
	expect(problems).toEqual([]);
	const { scenes, notes } = buildAnimation(animation, { canvas, assets, id: "a" });
	return { notes, person: (name: string) => scenes[0].compound!.elements!.find((element) => element.name === name)! };
};
/** The value of a setting at a time, as the timeline plays it. */
const valueAt = ({ keyframes = [], params = {} }: AgentElement, path: string, time: number) => {
	const keys = keyframes.filter((key) => key.path === path), next = keys.findIndex((key) => key.time > time);
	if (!keys.length) return params[path];
	if (keys[0].interpolation === "hold") return next === 0 ? params[path] : keys[next < 0 ? keys.length - 1 : next - 1].value;
	if (next <= 0) return keys[next < 0 ? keys.length - 1 : 0].value;
	const [a, b] = [keys[next - 1], keys[next]];
	return Number(a.value) + ((Number(b.value) - Number(a.value)) * (time - a.time)) / (b.time - a.time);
};
const off = (a: Vec3, b: Vec3) => size(minus(a, b));

test("a hand gets to its place and stays there while the body leans, whatever the arm did before", () => {
	const body = new Body(4, { x: 1, z: -0.5, turned: 40 }, CARRY, 1), long = armLength(BLOCKY_RIG, "R"), place: Vec3 = [1.05, 1.2, 0.05];
	expect(long).toBeCloseTo(9 / 16);
	const reach = body.reach({ side: "R", from: 1, to: 3, goal: () => place });
	body.lean([[1.8, { chest: [14, 10, 0] }], [2.6, {}]]);
	body.settleAll();
	const hand = (time: number) => body.placed("HandR", Math.round(time * RATE)).place;
	expect(off(hand(0.5), place)).toBeGreaterThan(0.1);
	for (const time of [1.7, 2, 2.3, 2.9]) expect(off(hand(time), place)).toBeLessThan(0.02);
	expect(reach.off).toBeLessThan(0.02);
	expect(off(hand(3.9), place)).toBeGreaterThan(0.1);
	// No joint turns all the way round between two frames.
	const keys = body.keyframes(100).filter(({ path }) => /Arm|Forearm/.test(path));
	for (const path of new Set(keys.map((key) => key.path))) keys.filter((key) => key.path === path).reduce((last, key) => { expect(Math.abs(Number(key.value) - Number(last.value)) / Math.max(1, (key.time - last.time) * RATE)).toBeLessThan(60); return key; });
});

test("angles go on where they were instead of jumping by a whole turn", () => {
	expect(nearestAngles([-175, 0, 0], [178, 0, 0])).toEqual([185, 0, 0]);
	const [x, y, z] = nearestAngles(anglesOf(turnOf(100, 95, 10)), [100, 95, 10]);
	expect([x, y, z].map(Math.round)).toEqual([100, 95, 10]);
});

test("somebody offers what they hold, the other looks at it and takes it", () => {
	const { person, notes } = built([{ who: "Ann", do: "offer", when: 1 }, { who: "Dad", do: "take", when: 3 }]), [ann, dad] = [person("Ann"), person("Dad")];
	expect(notes).toEqual([]);
	// The one who offers steps nearer, winds up and leans past where they stay.
	expect(Number(valueAt(ann, "transform.positionX", 2))).toBeGreaterThan(Number(valueAt(ann, "transform.positionX", 0)) + 200);
	const lean = (time: number) => Number(valueAt(ann, "part.Chest.rotationX", time));
	expect(Math.min(...[0.8, 0.85, 0.9, 0.95].map(lean))).toBeLessThan(Math.max(...[0.5, 0.6, 0.7].map(lean)) - 2);
	expect(lean(1.25)).toBeGreaterThan(lean(2.2) + 2);
	// The other one looks down at it a moment later, without being asked.
	expect(Number(valueAt(dad, "part.Head.rotationX", 0.9))).toBeLessThan(6);
	expect(Number(valueAt(dad, "part.Head.rotationX", 2))).toBeGreaterThan(10);
	// It is in one hand at a time.
	for (const time of [0, 2, 3.2, 3.6, 5]) expect([time, valueAt(ann, "part.Phone.visible", time), valueAt(dad, "part.Phone.visible", time)]).toEqual([time, time < 3.4, time > 3.4]);
});

test("what they hold is known along the way, and what cannot be is told with what to do", () => {
	const problem = (...actions: object[]) => read(actions).problems.join("\n");
	expect(propsUsed(read([{ who: "Ann", do: "give", when: 1 }]).animation)).toEqual(new Map([["Ann", ["Phone"]], ["Dad", ["Phone"]]]));
	expect(problem({ who: "Ann", do: "give", when: 1, to: "Dad" }, { who: "Dad", do: "check", when: 3 }, { who: "Ann", do: "take", when: 4.2, at: "Dad" })).toBe("");
	expect(problem({ who: "Ann", do: "give", when: 1 }, { who: "Ann", do: "check", when: 3 })).toBe("scenes[0].actions[1]: Ann holds nothing at 3.0 s. Give them holds in cast, or take-out before");
	expect(problem({ who: "Ann", do: "take", when: 1 })).toContain("Dad holds nothing at 1.0 s to take");
	expect(problem({ who: "Dad", do: "tap", at: "Book", when: 1 })).toBe("scenes[0].actions[0].at: nobody holds a Book at 1.0 s. Pick one of Ann, Phone");
	expect(problem({ who: "Dad", do: "look", at: "dor", when: 1 })).toContain('no "dor". Pick one of Ann, Phone, left');
	expect(problem({ who: "Ann", do: "nod", at: "Dad", when: 1 })).toContain("at: only for offer, give, take, tap, check, look, lean-in, point");
	expect(problem({ who: "Dad", do: "wave", when: 1 }, { who: "Ann", do: "give", when: 1.5 })).toContain("Dad still does wave until 2.4 s");
	expect(problem({ who: "Ann", do: "give", when: 5.6 })).toContain("give needs 0.8 s");
	// Somebody alone has nobody to offer it to.
	expect(read([{ who: "Ann", do: "offer", when: 1 }], { cast: [cast[0]] }).problems).toEqual(["scenes[0].actions[0].at: missing. Nobody else is in this scene"]);
});

test("a tap touches the thing at the moment it was asked for, with the free hand", () => {
	for (const who of ["Ann", "Dad"]) {
		const { notes, person } = built([{ who: "Ann", do: "offer", when: 0.5 }, { who, do: "tap", at: "Phone", when: 2.4 }]);
		expect([who, notes]).toEqual([who, []]);
		// Whoever holds it taps with the left hand.
		const raised = (side: string) => ["Arm", "Forearm"].some((part) => ["X", "Y", "Z"].some((axis) => { const path = `part.${part}${side}.rotation${axis}`; return Math.abs(Number(valueAt(person(who), path, 2.4) ?? 0) - Number(valueAt(person(who), path, 0) ?? 0)) > 30; }));
		expect([who, who === "Ann" ? raised("L") : raised("L") !== raised("R")]).toEqual([who, true]);
	}
});

test("an arm points at whoever is named, and a hand that cannot get there is told", () => {
	const { person, notes } = built([{ who: "Ann", do: "point", at: "Dad", when: 1 }]);
	expect(notes).toEqual([]);
	// Her right hand holds the phone.
	expect(Number(valueAt(person("Ann"), "part.ArmL.rotationX", 1.5))).toBeLessThan(-60);
	const seats = [{ who: "Ann", at: "seat-left", holds: "Cup" }, { who: "Dad", at: "seat-right" }];
	expect(built([{ who: "Dad", do: "take", when: 1 }], { place: "studio", cast: seats }).notes.join()).toContain("as they sit; let them stand nearer");
});

test("a thing goes to the other hand once, also when the pauses around it are cut", () => {
	const { animation } = read([{ who: "Ann", do: "give", when: 1 }, { who: "Dad", do: "check", when: 3 }]);
	const [scene] = buildAnimation(squeezeAnimation(animation, [{ from: 0.4, to: 2.1 }, { from: 2.5, to: 6 }], true), { canvas, assets, id: "a" }).scenes;
	const shows = ["Ann", "Dad"].map((name) => scene.compound!.elements!.find((element) => element.name === name)!.keyframes!.filter(({ path }) => path === "part.Phone.visible").map(({ value }) => value));
	expect(shows as unknown[]).toEqual([[false], [true]]);
});

test("other people's characters reach each other too, and large heads keep apart", () => {
	for (const large of [1, 2]) for (const long of [0.7, 1]) {
		const joints = Object.fromEntries(Object.entries(BLOCKY_RIG.joints).map(([name, joint]) => [name, { ...joint!, at: /Arm|Forearm|Hand/.test(name) ? joint!.at.map((value) => value * long) as Vec3 : joint!.at }])) as typeof BLOCKY_RIG.joints;
		const own = { joints: new Set(Object.keys(joints)), neck: 1.5, hips: 0.75, head: large, rig: { joints, hand: 0.1 } };
		const { animation } = read([{ who: "Ann", do: "offer", when: 0.5 }, { who: "Dad", do: "tap", at: "Phone", when: 2 }, { who: "Dad", do: "take", when: 3.4 }]);
		const { scenes, notes } = buildAnimation(animation, { canvas, assets: { ...assets, character: (name: string) => ({ mediaId: name, own }) }, id: "a" });
		expect([large, long, notes]).toEqual([large, long, []]);
		const at = (name: string, time: number) => Number(valueAt(scenes[0].compound!.elements!.find((element) => element.name === name)!, "transform.positionX", time)) / (canvas.height / CANVAS_UNITS);
		expect(at("Dad", 3) - at("Ann", 3)).toBeGreaterThan(large * 0.5 + 0.2);
	}
});

test("large heads get the room they need, and whoever sits stays", () => {
	const place = (x: number, head: number, stays = false) => ({ place: { x, z: 0 }, head, stays });
	expect(roomFor([place(-0.95, 1), place(0, 1)])).toEqual([{ x: -0.95, z: 0 }, { x: 0, z: 0 }]);
	const [left, right] = roomFor([place(-0.95, 2), place(0, 2)]);
	expect([right.x - left.x, right.x + left.x]).toEqual([expect.closeTo(1.38), expect.closeTo(-0.95)]);
	expect(roomFor([place(-0.95, 2, true), place(0, 2)])[0]).toEqual({ x: -0.95, z: 0 });
});
