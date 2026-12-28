import { expect, test } from "bun:test";
import { CANVAS_UNITS } from "@/space3d/units";
import type { AgentElement } from "../elements";
import { keepApart } from "./apart";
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
	const { scenes, notes, unseen, shots } = buildAnimation(animation, { canvas, assets, id: "a" });
	return { notes, unseen, shots, person: (name: string) => scenes[0].compound!.elements!.find((element) => element.name === name)! };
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
	expect(problem({ who: "Ann", do: "nod", at: "Dad", when: 1 })).toContain("at: only for offer, give, take, tap, insert, check, show, look, lean-in, hit, point");
	expect(problem({ who: "Dad", do: "wave", when: 1 }, { who: "Ann", do: "give", when: 1.5 })).toContain("Dad still does wave until 2.4 s");
	// An offer lasts until it is taken; only an end that was asked for stays.
	const taken = read([{ who: "Ann", do: "offer", when: 1 }, { who: "Dad", do: "take", when: 1.7 }]);
	expect([taken.problems, taken.animation.scenes[0].actions[0].to]).toEqual([[], 1.7]);
	const typed = read([{ who: "Dad", do: "take", when: 2.6 }, { who: "Dad", do: "type", when: 3.2, until: 5.4 }]);
	expect([typed.problems, typed.animation.scenes[0].actions[1].from]).toEqual([[], 3.5]);
	expect(problem({ who: "Dad", do: "take", when: 2.6 }, { who: "Dad", do: "type", when: 2.8, until: 5.4 })).toContain("Dad still does take until 3.5 s");
	expect(problem({ who: "Ann", do: "offer", when: 1, until: 3 }, { who: "Dad", do: "take", when: 1.7 })).toContain("Ann still does offer until 3.0 s");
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

test("whoever types with a phone in the hand types on it and looks at it, not on a keyboard in the air", () => {
	const type = { who: "Ann", do: "type", when: 1, until: 4 }, { person, notes } = built([type]), ann = person("Ann"), at = (path: string, time: number) => Number(valueAt(ann, path, time) ?? 0);
	expect(notes).toEqual([]);
	expect(at("part.Head.rotationX", 2.5)).toBeGreaterThan(15);
	// Its screen is on her side, and only while she types.
	expect([0.5, 2.5, 5.5].map((time) => Math.abs(Math.round(at("part.Phone.rotationZ", time))))).toEqual([0, 180, 0]);
	// The hand that holds it is calm, the other one goes over the keys.
	const way = (joint: string) => { let sum = 0; for (let time = 2; time < 3.6; time += 1 / RATE) sum += Math.abs(at(`part.${joint}.rotationX`, time + 1 / RATE) - at(`part.${joint}.rotationX`, time)); return sum; };
	expect(way("ForearmL")).toBeGreaterThan(way("ForearmR") * 2);
	const { person: bare } = built([type], { cast: [{ who: "Ann", at: "left" }, cast[1]] });
	expect(Number(valueAt(bare("Ann"), "part.Head.rotationX", 2.5))).toBeLessThan(15);
});

test("a handover told from both sides happens once, and the face that came with it stays", () => {
	const told = read([{ who: "Ann", do: "give", when: 1 }, { who: "Dad", do: "take", when: 1.2, face: "happy" }]);
	expect(told.problems).toEqual([]);
	expect(told.animation.scenes[0].actions.map(({ who, do: does, face }) => [who, does, face])).toEqual([["Ann", "give", undefined], ["Dad", "feel", "happy"]]);
	// Something else in that hand by then is not what was given.
	expect(read([{ who: "Ann", do: "give", when: 1 }, { who: "Dad", do: "put-away", when: 2.5 }, { who: "Dad", do: "take-out", what: "Cup", when: 3 }, { who: "Dad", do: "take", when: 4 }]).problems.join()).toContain("Ann holds nothing at 4.0 s to take");
});

test("what is told about a shot does not lead back to the same complaint, and a far shot does not stay while people talk (L062)", () => {
	const wide = { cast: [{ who: "Ann", at: "off-left" }, { who: "Dad", at: "off-right" }] }, waves = [{ who: "Dad", do: "wave", when: 3.4 }];
	// Too far apart for one close shot: that is not the advice, neither before it was tried nor after it.
	for (const on of ["Ann", ["Ann", "Dad"]]) {
		const [told, ...more] = built(waves, { ...wide, shots: [{ shot: "two" }, { shot: "close", on, when: 3, move: "in" }] }).unseen;
		expect(more).toEqual([]);
		expect(told).toContain('scenes[0].shots add {"shot":"close","on":"Dad"} with the "when" of that wave');
	}
	expect(built([], { shots: [{ shot: "far", move: "still" }] }).unseen).toEqual(['0–6 s: the far shot stays for 6.0 s, too far away to see who speaks. In scenes[0].shots add {"shot":"close","on":"Dad","when":"sure"}.']);
	expect(built([], { shots: [{ shot: "far" }, { shot: "close", on: "Dad", when: "sure" }] }).unseen).toEqual([]);
});

test("a hand shot of two goes along with what is handed over, and it is never the advice to give it both of them (L064)", () => {
	const takes = [{ who: "Ann", do: "offer", when: 1 }, { who: "Dad", do: "take", when: 2.4 }, { who: "Dad", do: "check", when: 3.6 }], shot = (on: string | string[]) => ({ shots: [{ shot: "hand", on, move: "still" }] });
	const { shots, unseen, notes, person } = built(takes, shot(["Ann", "Dad"])), alone = built(takes, shot("Ann")), at = (of: typeof person, time: number) => Number(valueAt(of("Camera 1: hand"), "transform.positionX", time)), dad = Number(valueAt(person("Dad"), "transform.positionX", 4.5));
	expect([shots[0].on, unseen, notes]).toEqual([["Ann", "Dad"], [], []]);
	// Until then it is on the hand that holds it out, and after that on the one that took it.
	expect(at(person, 1)).toBeCloseTo(at(alone.person, 1), 0);
	expect(Math.abs(at(person, 4.5) - dad)).toBeLessThan(Math.abs(at(alone.person, 4.5) - dad) - 60);
	for (let time = 0; time < 5.5; time += 1 / 30) expect(Math.abs(at(person, time + 1 / 30) - at(person, time))).toBeLessThan(50);
	expect(alone.unseen).toEqual(['3.6 s: nobody sees Dad check, as the hand shot from 0 s shows only Ann. In scenes[0].shots add {"shot":"close","on":"Dad"} with the "when" of that check.']);
});

test("something done outside the picture is told with the shot that shows it, and a planned shot shows it (L035)", () => {
	const peeks = [{ who: "Dad", do: "lean-in", when: 3.4 }], close = (on: string | string[]) => ({ shots: [{ shot: "two" }, { shot: "close", on, when: 3 }] });
	expect(built(peeks, close("Ann")).unseen).toEqual(['3.4 s: nobody sees Dad lean-in, as the close shot from 3 s shows only Ann. In scenes[0].shots give that shot "on": ["Ann","Dad"].']);
	expect(built(peeks, close(["Ann", "Dad"])).unseen).toEqual([]);
	expect(built(peeks, close("Dad")).unseen).toEqual([]);
	// Where somebody looks need not be seen.
	expect(built([{ who: "Dad", do: "look", when: 3.4 }], close("Ann")).unseen).toEqual([]);
	// Nobody chose the shots: the one of whoever speaks shows the other one as well.
	const { unseen, shots } = built([{ who: "Ann", do: "shrug", when: 3.8 }]);
	expect(unseen).toEqual([]);
	expect(shots.findLast(({ at }) => at <= 3.8)!.on).toContain("Ann");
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
		const { scenes, notes, shots } = buildAnimation(animation, { canvas, assets: { ...assets, character: (name: string) => ({ mediaId: name, own }) }, id: "a" });
		expect([large, long, notes]).toEqual([large, long, []]);
		// Over the shoulder of a large head, there is only that head.
		expect(shots.some(({ shot }) => shot === "over-shoulder")).toBe(large === 1);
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

test("heads do not go into each other while they lean, and whoever sits does not move for it", () => {
	const skull = { from: [-0.45, 0, -0.4] as Vec3, to: [0.45, 0.75, 0.45] as Vec3 };
	const meet = (stays: boolean) => {
		const people = [{ x: -0.5, turned: 90 }, { x: 0.5, turned: -90 }].map(({ x, turned: way }, i) => ({ body: new Body(4, { x, z: 0, turned: way }, {}, i, { skull }), stays: () => stays && !i }));
		for (const { body } of people) body.lean([[1.5, { chest: [25, 0, 0] }], [3, {}]]);
		keepApart(people);
		return people.map(({ body }) => (time: number) => body.placed("Head", Math.round(time * RATE)).place);
	};
	const [one, other] = meet(false);
	// 0.45 from the neck to the front of each.
	expect(other(2)[0] - one(2)[0]).toBeGreaterThan(0.85);
	const [seated, stands] = meet(true), before = seated(0.2)[0];
	expect(stands(2)[0] - seated(2)[0]).toBeGreaterThan(0.85);
	expect(Math.abs(seated(3.8)[0] - before)).toBeLessThan(0.06);
	expect(stands(2)[0] - other(2)[0]).toBeGreaterThan(0.1);
});

test("a phone is read with its screen to the eyes, and still looks like a phone", () => {
	const { person, notes } = built([{ who: "Ann", do: "check", when: 1, until: 4 }]), ann = person("Ann"), tilt = Math.abs(Number(valueAt(ann, "part.Phone.rotationX", 2.5)));
	expect(notes).toEqual([]);
	expect(tilt).toBeGreaterThan(5);
	expect(tilt).toBeLessThanOrEqual(50);
	expect(Math.abs(Number(valueAt(ann, "part.Phone.rotationX", 5.8)))).toBeLessThan(2);
});
