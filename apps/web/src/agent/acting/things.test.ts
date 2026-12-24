import { expect, test } from "bun:test";
import { inHand, propSpace } from "@/model3d/blocky-props";
import { emptyGeometry, GlbWriter } from "@/model3d/glb-writer";
import { readOwnThing } from "@/model3d/own-thing";
import { pinchOf } from "@/model3d/pinch";
import { CANVAS_UNITS } from "@/space3d/units";
import type { AgentElement } from "../elements";
import { back, BLOCKY_RIG, minus, size, turnOf, turned, type Vec3 } from "./rig";
import { buildAnimation, readAnimation, readThings, thingsHeld } from "./script";

/** A box as a file: its size and where its middle is, in the file's units. */
function boxFile([width, height, depth]: Vec3, middle: Vec3 = [0, height / 2, 0]): Uint8Array {
	const file = new GlbWriter(), geometry = emptyGeometry();
	for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) { geometry.pos.push(x, y, z); geometry.normal.push(0, 0, 1); geometry.uv.push(0, 0); }
	geometry.idx.push(0, 1, 2, 5, 6, 7);
	return file.finish({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: "Box", mesh: 0, translation: middle, scale: [width, height, depth] }], meshes: [{ primitives: [file.primitive(geometry, 0)] }], materials: [{}] });
}
const ticket = readOwnThing(boxFile([0.2, 0.36, 0.01])), machine = readOwnThing(boxFile([0.8, 1.7, 0.6], [2, 0.85, 1]), { stands: true });
const canvas = { width: 1080, height: 1920 }, pixels = canvas.height / CANVAS_UNITS;
const assets = { character: (name: string) => ({ mediaId: name }), place: (name: string) => ({ mediaId: name }), sky: (name: string) => ({ mediaId: name }), thing: (name: string) => ({ mediaId: name, own: name === "Ticket" ? ticket : machine }) };
const read = (scene: object) => readAnimation({ scenes: [{ place: "yard", ...scene }] }, ["Ann", "Dad"], { heard: null, length: 7, things: ["Ticket", "Machine"] });
const built = (scene: object) => {
	const { animation, problems } = read(scene);
	expect(problems).toEqual([]);
	const { scenes, notes } = buildAnimation(animation, { canvas, assets, id: "a" });
	return { notes, clips: scenes[0].compound!.elements!, animation };
};
const valueAt = ({ keyframes = [], params = {}, model3d }: AgentElement, path: string, time: number) => {
	const keys = keyframes.filter((key) => key.path === path), next = keys.findIndex((key) => key.time > time);
	if (!keys.length) return Number(params[path] ?? model3d?.params?.[path] ?? 0);
	if (next <= 0) return Number(keys.at(next < 0 ? -1 : 0)!.value);
	const [a, b] = [keys[next - 1], keys[next]];
	return Number(a.value) + ((Number(b.value) - Number(a.value)) * (time - a.time)) / (b.time - a.time);
};
/** Where a place of the file is in the scene, as the clip has it. */
const placeOn = (clip: AgentElement, at: Vec3, time: number): Vec3 => {
	const turn = turnOf(...(["X", "Y", "Z"].map((axis) => valueAt(clip, `rotation${axis}`, time)) as Vec3)), scale = Number(clip.model3d!.params!.modelScale), [x, y, z] = ["X", "Y", "Z"].map((axis) => valueAt(clip, `transform.position${axis}`, time) / pixels);
	const [a, b, c] = turned(turn, at.map((value) => value * scale) as Vec3);
	return [x + a, -y + b, z + c];
};

test("a thing of any file is found out: its size, its units, and how it lies in a hand", () => {
	expect(ticket.scale).toBe(1);
	expect(machine.size.map((side) => Math.round(side * 100) / 100)).toEqual([0.8, 1.7, 0.6]);
	machine.foot.forEach((value, i) => expect(value).toBeCloseTo([2, 0, 1][i]));
	// Flat: in front of the fist as a phone is.
	expect(ticket.space.to[1]).toBeCloseTo(propSpace("Phone").to[1], 5);
	// A stick goes through the fist.
	const stick = readOwnThing(boxFile([0.05, 0.9, 0.05]));
	expect([stick.space.from[1] < -0.06, stick.space.to[1] > -0.06, stick.space.from[2] < 0]).toEqual([true, true, true]);
	// Centimetres, and what is asked for.
	expect(readOwnThing(boxFile([20, 38, 1])).size[1]).toBeCloseTo(0.38);
	expect(readOwnThing(boxFile([20, 38, 1]), { size: 0.5 }).size[1]).toBeCloseTo(0.5);
});

test("a thing goes from hand to hand as one clip, upright, without a jump, its front to who gets it", () => {
	const { clips, notes, animation } = built({ cast: [{ who: "Ann", at: "left", holds: "ticket" }, { who: "Dad", at: "right" }], actions: [{ who: "Ann", do: "offer", when: 1 }, { who: "Dad", do: "take", when: 3 }, { who: "Dad", do: "check", when: 4.5 }] });
	expect(notes).toEqual([]);
	expect([...thingsHeld(animation)]).toEqual(["Ticket"]);
	const mine = clips.filter(({ name }) => name === "Ticket");
	expect(mine).toHaveLength(1);
	const [clip] = mine, top = (time: number) => placeOn(clip, [0, 0.36, 0], time), foot = (time: number) => placeOn(clip, [0, 0, 0], time), front = (time: number) => minus(placeOn(clip, [0, 0.18, 1], time), placeOn(clip, [0, 0.18, 0], time));
	expect([clip.start, clip.duration]).toEqual([0, 7]);
	for (const time of [2.4, 3.3, 4]) expect(top(time)[1] - foot(time)[1]).toBeGreaterThan(0.2);
	// Held out from the left to the right, its front goes ahead; the other one then sees that same side.
	expect(front(2.4)[0]).toBeGreaterThan(0.5);
	expect(front(4)[0]).toBeGreaterThan(0.5);
	// To read it, they half turn to the viewer; its front still looks at them.
	const [ahead, up, back] = front(5.8);
	expect([ahead * 0.64 + back * 0.77 < 0, up > 0.5, Math.hypot(ahead, up, back)]).toEqual([true, true, expect.closeTo(1)]);
	for (let time = 0.1; time < 6.9; time += 1 / 30) expect([time, size(minus(foot(time + 1 / 30), foot(time))) < 0.42]).toEqual([time, true]);
	// Nothing is written on the characters for it.
	expect(clips.flatMap(({ keyframes = [] }) => keyframes).some(({ path }) => /Ticket|^thing/.test(path))).toBe(false);
});

test("what stands on the palm or hangs from the hand stays upright from hand to hand, and any side of a file can be its front", () => {
	const lies = boxFile([0.26, 0.01, 0.17]), card = readOwnThing(lies, { front: "top" });
	[0.26, 0.17, 0.01].forEach((side, i) => expect(card.size[i]).toBeCloseTo(side));
	expect(readOwnThing(boxFile([0.1, 0.4, 0.3]), { front: "right" }).size.map((side) => Math.round(side * 10) / 10)).toEqual([0.3, 0.4, 0.1]);
	for (const [grip, box] of [["palm", [0.3, 0.2, 0.3]], ["hang", [0.3, 0.5, 0.1]]] as const) {
		const own = readOwnThing(boxFile([...box]), { grip }), { animation } = read({ cast: [{ who: "Ann", at: "left", holds: "Ticket" }, { who: "Dad", at: "right" }], actions: [{ who: "Ann", do: "offer", when: 1 }, { who: "Dad", do: "take", when: 3 }] });
		const { scenes, notes } = buildAnimation(animation, { canvas, assets: { ...assets, thing: () => ({ mediaId: "t", own }) }, id: "a" }), clips = scenes[0].compound!.elements!, [clip] = clips.filter(({ name }) => name === "Ticket");
		expect(notes).toEqual([]);
		const top = (time: number) => placeOn(clip, [0, box[1], 0], time), foot = (time: number) => placeOn(clip, [0, 0, 0], time);
		for (const time of [0.5, 2.4, 3.3, 3.6, 5]) { const [x, y, z] = minus(top(time), foot(time)); expect([time, y > box[1] * 0.97, Math.hypot(x, z) < 0.05]).toEqual([time, true, true]); }
		for (let time = 0.1; time < 6.9; time += 1 / 30) expect([time, size(minus(foot(time + 1 / 30), foot(time))) < 0.42]).toEqual([time, true]);
		// From Ann, on the left, to Dad.
		expect(foot(5)[0]).toBeGreaterThan(foot(0.5)[0] + 0.4);
		// Who took it sees the side that was held out, then turns its front away from themselves again.
		const front = (time: number) => minus(placeOn(clip, [0, 0, 0.1], time), foot(time));
		expect(front(6.5)[2]).toBeGreaterThan(0.05);
	}
	expect(readThings([{ name: "Cake", model: "a.glb", grip: "palm", at: 0, front: "back" }], []).things).toEqual([{ name: "Cake", model: "a.glb", grip: "palm", at: 0, front: "back" }]);
	expect(readThings([{ name: "Cake", model: "a.glb", grip: "plam", at: 3, front: "up" }], []).problems.map((problem) => problem.slice(0, 16))).toEqual(["things[0].at: how", "things[0].grip: ", "things[0].front:"].map((each) => each.slice(0, 16)));
});

test("a small card comes out over the hand that holds its edge, and a larger one stays where it was", () => {
	const over = (height: number, more: object = {}) => { const { space } = readOwnThing(boxFile([0.26, height, 0.01]), more); return space.to[2] + inHand(space, { hand: 0.25, fingers: true }).shift[2]; };
	expect(over(0.17)).toBeGreaterThan(0.18);
	expect(over(0.4)).toBeCloseTo(0.4 - 1 / 16);
	expect(over(0.17, { at: 0.5 })).toBeCloseTo(0.085);
});

test("whoever taps a machine stands before it, turned to it, and the camera sees both from the side", () => {
	const { animation } = read({ cast: [{ who: "Ann", at: "middle" }, { who: "Dad", at: "left" }], things: [{ what: "Machine", at: "right" }], actions: [{ who: "Ann", do: "tap", at: "Machine", when: 1.5, until: 3 }, { who: "Ann", do: "look", at: "Dad", when: 4 }], shots: [{ shot: "close", on: "Ann", when: 0 }, { shot: "close", on: "Ann", when: 1.4 }, { shot: "close", on: "Ann", when: 3.5 }] });
	const { scenes, notes } = buildAnimation(animation, { canvas, assets, id: "a" }), clips = scenes[0].compound!.elements!, named = (name: string) => clips.find((clip) => clip.name === name)!;
	expect(notes).toEqual([]);
	const ann = named("Ann"), foot = placeOn(named("Machine"), [2, 0, 1], 0), place = (time: number) => ["X", "Z"].map((axis) => valueAt(ann, `transform.position${axis}`, time) / pixels), [x, z] = place(2.4);
	const way = [foot[0] - x, foot[2] - z], heading = (valueAt(ann, "rotationY", 2.4) * Math.PI) / 180;
	// She faces it, with an arm's length between them.
	expect((way[0] * Math.sin(heading) + way[1] * Math.cos(heading)) / Math.hypot(...way)).toBeGreaterThan(0.75);
	expect([Math.hypot(...way) > 0.5, Math.hypot(...way) < 1.6]).toEqual([true, true]);
	// The second shot looks across, from the viewer's side, at a spot between the two.
	const camera = clips.filter(({ name }) => name.startsWith("Camera"))[1], orbit = (Number(camera.graphic!.params!.cameraOrbit) * Math.PI) / 180;
	expect(Math.abs(way[0] * Math.sin(orbit) + way[1] * Math.cos(orbit)) / Math.hypot(...way)).toBeLessThan(0.65);
	expect(Math.cos(orbit)).toBeGreaterThan(0);
	expect(Math.abs(Number(camera.params!["transform.positionX"]) / pixels - x)).toBeGreaterThan(0.1);
	// Dad is behind her by then: the head comes round with the body.
	for (let time = 0.1; time < 6.9; time += 1 / 30) expect([time, Math.abs(valueAt(ann, "part.Head.rotationY", time + 1 / 30) - valueAt(ann, "part.Head.rotationY", time)) < 25]).toEqual([time, true]);
});

test("a card is held between thumb and fingers: its front to who reads it, then to who gets it, and the wrist does the turning", () => {
	const pinch = pinchOf([[0, -0.12, 0.07], [0, -0.2, 0.07]], [[0.015, -0.05, 0.075], [0.026, -0.08, 0.125]], 0.035)!, joints = new Set([...Object.keys(BLOCKY_RIG.joints), "IndexR", "IndexR2", "ThumbR", "ThumbR2"]);
	const own = { joints, neck: 1.5, hips: 0.75, head: 1, rig: { ...BLOCKY_RIG, hand: 0.24, fingers: true, pinch } }, card = readOwnThing(boxFile([0.17, 0.107, 0.005]));
	expect([card.space.pinch, readOwnThing(boxFile([0.17, 0.107, 0.005]), { grip: "edge" }).space.pinch, ticket.space.pinch, readOwnThing(boxFile([0.2, 0.36, 0.01]), { grip: "pinch" }).space.pinch]).toEqual([true, undefined, undefined, true]);
	const { animation } = read({ cast: [{ who: "Ann", at: "left", holds: "Ticket" }, { who: "Dad", at: "right" }], actions: [{ who: "Ann", do: "check", when: 0.6 }, { who: "Ann", do: "offer", when: 2 }, { who: "Dad", do: "take", when: 3.4 }, { who: "Dad", do: "check", when: 4.8 }] });
	const { scenes, notes } = buildAnimation(animation, { canvas, assets: { ...assets, character: (name: string) => ({ mediaId: name, own }), thing: () => ({ mediaId: "t", own: card }) }, id: "a" }), clips = scenes[0].compound!.elements!, named = (name: string) => clips.find((clip) => clip.name === name)!, [clip, ann, dad] = ["Ticket", "Ann", "Dad"].map(named);
	expect(notes).toEqual([]);
	const middle = (time: number) => placeOn(clip, [0, 0.0535, 0], time), front = (time: number) => minus(placeOn(clip, [0, 0.0535, 1], time), middle(time));
	const from = (who: AgentElement, time: number): Vec3 => { const [x, y, z] = middle(time); return turned(back(turnOf(0, valueAt(who, "rotationY", time), 0)), [valueAt(who, "transform.positionX", time) / pixels - x, 1.6 - y, valueAt(who, "transform.positionZ", time) / pixels - z]); };
	const looksAt = (who: AgentElement, time: number) => { const way = from(who, time), [x, y, z] = turned(back(turnOf(0, valueAt(who, "rotationY", time), 0)), front(time)); return (x * way[0] + y * way[1] + z * way[2]) / size(way); };
	expect([looksAt(ann, 1.7) > 0.7, looksAt(dad, 3.1) > 0.4, looksAt(dad, 6) > 0.7]).toEqual([true, true, true]);
	for (let time = 0.1; time < 6.9; time += 1 / 30) expect([time, size(minus(middle(time + 1 / 30), middle(time))) < 0.25]).toEqual([time, true]);
	// No further than a wrist goes, and it does go somewhere.
	const wrist = (who: AgentElement, time: number) => { const m = turnOf(...(["X", "Y", "Z"].map((axis) => valueAt(who, `part.HandR.rotation${axis}`, time)) as Vec3)); return (Math.acos(Math.max(-1, Math.min(1, (m[0] + m[4] + m[8] - 1) / 2))) * 180) / Math.PI; };
	for (const who of [ann, dad]) { const all = Array.from({ length: 200 }, (_, i) => wrist(who, i / 30)); expect([Math.max(...all) > 20, Math.max(...all) < 108]).toEqual([true, true]); }
});

test("it is there only while it is out", () => {
	const { clips } = built({ cast: [{ who: "Ann", at: "left" }], actions: [{ who: "Ann", do: "take-out", what: "Ticket", when: 1 }, { who: "Ann", do: "put-away", when: 3 }, { who: "Ann", do: "take-out", what: "Ticket", when: 5 }] });
	expect(clips.filter(({ name }) => name === "Ticket").map(({ start, duration }) => [start, duration].map((value) => Math.round(Number(value) * 10) / 10))).toEqual([[1.1, 2], [5.1, 1.9]]);
});

test("a thing that stands there is on the floor of its spot, and a finger taps its front", () => {
	const { clips, notes } = built({ cast: [{ who: "Ann", at: "front", faces: "back" }], things: [{ what: "Machine", at: "middle" }], actions: [{ who: "Ann", do: "tap", at: "Machine", when: 2 }, { who: "Ann", do: "look", at: "machine", when: 4 }] });
	expect(notes).toEqual([]);
	const clip = clips.find(({ name }) => name === "Machine")!, [x, y, z] = placeOn(clip, [2, 0, 1], 0);
	expect([x, y].map((value) => Math.abs(Math.round(value * 100)))).toEqual([0, 0]);
	const ann = clips.find(({ name }) => name === "Ann")!;
	expect(valueAt(ann, "transform.positionZ", 2) / pixels).toBeGreaterThan(z + 0.3);
	expect(valueAt(ann, "part.ArmR.rotationX", 2)).toBeLessThan(-30);
});

test("what cannot be is told with what to do", () => {
	expect(readThings([{ name: "Phone", model: "a.glb" }, { name: "Ann", model: "a.glb" }, { name: "Box" }, { name: "Bag", model: "b.glb", size: 90, colour: 1 }], ["Ann"]).problems).toEqual([
		"things[0]: another name than Phone, which is a thing that is there already", "things[1]: another name than Ann, which is taken", "things[2]: model is a GLB under the agent files folder, or the name of a media of the project",
		"things[3] has no colour: it takes name, model, size, grip, at, front", "things[3]: size is how long its longest side is, 0.02 to 30; a person is 1.9 tall, a phone 0.38",
	]);
	const cast = [{ who: "Ann", at: "left", holds: "Ticket" }, { who: "Dad", at: "right" }], problem = (scene: object) => read({ cast, ...scene }).problems.join("\n");
	expect(problem({ actions: [{ who: "Dad", do: "take-out", what: "Ticket", when: 1 }] })).toBe("scenes[0].actions[0]: there is one Ticket, and Ann has it at 1.0 s");
	expect(problem({ things: [{ what: "Machine", at: "left" }] })).toBe("scenes[0].things[0].at: Ann stands at left already");
	expect(problem({ things: [{ what: "Ticket", at: "back" }] })).toContain("there is one Ticket");
	expect(problem({ cast: [{ who: "Ann", at: "left", holds: "Tiket" }] })).toContain("did you mean Ticket?");
	expect(() => readOwnThing(new GlbWriter().finish({ asset: { version: "2.0" }, scenes: [{ nodes: [0] }], nodes: [{}] }))).toThrow("shows nothing");
});
