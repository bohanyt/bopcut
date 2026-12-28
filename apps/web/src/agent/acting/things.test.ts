import { expect, test } from "bun:test";
import { inHand, propSpace } from "@/model3d/blocky-props";
import { emptyGeometry, GlbWriter } from "@/model3d/glb-writer";
import { readStanding } from "@/model3d/own-character";
import { type OwnThing, readOwnThing } from "@/model3d/own-thing";
import { pinchOf } from "@/model3d/pinch";
import { depthIn } from "@/model3d/trunk";
import { CANVAS_UNITS } from "@/space3d/units";
import type { AgentElement } from "../elements";
import { add, after, back, BLOCKY_RIG, minus, size, turnOf, turned, type Vec3 } from "./rig";
import { buildAnimation, readAnimation, readThings, thingsHeld } from "./script";
import { cameraClips, type Person, viewOf } from "./shots";
import { between, meets, solidOf } from "./sight";
import { placingOf } from "./stage";
import { bareOf, type Player } from "./together";

/** A box as a file: its size and where its middle is, in the file's units. */
function boxFile([width, height, depth]: Vec3, middle: Vec3 = [0, height / 2, 0], rotation = [0, 0, 0, 1]): Uint8Array {
	const file = new GlbWriter(), geometry = emptyGeometry();
	for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) { geometry.pos.push(x, y, z); geometry.normal.push(0, 0, 1); geometry.uv.push(0, 0); }
	geometry.idx.push(0, 1, 2, 5, 6, 7);
	return file.finish({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: "Box", mesh: 0, translation: middle, rotation, scale: [width, height, depth] }], meshes: [{ primitives: [file.primitive(geometry, 0)] }], materials: [{}] });
}
const ticket = readOwnThing(boxFile([0.2, 0.36, 0.01])), machine = readOwnThing(boxFile([0.8, 1.7, 0.6], [2, 0.85, 1]), { stands: true });
const canvas = { width: 1080, height: 1920 }, pixels = canvas.height / CANVAS_UNITS;
const assets = { character: (name: string) => ({ mediaId: name }), place: (name: string) => ({ mediaId: name }), sky: (name: string) => ({ mediaId: name }), thing: (name: string) => ({ mediaId: name, own: name === "Ticket" ? ticket : machine }) };
const read = (scene: object) => readAnimation({ scenes: [{ place: "yard", ...scene }] }, ["Ann", "Dad"], { heard: null, length: 7, things: ["Ticket", "Machine"] });
const built = (scene: object) => {
	const { animation, problems } = read(scene);
	files = { Ticket: ticket, Machine: machine };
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
/** The files of the scene that was made last. */
let files: Record<string, OwnThing> = { Ticket: ticket, Machine: machine };
/** Where a place of the file is in the scene, as the clip has it: turned and grown about the top node of the file. */
const placeOn = (clip: AgentElement, at: Vec3, time: number): Vec3 => {
	const { top } = files[clip.name!], turn = after(top.turn, after(turnOf(...(["X", "Y", "Z"].map((axis) => valueAt(clip, `rotation${axis}`, time)) as Vec3)), back(top.turn))), scale = Number(clip.model3d!.params!.modelScale), [x, y, z] = ["X", "Y", "Z"].map((axis) => valueAt(clip, `transform.position${axis}`, time) / pixels);
	const [a, b, c] = add(top.place, turned(turn, minus(at, top.place)), scale);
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
	files = { Ticket: card };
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

test("a book is held out level, its other end is taken, and it stays level on its way", () => {
	const pinch = pinchOf([[0, -0.12, 0.07], [0, -0.2, 0.07]], [[0.015, -0.05, 0.075], [0.026, -0.08, 0.125]], 0.035)!, joints = new Set([...Object.keys(BLOCKY_RIG.joints), "IndexR", "IndexR2", "ThumbR", "ThumbR2"]);
	const own = { joints, neck: 1.5, hips: 0.75, head: 1, rig: { ...BLOCKY_RIG, hand: 0.24, fingers: true, pinch } }, book = readOwnThing(boxFile([0.3, 0.22, 0.04]), { grip: "level" });
	const { animation, problems } = read({ cast: [{ who: "Ann", at: "left", holds: "Ticket" }, { who: "Dad", at: "right" }], actions: [{ who: "Ann", do: "offer", when: 1 }, { who: "Dad", do: "take", when: 2.4 }, { who: "Dad", do: "check", when: 4.5 }] });
	const { scenes, notes } = buildAnimation(animation, { canvas, assets: { ...assets, character: (name: string) => ({ mediaId: name, own }), thing: () => ({ mediaId: "t", own: book }) }, id: "a" }), clips = scenes[0].compound!.elements!, named = (name: string) => clips.find((clip) => clip.name === name)!, [clip, ann, dad] = ["Ticket", "Ann", "Dad"].map(named);
	files = { Ticket: book };
	expect([problems, notes, clips.filter(({ name }) => name === "Ticket").length]).toEqual([[], [], 1]);
	const at = (x: number, time: number) => placeOn(clip, [x, 0.11, 0], time), front = (time: number) => minus(placeOn(clip, [0, 0.11, 1], time), at(0, time));
	const off = (who: AgentElement, place: Vec3, time: number) => Math.hypot(place[0] - valueAt(who, "transform.positionX", time) / pixels, place[2] - valueAt(who, "transform.positionZ", time) / pixels);
	// As level as a wrist lets it be, while it is held out and when it is taken.
	for (const time of [1.9, 2.3, 2.85, 3]) expect([time, Math.abs(front(time)[1]) > 0.8]).toEqual([time, true]);
	// The end that is free is the one that Dad gets.
	const near = [0.15, -0.15].sort((a, b) => off(ann, at(a, 2.2), 2.2) - off(ann, at(b, 2.2), 2.2))[0];
	expect([off(dad, at(-near, 2.2), 2.2) < off(dad, at(near, 2.2), 2.2), off(dad, at(-near, 3), 3) < off(dad, at(near, 3), 3)]).toEqual([true, true]);
	for (let time = 0.1; time < 6.9; time += 1 / 30) expect([time, size(minus(at(0, time + 1 / 30), at(0, time))) < 0.35, size(minus(front(time + 1 / 30), front(time))) < 0.6]).toEqual([time, true, true]);
});

test("what is shown has its front to the viewer, then its back, then its front to a person, and the hand never lets go of it", () => {
	const pinch = pinchOf([[0, -0.12, 0.07], [0, -0.2, 0.07]], [[0.015, -0.05, 0.075], [0.026, -0.08, 0.125]], 0.035)!, joints = new Set([...Object.keys(BLOCKY_RIG.joints), "IndexR", "IndexR2", "ThumbR", "ThumbR2"]);
	const own = { joints, neck: 1.5, hips: 0.75, head: 1, rig: { ...BLOCKY_RIG, hand: 0.24, fingers: true, pinch } }, scene = { cast: [{ who: "Ann", at: "left", holds: "Ticket" }, { who: "Dad", at: "right" }], actions: [{ who: "Ann", do: "check", when: 0.4 }, { who: "Ann", do: "show", back: true, when: 1.4 }, { who: "Ann", do: "show", at: "Dad", when: 5 }] };
	const { animation, problems } = read(scene);
	// A card in the fingers, and a thicker thing in a hand without any.
	for (const [thing, character] of [[readOwnThing(boxFile([0.17, 0.107, 0.005])), own], [readOwnThing(boxFile([0.2, 0.36, 0.1])), undefined]] as const) {
		const { scenes, notes } = buildAnimation(animation, { canvas, assets: { ...assets, character: (name: string) => ({ mediaId: name, ...(character && { own: character }) }), thing: () => ({ mediaId: "t", own: thing }) }, id: "a" }), clips = scenes[0].compound!.elements!, named = (name: string) => clips.find((clip) => clip.name === name)!, [clip, ann, dad] = ["Ticket", "Ann", "Dad"].map(named);
		files = { Ticket: thing };
		expect([problems, notes]).toEqual([[], []]);
		const [, high] = minus(thing.space.to, thing.space.from), at = (time: number) => placeOn(clip, [0, high / 2, 0], time), side = (way: Vec3, time: number) => minus(placeOn(clip, add([0, high / 2, 0], way), time), at(time));
		const front = (time: number) => side([0, 0, 1], time), up = (time: number) => side([0, 1, 0], time)[1];
		expect([2.4, 4.8].map((time) => [front(time)[2] > 0.8, up(time) > 0.9])).toEqual([[true, true], [true, true]]);
		expect([front(3.4)[2] < -0.8, up(3.4) > 0.9]).toEqual([true, true]);
		// To Dad, and still not away from the viewer.
		const [x, , z] = front(6.3);
		expect([Math.sign(x) === Math.sign(valueAt(dad, "transform.positionX", 6.3) - valueAt(ann, "transform.positionX", 6.3)), Math.abs(x) > 0.5, z > 0.2]).toEqual([true, true, true]);
		for (let time = 1; time < 6.9; time += 1 / 30) expect([time, size(minus(at(time + 1 / 30), at(time))) < 0.25, size(minus(front(time + 1 / 30), front(time))) < 0.6]).toEqual([time, true, true]);
	}
});

test("showing something needs something in the hand, and somebody who is there", () => {
	const told = (action: object, holds?: string) => read({ cast: [{ who: "Ann", at: "left", ...(holds && { holds }) }, { who: "Dad", at: "right" }], actions: [{ who: "Ann", when: 1, ...action }] }).problems.join(" ");
	expect(told({ do: "show" })).toContain("Ann holds nothing at 1.0 s");
	expect(told({ do: "show", at: "Bob" }, "Ticket")).toContain('nobody called "Bob" is there to show it to. Pick one of Dad, camera');
	expect(told({ do: "check", back: true }, "Ticket")).toContain(".back");
	expect([told({ do: "show" }, "Ticket"), told({ do: "show", at: "camera", back: true }, "Ticket")]).toEqual(["", ""]);
});

/** A machine of two boxes, off the middle of its file: a body, and a slot and a door on its front and its side. */
const cabinet = (() => {
	const file = new GlbWriter(), geometry = emptyGeometry();
	for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) { geometry.pos.push(x, y, z); geometry.normal.push(0, 0, 1); geometry.uv.push(0, 0); }
	geometry.idx.push(0, 1, 2, 5, 6, 7);
	return file.finish({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: "Cabinet", translation: [1, 0, 0], children: [1, 2, 3] }, { mesh: 0, translation: [0, 0.9, 0], scale: [0.8, 1.8, 0.6] }, { name: "Slot_front", mesh: 0, translation: [0.1, 1.2, 0.3], scale: [0.2, 0.04, 0.02] }, { name: "Door", mesh: 0, translation: [-0.4, 0.8, 0], scale: [0.02, 0.6, 0.3] }], meshes: [{ primitives: [file.primitive(geometry, 0)] }], materials: [{}] } as never);
})();
const cabinetOwn = readOwnThing(cabinet, { stands: true }), partNames = [...cabinetOwn.parts!.keys()];
const withCabinet = (scene: object, held = ticket, more: object = {}) => {
	const { animation, problems } = readAnimation({ scenes: [{ place: "yard", cast: [{ who: "Ann", at: "middle", holds: "Ticket" }, { who: "Dad", at: "left" }], things: [{ what: "Machine", at: "right" }], ...scene }] }, ["Ann", "Dad"], { heard: null, length: 7, things: ["Ticket", "Machine"], partsOf: (thing) => (thing === "Machine" ? partNames : []) });
	const build = () => { files = { Ticket: held, Machine: cabinetOwn }; const { scenes, notes } = buildAnimation(animation, { canvas, assets: { ...assets, thing: (name: string) => ({ mediaId: name, own: name === "Ticket" ? held : cabinetOwn }), ...more }, id: "a" }), clips = scenes[0].compound!.elements!; return { notes, clips, named: (name: string) => clips.find((clip) => clip.name === name)! }; };
	return { problems, animation, build };
};

test("what is held goes into a part of a machine: level, straight, and gone when it is in", () => {
	const pinch = pinchOf([[0, -0.12, 0.07], [0, -0.2, 0.07]], [[0.015, -0.05, 0.075], [0.026, -0.08, 0.125]], 0.035)!, joints = new Set([...Object.keys(BLOCKY_RIG.joints), "IndexR", "ThumbR"]), fingered = { joints, neck: 1.5, hips: 0.75, head: 1, rig: { ...BLOCKY_RIG, hand: 0.24, fingers: true, pinch } };
	for (const [held, character] of [[ticket, undefined], [readOwnThing(boxFile([0.17, 0.107, 0.005])), fingered]] as const) for (const tries of [1, 3]) {
		const { problems, build } = withCabinet({ actions: [{ who: "Ann", do: "insert", at: "machine.slot", when: 2, tries }] }, held, character && { character: (name: string) => ({ mediaId: name, own: character }) });
		expect(problems).toEqual([]);
		const { notes, named } = build(), clip = named("Ticket"), machineClip = named("Machine"), slot = placeOn(machineClip, [1.1, 1.2, 0.31], 0), [width, height] = held.size, side = character ? width : height;
		expect(notes).toEqual([]);
		// How far each end of it is from the slot, along the way in, which is where the front of the machine looks.
		const front = minus(placeOn(machineClip, [0, 0, 1], 0), placeOn(machineClip, [0, 0, 0], 0)), ends = (time: number) => (character ? [[-width / 2, height / 2, 0], [width / 2, height / 2, 0]] : [[0, 0, 0], [0, height, 0]]).map((at) => minus(placeOn(clip, at as Vec3, time), slot)).map((at) => ({ out: at[0] * front[0] + at[1] * front[1] + at[2] * front[2], off: size(minus(at, front.map((each) => each * (at[0] * front[0] + at[2] * front[2])) as Vec3)) })).sort((a, b) => a.out - b.out);
		const last = clip.start + clip.duration, [first, end] = ends(2);
		expect([Math.abs(first.out) < 0.03, Math.abs(end.out - side) < 0.03]).toEqual([true, true]);
		for (let time = 2; time < last; time += 0.05) for (const { off } of ends(time)) expect([time, off < 0.03]).toEqual([time, true]);
		// Nothing of it is left outside, and it is no longer there.
		expect(ends(last)[1].out).toBeLessThan(0.01);
		expect([last > 2.6 + 0.4 * (tries - 1), last < 3.4 + 0.6 * (tries - 1)]).toEqual([true, true]);
		// It comes back before it goes in.
		const way = Array.from({ length: Math.round((last - 2) * 30) }, (_, i) => ends(2 + i / 30)[0].out), backs = way.filter((value, i) => i > 0 && value > way[i - 1] + 0.004).length;
		expect(backs > 3).toBe(tries > 1);
		for (let time = 0.1; time < last - 0.05; time += 1 / 30) expect([time, size(minus(placeOn(clip, [0, 0, 0], time + 1 / 30), placeOn(clip, [0, 0, 0], time))) < 0.42]).toEqual([time, true]);
	}
});

/** Somebody whose right hand has a thumb and three fingers that bend. */
const handy = (() => {
	const finger = (z: number, long = 1) => ({ joints: [[0, -0.1, z], [0, -0.1 - 0.05 * long, z], [0, -0.1 - 0.09 * long, z], [0, -0.1 - 0.12 * long, z]] as Vec3[], thick: 0.026 }), thumb = { joints: [[0.011, -0.025, 0.039], [0.023, -0.074, 0.092], [0.03, -0.116, 0.126], [0.026, -0.14, 0.147]] as Vec3[], thick: 0.032 };
	const digits = { fingers: { Index: finger(0.064), Middle: finger(0, 1.1), Pinky: finger(-0.064, 0.85) }, thumb, palm: [[0.03, -0.09, 0.03], [0.03, -0.09, -0.03], [0.03, -0.06, 0]] as Vec3[] }, pinch = pinchOf(digits.fingers.Index.joints, thumb.joints, 0.026)!;
	return { joints: new Set([...Object.keys(BLOCKY_RIG.joints), "IndexR", "MiddleR", "PinkyR", "ThumbR"]), neck: 1.5, hips: 0.75, head: 1, rig: { ...BLOCKY_RIG, hand: 0.24, fingers: true, pinch, digits } };
})();
test("a finger taps a screen where no finger of the hand around it is (L063)", () => {
	const space = propSpace("Phone"), bare = (rig: Player["body"]["rig"]) => bareOf({ body: { rig } as Player["body"], space: () => space, own: () => { throw new Error("made by code"); } }, "Phone");
	// A blocky fist is below it: its middle.
	expect(bare(BLOCKY_RIG).at).toEqual([(space.from[0] + space.to[0]) / 2, space.from[1], (space.from[2] + space.to[2]) / 2]);
	const { at, high } = bare(handy.rig), { at: held, shift } = inHand(space, handy.rig), index = 0.064 + 0.026 / 2 - held[2] - shift[2];
	expect(at[2] - high / 2).toBeCloseTo(index, 5);
	expect(at[2] + high / 2).toBeCloseTo(space.to[2], 5);
	expect(at[2]).toBeGreaterThan(index + 0.05);
});
/** How far the right wrist of a clip is bent, in degrees. */
const wristOf = (clip: AgentElement, time: number) => { const [x, y, z] = ["X", "Y", "Z"].map((axis) => valueAt(clip, `part.HandR.rotation${axis}`, time)); return Math.round((Math.acos(-turned(turnOf(x, y, z), [0, -1, 0])[1]) * 180) / Math.PI); };
test("money is held out level in line with the arm, and taken so from its other end (L058)", () => {
	const money = readOwnThing(boxFile([0.24, 0.11, 0.004]), { grip: "level" });
	for (const actions of [[{ who: "Ann", do: "offer", when: 1 }, { who: "Dad", do: "take", when: 3 }], [{ who: "Ann", do: "give", at: "Dad", when: 2.6 }]]) for (const [one, other] of [["left", "right"], ["right", "left"]]) {
		const { animation, problems } = read({ cast: [{ who: "Ann", at: one, holds: "Ticket" }, { who: "Dad", at: other }], actions });
		files = { Ticket: money };
		const { scenes, notes } = buildAnimation(animation, { canvas, assets: { ...assets, character: (name: string) => ({ mediaId: name, own: handy }), thing: () => ({ mediaId: "t", own: money }) }, id: "a" }), clips = scenes[0].compound!.elements!, [clip, ann, dad] = ["Ticket", "Ann", "Dad"].map((name) => clips.find((each) => each.name === name)!);
		expect([problems, notes]).toEqual([[], []]);
		for (const [who, times] of [[ann, actions.length > 1 ? [1.8, 2.4, 3.1] : [2.9, 3.1]], [dad, [3.45, 3.6]]] as const) for (const time of times) expect([who.name, time, wristOf(who, time) < 45]).toEqual([who.name, time, true]);
		const front = (time: number) => minus(placeOn(clip, [0, 0.055, 1], time), placeOn(clip, [0, 0.055, 0], time))[1];
		for (const time of [3.1, 3.35, 3.5]) expect([time, front(time) > 0.7]).toEqual([time, true]);
	}
});
test("the forearm runs straight on into the hand that puts a card in, wherever they come from (L055)", () => {
	for (const [at, machineAt] of [["left", "right"], ["middle", "right"], ["middle", "left"], ["right", "left"]]) {
		const { problems, build } = withCabinet({ cast: [{ who: "Ann", at, holds: "Ticket" }], things: [{ what: "Machine", at: machineAt }], actions: [{ who: "Ann", do: "insert", at: "machine.slot", when: 2.5 }] }, readOwnThing(boxFile([0.17, 0.107, 0.005])), { character: (name: string) => ({ mediaId: name, own: handy }) });
		expect(problems).toEqual([]);
		const ann = build().named("Ann"), most = Math.max(...[2.5, 2.7, 2.9].map((time) => wristOf(ann, time)));
		expect([at, machineAt, most, most < 40]).toEqual([at, machineAt, most, true]);
	}
});

test("no elbow goes into a round belly, whatever the hand does before it, and it does not jump out of the way (L056)", () => {
	const belt = { wide: 0.34, front: 0.33, back: -0.25 }, trunk = { from: -0.35, step: 0.09, belts: Array.from({ length: 10 }, () => belt), arm: 0.07 }, own = { ...handy, rig: { ...handy.rig, trunk } }, { ArmR, ForearmR } = BLOCKY_RIG.joints;
	const { problems, build } = withCabinet({ cast: [{ who: "Ann", at: "middle", holds: "Ticket" }], actions: [{ who: "Ann", do: "check", when: 0.3 }, { who: "Ann", do: "insert", at: "machine.slot", when: 3 }, { who: "Ann", do: "take-out", what: "Ticket", when: 5 }] }, readOwnThing(boxFile([0.17, 0.107, 0.005])), { character: (name: string) => ({ mediaId: name, own }) });
	expect(problems).toEqual([]);
	const ann = build().named("Ann"), arm = (time: number) => turnOf(...(["X", "Y", "Z"].map((axis) => valueAt(ann, `part.ArmR.rotation${axis}`, time)) as Vec3)), elbow = (time: number) => add(ArmR!.at, turned(arm(time), ForearmR!.at));
	for (let time = 0.2; time < 6.8; time += 0.1) {
		expect([time, depthIn(trunk, elbow(time)) < 0.04]).toEqual([time, true]);
		expect([time, size(minus(elbow(time + 1 / 30), elbow(time))) < 0.12]).toEqual([time, true]);
	}
});

test("an arm goes straight from one thing to the next, also when its elbow was swung out for a round belly (L067)", () => {
	const belt = { wide: 0.34, front: 0.33, back: -0.25 }, trunk = { from: -0.35, step: 0.09, belts: Array.from({ length: 10 }, () => belt), arm: 0.07 }, own = { ...handy, rig: { ...handy.rig, trunk } }, { ArmR, ForearmR, HandR } = BLOCKY_RIG.joints;
	const { problems, build } = withCabinet({ cast: [{ who: "Ann", at: "middle", holds: "Ticket" }], actions: [{ who: "Ann", do: "check", when: 0.3 }, { who: "Ann", do: "show", when: 1.6 }] }, readOwnThing(boxFile([0.17, 0.107, 0.005])), { character: (name: string) => ({ mediaId: name, own }) });
	expect(problems).toEqual([]);
	const ann = build().named("Ann"), turn = (part: string, time: number) => turnOf(...(["X", "Y", "Z"].map((axis) => valueAt(ann, `part.${part}.rotation${axis}`, time)) as Vec3)), hand = (time: number) => add(ArmR!.at, turned(turn("ArmR", time), add(ForearmR!.at, turned(turn("ForearmR", time), HandR!.at))));
	const [from, to] = [hand(1.4), hand(2.4)], way = minus(to, from), long = size(way);
	for (let time = 1.4; time < 2.4; time += 1 / 30) {
		const off = minus(hand(time), from), along = off.reduce((sum, value, axis) => sum + (value * way[axis]) / long, 0);
		expect([time, size(minus(hand(time + 1 / 30), hand(time))) < 0.2, size(add(off, way, -along / long)) < 0.2]).toEqual([time, true, true]);
	}
});

test("a file with its one node off its zero, turned and too large, stands and is held where it should be, as the editor draws it (L038)", () => {
	// Lying on its back in the file, 10 times too large: its height goes along z, and a quarter about x brings it up.
	const lying = boxFile([8, 17, 6], [3, 8.5, -4], [Math.SQRT1_2, 0, 0, Math.SQRT1_2]), leaning = boxFile([0.2, 0.36, 0.01], [0.3, 0.5, 0.2], [0, Math.sin(0.4), 0, Math.cos(0.4)]), own: Record<string, OwnThing> = { Machine: readOwnThing(lying, { stands: true, size: 1.7, front: "top" }), Ticket: readOwnThing(leaning) };
	const { animation, problems } = read({ cast: [{ who: "Ann", at: "middle", holds: "Ticket" }], things: [{ what: "Machine", at: "right", faces: "left" }] });
	expect(problems).toEqual([]);
	const clips = buildAnimation(animation, { canvas, assets: { ...assets, thing: (name: string) => ({ mediaId: name, own: own[name] }) }, id: "a" }).scenes[0].compound!.elements!;
	/** The box around it as it is drawn at its start. */
	const drawn = (name: string, glb: Uint8Array) => {
		const clip = clips.find((each) => each.name === name)!, file = readStanding(glb), first = Object.fromEntries(["transform.positionX", "transform.positionY", "transform.positionZ", "rotationX", "rotationY", "rotationZ"].map((path) => [path, valueAt(clip, path, 0)]));
		const { at } = placingOf({ params: { ...clip.model3d!.params, ...first }, animations: {}, startTime: 0, duration: 1 } as never, file, canvas), { from, to } = file.box!, corners = Array.from({ length: 8 }, (_, corner) => at([0, 1, 2].map((i) => (corner >> i & 1 ? to : from)[i]) as Vec3));
		return [0, 1, 2].map((i) => [Math.min(...corners.map((corner) => corner[i])), Math.max(...corners.map((corner) => corner[i]))]);
	};
	const [, up] = drawn("Machine", lying), hand = drawn("Ticket", leaning).map(([least, most]) => (least + most) / 2);
	expect(up[0]).toBeCloseTo(0, 2);
	expect(Math.abs(hand[0]) < 0.8 && hand[1] > 0.5 && hand[1] < 1.6 && Math.abs(hand[2]) < 0.8).toBe(true);
});

test("a key stays in the lock, and what stands there is touched where its part is", () => {
	const { build } = withCabinet({ actions: [{ who: "Ann", do: "insert", at: "Machine.Slot_front", when: 1.5 }, { who: "Ann", do: "tap", at: "Machine.door", when: 4 }] }, readOwnThing(boxFile([0.04, 0.3, 0.04]))), { named, clips } = build(), key = named("Ticket");
	expect(key.start + key.duration).toBeCloseTo(7, 1);
	expect(size(minus(placeOn(key, [0, 0.1, 0], 3.5), placeOn(key, [0, 0.1, 0], 6.5)))).toBeLessThan(0.01);
	expect(size(minus(placeOn(key, [0, 0.3, 0], 5), placeOn(named("Machine"), [1.1, 1.2, 0.31], 0)))).toBeLessThan(0.3);
	expect(clips.filter(({ name }) => name === "Ticket")).toHaveLength(1);
});

test("what went into a machine comes out of it again, into the hand, and is there once (L052)", () => {
	const pinch = pinchOf([[0, -0.12, 0.07], [0, -0.2, 0.07]], [[0.015, -0.05, 0.075], [0.026, -0.08, 0.125]], 0.035)!, joints = new Set([...Object.keys(BLOCKY_RIG.joints), "IndexR", "ThumbR"]), fingered = { joints, neck: 1.5, hips: 0.75, head: 1, rig: { ...BLOCKY_RIG, hand: 0.24, fingers: true, pinch } };
	const key = readOwnThing(boxFile([0.06, 0.16, 0.05])), card = readOwnThing(boxFile([0.17, 0.107, 0.005]));
	for (const [held, character] of [[ticket, undefined], [key, undefined], [card, fingered]] as const) for (const again of [{ do: "take", at: "Machine" }, { do: "take-out", what: "Ticket" }]) {
		const { problems, animation, build } = withCabinet({ actions: [{ who: "Ann", do: "insert", at: "machine.slot", when: 1.5 }, { who: "Ann", ...again, when: 4 }] }, held, character && { character: (name: string) => ({ mediaId: name, own: character }) });
		expect(problems).toEqual([]);
		// Said either way, it is the same, from the part it went into.
		expect(animation.scenes[0].actions[1]).toMatchObject({ do: "take", what: "Ticket", from: 4, at: { thing: "Machine", part: "Slot_front" } });
		const { notes, clips, named } = build(), [goes, comes] = clips.filter(({ name }) => name === "Ticket"), machineClip = named("Machine"), slot = placeOn(machineClip, [1.1, 1.2, 0.31], 0);
		expect(notes).toEqual([]);
		expect(goes.start + goes.duration).toBeLessThanOrEqual(comes.start + 1e-6);
		expect([comes.start < 3.7, comes.start + comes.duration > 6.9]).toEqual([true, true]);
		const front = minus(placeOn(machineClip, [0, 0, 1], 0), placeOn(machineClip, [0, 0, 0], 0)), [width, height] = held.size;
		/** How far the ends of it are before the machine. */
		const ends = (time: number) => (character ? [[-width / 2, height / 2, 0], [width / 2, height / 2, 0]] : [[0, 0, 0], [0, height, 0]]).map((at) => minus(placeOn(comes, at as Vec3, time - comes.start), slot)).map((at) => at[0] * front[0] + at[1] * front[1] + at[2] * front[2]).sort((a, b) => a - b);
		expect(ends(comes.start)[1]).toBeLessThan(0.01);
		// It waits a little way out, and then the hand has it, all of it.
		const [inner, outer] = ends(3.95);
		expect([inner < 0, outer > 0]).toEqual([true, true]);
		expect(ends(4.85)[0]).toBeGreaterThan(0.05);
		for (let time = comes.start; time < 4.7; time += 1 / 30) expect(ends(time + 1 / 30)[1]).toBeGreaterThan(ends(time)[1] - 0.004);
		for (let time = comes.start; time < 6.9; time += 1 / 30) expect([time, size(minus(placeOn(comes, [0, 0, 0], time - comes.start + 1 / 30), placeOn(comes, [0, 0, 0], time - comes.start))) < 0.09]).toEqual([time, true]);
	}
});

test("whoever takes it out again right away waits with the hand before the slot, and otherwise lets it down", () => {
	/** How far the elbow is bent, 0.8 s after the hand let go (degrees, below 0). */
	const bent = (when: number) => {
		const { build } = withCabinet({ actions: [{ who: "Ann", do: "insert", at: "machine.slot", when: 1.5, until: 2.5 }, { who: "Ann", do: "take", at: "Machine", when }] }, ticket), keys = (build().named("Ann").keyframes ?? []).filter(({ path }) => path === "part.ForearmR.rotationX");
		return Number(keys.findLast(({ time }) => time <= 3.1)!.value);
	};
	expect(bent(4)).toBeLessThan(bent(6) - 35);
});

test("a thing with a handle is as thick as it is where the hand is (L053)", () => {
	const thick = (glb: Uint8Array) => readOwnThing(glb, { grip: "handle" }).space.thick!;
	expect(thick(boxFile([0.1, 0.42, 0.1]))).toBeCloseTo(0.1, 5);
	expect(thick(boxFile([0.03, 0.42, 0.04]))).toBeCloseTo(0.03, 5);
});

test("what they had in their hand is not gone without a word, and nobody hides what they show from the viewer", () => {
	const scene = (actions: object[]) => withCabinet({ cast: [{ who: "Ann", at: "middle", faces: "right", holds: "Phone" }], actions });
	const { animation } = scene([{ who: "Ann", do: "take-out", what: "Ticket", when: 1 }, { who: "Ann", do: "hold-up", when: 2 }]), built = (from: typeof animation) => buildAnimation(from, { canvas, assets: { ...assets, thing: (name: string) => ({ mediaId: name, own: name === "Ticket" ? ticket : cabinetOwn }) }, id: "a" });
	files = { Ticket: ticket, Machine: cabinetOwn };
	const { unseen, scenes } = built(animation), ann = scenes[0].compound!.elements!.find(({ name }) => name === "Ann")!;
	expect(unseen[0]).toBe('1 s: Ann takes out the Ticket, so the Phone is gone from their hand. To have it again later: {"who": "Ann", "do": "take-out", "what": "Phone", "when": …}.');
	expect(built(scene([{ who: "Ann", do: "take-out", what: "Ticket", when: 1 }, { who: "Ann", do: "take-out", what: "Phone", when: 3 }]).animation).unseen).toEqual([]);
	expect([valueAt(ann, "rotationY", 1) > 60, Math.abs(valueAt(ann, "rotationY", 2.8)) < 35]).toEqual([true, true]);
});

test("what cannot be put in is told, with the parts there are", () => {
	const problem = (scene: object) => withCabinet(scene).problems.join("\n");
	expect(problem({ actions: [{ who: "Ann", do: "insert", at: "Machine.lid", when: 1 }] })).toBe('scenes[0].actions[0].at: Machine has no part "lid", or several. Pick one of Machine.Cabinet, Machine.Slot_front, Machine.Door');
	expect(problem({ actions: [{ who: "Dad", do: "insert", when: 1 }] })).toContain("Dad holds nothing at 1.0 s");
	expect(problem({ things: [], actions: [{ who: "Ann", do: "insert", when: 1 }] })).toContain("nothing stands in this scene");
	expect(problem({ actions: [{ who: "Ann", do: "insert", at: "Dad", when: 1 }] })).toContain("Pick one of Machine");
	expect(problem({ actions: [{ who: "Ann", do: "take", at: "Machine.slot", when: 1 }] })).toContain("nothing was put into Machine before 1.0 s");
	// What stands on the floor: nobody bends down for it, and the answer says what does work.
	const floor = { cast: [{ who: "Ann", at: "middle" }], things: [{ what: "Ticket", at: "right" }] }, instead = 'Take it out of the scene\'s things, and it is in their hand from {"do": "take-out", "what": "Ticket"} on';
	for (const action of [{ do: "take", at: "Ticket" }, { do: "take-out", what: "Ticket" }]) expect(problem({ ...floor, actions: [{ who: "Ann", ...action, when: 1 }] })).toContain(instead);
	expect(problem({ actions: [{ who: "Ann", do: "insert", when: 1 }, { who: "Ann", do: "take-out", what: "Ticket", at: "Machine.slot", when: 3 }] })).toBe("");
	expect(problem({ actions: [{ who: "Ann", do: "insert", when: 1 }, { who: "Ann", do: "take-out", what: "Ticket", when: 6.5 }] })).toContain("scenes[0].actions[1]: take needs 0.9 s, and the scene ends at");
	expect(problem({ actions: [{ who: "Ann", do: "insert", side: "right", when: 1 }] })).toBe("");
	expect(problem({ actions: [{ who: "Ann", do: "insert", side: "left", when: 1 }] })).toContain("insert does not take them");
	expect(problem({ actions: [{ who: "Ann", do: "check", when: 1, tries: 2 }, { who: "Ann", do: "insert", when: 3, tries: 9 }] })).toBe("scenes[0].actions[0].tries: only for insert\nscenes[0].actions[1].tries: how often it is pushed until it goes in, 1 to 4");
});

test("the end of the finger is on the key it presses, whichever hand it is", () => {
	const finger: Vec3 = [0.02, -0.2, 0.07], joints = new Set([...Object.keys(BLOCKY_RIG.joints), "IndexR"]), own = { joints, neck: 1.5, hips: 0.75, head: 1, rig: { ...BLOCKY_RIG, hand: 0.2, fingers: true, finger } };
	for (const holds of [undefined, "Phone"]) {
		const { build } = withCabinet({ cast: [{ who: "Ann", at: "middle", ...(holds && { holds }) }], actions: [{ who: "Ann", do: "tap", at: "Machine.slot", when: 3 }] }, ticket, { character: (name: string) => ({ mediaId: name, own }) }), { named, notes } = build(), ann = named("Ann"), side = holds ? "L" : "R";
		expect(notes).toEqual([]);
		const joint = (name: string): { place: Vec3; turn: readonly number[] } => {
			const { on, at } = (own.rig.joints as Record<string, { on?: string; at: Vec3 }>)[name], above = on ? joint(on) : { place: ["X", "Y", "Z"].map((axis) => (valueAt(ann, `transform.position${axis}`, 3.34) / pixels) * (axis === "Y" ? -1 : 1)) as Vec3, turn: turnOf(0, valueAt(ann, "rotationY", 3.34), 0) };
			return { place: add(above.place, turned(above.turn, at)), turn: after(above.turn, turnOf(...(["X", "Y", "Z"].map((axis) => valueAt(ann, `part.${name}.rotation${axis}`, 3.34)) as Vec3))) };
		};
		const wrist = joint(`Hand${side}`), tip = add(wrist.place, turned(wrist.turn, [side === "R" ? finger[0] : -finger[0], finger[1], finger[2]]));
		expect(size(minus(tip, placeOn(named("Machine"), [1.1, 1.2, 0.31], 0)))).toBeLessThan(0.06);
	}
});

test("a shot of a hand is near it and goes along with it, and nobody stands in between", () => {
	const { problems, build } = withCabinet({ actions: [{ who: "Ann", do: "insert", at: "Machine.slot", when: 2.4 }], shots: [{ shot: "close", on: "Ann", when: 0 }, { shot: "hand", when: 1.4 }] });
	expect(problems).toEqual([]);
	const { notes, clips, named } = build(), camera = clips.filter(({ name }) => name.startsWith("Camera"))[1], ticketAt = (time: number) => placeOn(named("Ticket"), [0, 0.18, 0], time);
	expect([notes, camera.name, camera.keyframes!.some(({ path }) => path === "transform.positionX")]).toEqual([[], "Camera 2: hand", true]);
	const looks = (time: number): Vec3 => { const [x, y, z] = ["X", "Y", "Z"].map((axis) => valueAt(camera, `transform.position${axis}`, time - 1.4) / pixels); return [x, -y, z]; };
	for (const time of [1.6, 2.2, 2.9]) expect([time, size(minus(looks(time), ticketAt(time))) < 0.5]).toEqual([time, true]);
	for (let time = 1.4; time < 6.8; time += 1 / 30) expect(size(minus(looks(time + 1 / 30), looks(time)))).toBeLessThan(0.12);
	expect(Number(camera.graphic!.params!.cameraDistance)).toBeLessThan(1.6);
	// From the side of the machine, or the hand would hide what goes in.
	const machineClip = named("Machine"), front = minus(placeOn(machineClip, [0, 0, 1], 0), placeOn(machineClip, [0, 0, 0], 0)), orbit = (Number(camera.graphic!.params!.cameraOrbit) * Math.PI) / 180, before = Math.abs(front[0] * Math.sin(orbit) + front[2] * Math.cos(orbit));
	expect(before).toBeLessThan(0.55);
	const stands = (name: string, x: number, z: number): Person => ({ name, at: () => ({ x, z }), facing: () => 0, low: () => false, hand: () => ({ x: x - 0.2, y: 1.1, z: z + 0.4 }) });
	expect(Math.abs(viewOf({ shot: "hand", on: ["Ann"], from: 0, to: 2, move: "still" }, [stands("Ann", 0, 0), stands("Dad", 0, 1.2)], canvas).orbit)).toBeGreaterThan(10);
	// Nor from behind the elbow of that arm.
	const alone = viewOf({ shot: "hand", on: ["Ann"], from: 0, to: 2, move: "still" }, [stands("Ann", 0, 0)], canvas).orbit, elbow: Vec3 = [-0.2 + 0.5 * Math.sin((alone * Math.PI) / 180), 1.22, 0.4 + 0.5 * Math.cos((alone * Math.PI) / 180)];
	expect(Math.abs(viewOf({ shot: "hand", on: ["Ann"], from: 0, to: 2, move: "still" }, [{ ...stands("Ann", 0, 0), arm: () => [[-0.3, 1.4, 0], elbow, [-0.2, 1.12, 0.45]] }], canvas).orbit - alone)).toBeGreaterThan(10);
});

test("a camera sees the key that is tapped past what stands out beside it and past the hand, and reads along over a shoulder (L065)", () => {
	/** Every side of a box around 0. */
	const block = (sides: Vec3) => new Float32Array([0, 1, 2].flatMap((axis) => [-0.5, 0.5].flatMap((side) => [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].flatMap(([a, b]) => { const at = [0, 0, 0]; at[axis] = side; at[(axis + 1) % 3] = a; at[(axis + 2) % 3] = b; return at.map((value, i) => value * sides[i]); }))));
	const eyeOf = ({ x, y, z, distance, orbit, elevation }: ReturnType<typeof viewOf>): Vec3 => { const [turn, up] = [orbit, elevation].map((angle) => (angle * Math.PI) / 180); return [x + Math.sin(turn) * Math.cos(up) * distance, y + Math.sin(up) * distance, z + Math.cos(turn) * Math.cos(up) * distance]; };
	// A machine at the right, its front to the left, with something that sticks out nearer to the viewer than the key.
	const key: Vec3 = [1, 1.2, 0], sticks = solidOf(block([0.3, 0.3, 0.2]), "Machine", { place: [0.9, 1.2, 0.2] });
	const ann: Person = { name: "Ann", at: () => ({ x: 0.2, z: 0 }), facing: () => 90, low: () => false, hand: () => ({ x: 0.8, y: 1.2, z: 0 }), arm: () => [[0.25, 1.4, 0.25], [0.4, 1.1, 0.25], [0.62, 1.2, 0]] };
	const uses = { x: key[0], y: key[1], z: key[2], front: [-1, 0, 0], taps: true }, shot = { shot: "hand", on: ["Ann"], from: 0, to: 2, move: "still" } as const, tapped = viewOf({ ...shot, on: ["Ann"], uses }, [ann], canvas, undefined, [sticks]);
	expect(tapped.blocked).toBe(false);
	expect(between([sticks], [key[0] - 0.03, key[1], key[2]], eyeOf(tapped))).toBeUndefined();
	// Shut in on all sides, it is told what is in the way.
	expect(viewOf({ ...shot, on: ["Ann"], uses }, [ann], canvas, undefined, [solidOf(block([0.8, 0.8, 0.8]), "Machine", { place: key })]).blocked).toBe("Machine");
	// Who reads has the front of it to them: the viewer looks from their side then.
	const facing = (reads: boolean) => { const { orbit } = viewOf({ ...shot, on: ["Dad"], reads }, [{ name: "Dad", at: () => ({ x: 0, z: 0 }), facing: () => 30, low: () => false, hand: () => ({ x: 0.1, y: 1.1, z: 0.6 }), holds: () => 0.1 }], canvas); return Math.cos(((orbit - 30) * Math.PI) / 180); };
	expect(facing(false)).toBeGreaterThan(0.8);
	expect(facing(true)).toBeLessThan(0);
	// Something long needs more room.
	const away = (long: number) => viewOf({ ...shot, on: ["Ann"] }, [{ ...ann, holds: () => long }], canvas).distance;
	expect([away(0.17), away(0.9) > away(0.17) * 1.3]).toEqual([1.1, true]);
});

test("the camera of a hand stays where the hand was of use and does not go down with it (L054)", () => {
	const shots = [{ shot: "wide", when: 0 }, { shot: "hand", on: "Ann", when: 1.2 }, { shot: "hand", on: "Ann", when: 6.4 }], { problems, build } = withCabinet({ actions: [{ who: "Ann", do: "insert", at: "Machine.slot", when: 1.5 }, { who: "Ann", do: "tap", at: "Machine.slot", when: 5, until: 6 }], shots });
	expect(problems).toEqual([]);
	const { notes, clips, named } = build(), camera = clips.filter(({ name }) => name.startsWith("Camera"))[1], slot = placeOn(named("Machine"), [1.1, 1.2, 0.31], 0);
	for (const time of [1.8, 2.6, 3.2, 4, 5.4]) {
		const [x, y, z] = ["X", "Y", "Z"].map((axis) => valueAt(camera, `transform.position${axis}`, time - 1.2) / pixels);
		expect([time, size(minus([x, -y, z], slot)) < 0.5]).toEqual([time, true]);
	}
	// A hand that does nothing at all in a shot of it is told about.
	expect(notes.join("; ")).toContain("at 6.4 s the hand shot shows a hand of Ann that does nothing and holds nothing until");
});

test("a finger gets to a key that leans back, and the camera is still until the last tap is over (L066)", () => {
	// A slope from z 0.4 below to 0.2 above: straight ahead at its middle there is something only at 0.3.
	const slope = new Float32Array([0, 1, 0.4, 2, 1, 0.4, 2, 1.4, 0.2, 0, 1, 0.4, 2, 1.4, 0.2, 0, 1.4, 0.2]);
	expect(meets([solidOf(slope)], [1.1, 1.2, 0.45], [1.1, 1.2, 0])![2]).toBeCloseTo(0.3, 2);
	expect(meets([solidOf(slope)], [1.1, 1.6, 0.45], [1.1, 1.6, 0])).toBeUndefined();
	const tapped = (shape?: Float32Array) => {
		const { problems, build } = withCabinet({ actions: [{ who: "Ann", do: "tap", at: "Machine.slot", when: 3, until: 4.2 }], shots: [{ shot: "wide" }, { shot: "hand", on: "Ann", when: 2.4 }] }, ticket, { thing: (name: string) => ({ mediaId: name, own: name === "Ticket" ? ticket : cabinetOwn, ...(name === "Machine" && { shape }) }) });
		expect(problems).toEqual([]);
		const { clips, notes } = build();
		expect(notes).toEqual([]);
		return clips.filter(({ name }) => name.startsWith("Camera"))[1];
	};
	// The front of its part is at 0.31, what is really there 0.05 behind that.
	const camera = tapped(), at = (of: typeof camera, time: number): Vec3 => ["X", "Y", "Z"].map((axis) => valueAt(of, `transform.position${axis}`, time - 2.4) / pixels) as Vec3;
	for (let time = 3.2; time < 4.2; time += 0.1) expect(size(minus(at(camera, time), at(camera, 3.6)))).toBeLessThan(0.04);
	const back = new Float32Array([0, 0, 0.26, 3, 0, 0.26, 3, 3, 0.26, 0, 0, 0.26, 3, 3, 0.26, 0, 3, 0.26]);
	expect(size(minus(at(tapped(back), 3.6), at(camera, 3.6)))).toBeCloseTo(0.05 * cabinetOwn.scale, 2);
});

test("the shot of a hand gives way to the next one when its body turns away, not after the camera went through it (L057)", () => {
	const { problems, build } = withCabinet({ actions: [{ who: "Ann", do: "insert", at: "Machine.slot", when: 1.5 }, { who: "Ann", do: "take-out", what: "Ticket", when: 3.6 }, { who: "Ann", do: "turn", faces: "camera", when: 4.4 }], shots: [{ shot: "wide", when: 0 }, { shot: "hand", on: "Ann", when: 1.2 }, { shot: "close", on: "Ann", when: 4.8 }] });
	expect(problems).toEqual([]);
	const { clips, named } = build(), [, hand, close] = clips.filter(({ name }) => name.startsWith("Camera")), ann = named("Ann"), heading = (time: number) => valueAt(ann, "rotationY", time);
	expect(close.start).toBeCloseTo(hand.start + hand.duration, 3);
	expect(close.start).toBeLessThan(4.7);
	expect(Math.abs(heading(4.8) - heading(4)) > 35 && Math.abs(heading(close.start) - heading(4)) < 25).toBe(true);
});

test("the camera of a hand waits for one that is at a pocket for a moment, and goes along with one that stays elsewhere (L059)", () => {
	const looks = (back: number) => {
		const hand = (time: number) => ({ x: 0, y: time < 1.5 || time > back ? 1.3 : 0.6, z: 0.4 }), ann: Person = { name: "Ann", at: () => ({ x: 0, z: 0 }), facing: () => 0, low: () => false, hand, busy: [{ from: 0, to: 4 }] };
		const [camera] = cameraClips([{ shot: "hand", on: ["Ann"], from: 0, to: 4, move: "still" }], [ann], { canvas, pixels, id: "a", seed: 0 });
		return [0.5, 1.8, 3.4].map((time) => Math.round((-valueAt(camera, "transform.positionY", time) / pixels) * 10) / 10);
	};
	expect(looks(2)).toEqual([1.3, 1.3, 1.3]);
	expect(looks(9)).toEqual([1.3, 0.6, 0.6]);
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
		"things[3] has no colour: it takes name, model, size, grip, at, front, states", "things[3]: size is how long its longest side is, 0.02 to 30; a person is 1.9 tall, a phone 0.38",
	]);
	const cast = [{ who: "Ann", at: "left", holds: "Ticket" }, { who: "Dad", at: "right" }], problem = (scene: object) => read({ cast, ...scene }).problems.join("\n");
	expect(problem({ actions: [{ who: "Dad", do: "take-out", what: "Ticket", when: 1 }] })).toBe("scenes[0].actions[0]: there is one Ticket, and Ann has it at 1.0 s");
	expect(problem({ things: [{ what: "Machine", at: "left" }] })).toBe("scenes[0].things[0].at: Ann stands at left already");
	expect(problem({ things: [{ what: "Ticket", at: "back" }] })).toContain("there is one Ticket");
	expect(problem({ cast: [{ who: "Ann", at: "left", holds: "Tiket" }] })).toContain("did you mean Ticket?");
	expect(() => readOwnThing(new GlbWriter().finish({ asset: { version: "2.0" }, scenes: [{ nodes: [0] }], nodes: [{}] }))).toThrow("shows nothing");
});
