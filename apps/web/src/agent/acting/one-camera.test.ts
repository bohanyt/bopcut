import { expect, test } from "bun:test";
import { buildPlace } from "@/model3d/blocky-place";
import { partsOf } from "@/model3d/named-parts";
import { readOwnThing } from "@/model3d/own-thing";
import { trianglesOf } from "@/model3d/surface";
import type { AgentElement } from "../elements";
import type { Vec3 } from "./rig";
import type { Heard } from "./said";
import { buildAnimation, readAnimation } from "./script";
import { between, solidOf } from "./sight";
import { FILES, pictureOf, valueOf } from "./__tests__/made-up";

const owns = { Tower: readOwnThing(FILES.Tower, { stands: true }), Car: readOwnThing(FILES.Car, { stands: true }) };
const yard = trianglesOf(buildPlace("yard"))!, room = trianglesOf(buildPlace("room"))!;
const assets = { character: (name: string) => ({ mediaId: name }), place: (name: string) => ({ mediaId: name, shape: name === "room" ? room : yard }), sky: (name: string) => ({ mediaId: name }), thing: (name: string) => ({ mediaId: name, own: owns[name as "Tower"], shape: trianglesOf(FILES[name as "Tower"]) }) };
const heard = (text: string, step = 0.4): Heard[] => text.split(" ").map((word, i) => ({ text: word, start: 0.3 + i * step, end: 0.3 + i * step + step * 0.8 }));
const talk = "so this is my tower and that one there is your car now get in and we will drive away from here today";
const tall = { width: 1080, height: 1920 };
const read = (scene: object) => { const said = heard(talk); return readAnimation({ lines: [{ who: "Ann", says: talk }], scenes: [{ place: "yard", ...scene }] }, ["Ann", "Dad"], { heard: said, length: said.at(-1)!.end + 0.5, things: ["Tower", "Car"], partsOf: (thing) => [...partsOf(FILES[thing as "Tower"]).keys()] }); };
const built = (scene: object, canvas = tall) => {
	const { animation, problems } = read(scene);
	expect(problems).toEqual([]);
	const made = buildAnimation(animation, { canvas, assets, id: "a" });
	return { ...made, animation, cameras: made.scenes[0].compound!.elements!.filter(({ graphic }) => graphic?.definitionId === "camera3d") };
};
const SCENE = { things: [{ what: "Tower", at: "back" }], cast: [{ who: "Ann", at: "left" }, { who: "Dad", at: "right" }] };
/** Ann, then Dad on "tower" with a whip, then the tower on "your car" slowly, then a cut. "tower" starts at 1.9 s, "your" at 4.3 s. */
const SHOTS = [{ shot: "close", on: "Ann" }, { shot: "close", on: "Dad", when: "tower", via: "whip" }, { shot: "thing", on: "Tower", when: "your car", via: "sweep", lens: "long" }, { shot: "two", when: "drive away" }];
/** The eye and where it looks, at a time of the clip. */
const eyeAt = (camera: AgentElement, time: number) => pictureOf(camera, tall, time);
const apart = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const solids = [solidOf(yard), solidOf(trianglesOf(FILES.Tower)!, "Tower", { place: [0, 0, -1.9] })];

test("via is read, and what is wrong with it is told", () => {
	const { animation, problems } = read({ ...SCENE, shots: SHOTS });
	expect(problems).toEqual([]);
	const shots = animation.scenes[0].shots!;
	expect(shots.map(({ via, sure }) => [via, sure])).toEqual([[undefined, true], ["whip", true], ["sweep", true], [undefined, undefined]]);
	// There on the word itself, on a picture of the film; a cut is a little before its word, as it was.
	expect(shots[1].from).toBeCloseTo(1.9, 5);
	expect(Math.abs(shots[2].from * 30 - Math.round(shots[2].from * 30))).toBeLessThan(1e-6);
	expect(Math.abs(shots[2].from - 4.3)).toBeLessThan(1 / 60 + 1e-6);
	expect(shots[3].from).toBeCloseTo(heard(talk).find(({ text }) => text === "drive")!.start - 0.05, 5);
	const wrong = read({ ...SCENE, shots: [{ shot: "close", on: "Ann", via: "whip" }, { shot: "close", on: "Dad", when: 2, via: "wip" }, { shot: "two", when: 4, via: "cut" }] });
	expect(wrong.problems.join("\n")).toContain('shots[1].via: no "wip" (did you mean whip?). Pick one of cut, whip, sweep, through');
	expect(wrong.problems.join("\n")).toContain('scenes[0].shots: the first shot of a scene has no shot before it to come from with via: "whip". Leave its via out');
	expect(wrong.problems).toHaveLength(2);
});

test("shots without a cut are one camera clip of ordinary keyframes, which is at each shot when it begins", () => {
	const { cameras, animation, unseen } = built({ ...SCENE, shots: SHOTS }), shots = animation.scenes[0].shots!;
	// Nothing is said about the way; that the word "tower" is said over a face is another matter.
	expect(unseen.filter((line) => line.includes("on its way"))).toEqual([]);
	expect(cameras.map(({ name, agent_id }) => [agent_id, name])).toEqual([["a-scene-1-camera-1", "Camera 1: close > close > thing"], ["a-scene-1-camera-2", "Camera 2: two"]]);
	const [run, cut] = cameras;
	expect([run.start, run.start + run.duration, cut.start]).toEqual([0, shots[3].from, shots[3].from]);
	// The same shots with cuts: where each of those cameras stands, this one is when that shot begins, and still a moment later.
	const alone = built({ ...SCENE, shots: SHOTS.map(({ via: _, ...shot }) => shot) }).cameras;
	for (const [nth, at] of [[0, 0], [1, shots[1].from], [2, shots[2].from]] as const) for (const later of [0, 0.3]) {
		const [mine, theirs] = [eyeAt(run, at + later), eyeAt(alone[nth], 0)];
		expect([nth, later, apart(mine.eye, theirs.eye) < 0.03, apart(mine.looks, theirs.looks) < 0.03]).toEqual([nth, later, true, true]);
	}
	// A whip takes 0.10 to 0.17 s and a sweep 0.35 to 0.6 s: still before, on its way after.
	const moves = (from: number, to: number) => apart(eyeAt(run, from).eye, eyeAt(run, to).eye) + apart(eyeAt(run, from).looks, eyeAt(run, to).looks) > 0.01;
	expect([moves(shots[1].from - 0.5, shots[1].from - 0.18), moves(shots[1].from - 0.1, shots[1].from - 0.05)]).toEqual([false, true]);
	expect([moves(shots[2].from - 1, shots[2].from - 0.61), moves(shots[2].from - 0.35, shots[2].from - 0.2)]).toEqual([false, true]);
	// Keyframes with the easing any keyframe has, and no more than a way of three shots needs. A fast turn is blurred.
	expect(run.keyframes!.every(({ easing }) => easing === "linear" || (Array.isArray(easing) && easing.length === 4 && easing[0] === 0.333 && easing[2] === 0.667))).toBe(true);
	expect(run.keyframes!.length).toBeLessThan(40);
	expect(new Set(run.keyframes!.map(({ path }) => path))).toEqual(new Set(["transform.positionX", "transform.positionY", "transform.positionZ", "cameraDistance", "cameraOrbit", "cameraElevation", "cameraFov", "cameraBlur"]));
	expect([run.params!.motionBlur === true, cut.params!.motionBlur === undefined]).toEqual([true, true]);
	expect(built({ ...SCENE, shots: [SHOTS[0], { ...SHOTS[1], via: "sweep" }] }).cameras[0].params!.motionBlur).toBeUndefined();
});

test("on its way the camera crosses no wall, no floor, no thing and nobody, and turns the short way", () => {
	const { cameras, animation } = built({ ...SCENE, shots: SHOTS }), [run] = cameras, shots = animation.scenes[0].shots!;
	let before = eyeAt(run, 0).eye, turned = 0;
	const orbit = (time: number) => valueOf(run, "cameraOrbit", time);
	for (let time = 1 / 120; time < run.duration; time += 1 / 120) {
		const { eye } = eyeAt(run, time);
		expect([time.toFixed(3), eye[1] > 0.09, between(solids, before, eye)?.name]).toEqual([time.toFixed(3), true, undefined]);
		// Nobody's body: Ann at left, Dad at right.
		for (const x of [-0.95, 0.95]) if (eye[1] < 1.9) expect(Math.hypot(eye[0] - x, eye[2])).toBeGreaterThan(0.4);
		before = eye;
		turned = Math.max(turned, Math.abs(orbit(time) - orbit(0)));
	}
	expect(turned).toBeLessThan(180);
	void shots;
	// A room: from Ann's face to the desk and on to the door, the camera never leaves it.
	const inRoom = built({ place: "room", cast: [{ who: "Ann", at: "left" }], shots: [{ shot: "face", on: "Ann" }, { shot: "thing", on: "desk", when: "tower", via: "sweep" }, { shot: "thing", on: "door", when: "your car", via: "whip" }, { shot: "close", on: "Ann", when: "drive", via: "sweep" }] });
	expect(inRoom.unseen).toEqual([]);
	const place = [solidOf(room)];
	let last = eyeAt(inRoom.cameras[0], 0).eye;
	for (let time = 1 / 120; time < inRoom.cameras[0].duration; time += 1 / 120) {
		const { eye } = eyeAt(inRoom.cameras[0], time);
		expect([time.toFixed(3), Math.abs(eye[0]) < 2.7 && eye[2] > -2.6 && eye[1] > 0.09, between(place, last, eye)?.name]).toEqual([time.toFixed(3), true, undefined]);
		last = eye;
	}
});

test("the camera goes round what is between two shots, and says so when no way is free", () => {
	// From before Ann to behind the tower: the short way round leads through the tower, which stands close.
	const scene = { things: [{ what: "Tower", at: "middle" }], cast: [{ who: "Ann", at: "front" }] };
	const round = built({ ...scene, shots: [{ shot: "close", on: "Ann" }, { shot: "detail", on: "back", when: "tower", via: "sweep" }] });
	const tower = [solidOf(trianglesOf(FILES.Tower)!, "Tower", { place: [0, 0, 0] })];
	let before = eyeAt(round.cameras[0], 0).eye;
	for (let time = 1 / 120; time < round.cameras[0].duration; time += 1 / 120) { const { eye } = eyeAt(round.cameras[0], time); expect([time.toFixed(3), between(tower, before, eye)?.name]).toEqual([time.toFixed(3), undefined]); before = eye; }
	// Out of a tower, closed all round, there is no way but through its wall: told, unless it is meant.
	const out = (via: string) => built({ ...scene, shots: [{ shot: "inside", on: ["Tower.Door", "Ann"] }, { shot: "thing", on: ["Tower", "Ann"], when: "tower", via }] });
	expect(out("sweep").unseen.join("\n")).toMatch(/^1\.9 s: on its way to the thing shot the camera goes through Tower, whichever way round it was tried\. Give that shot "via": "through" if it is meant to, or leave via out for a cut\.$/);
	expect(out("through").unseen).toEqual([]);
	// Straight on: the eye is on the line between where it was and where it gets to.
	const [through] = out("through").cameras, [from, to] = [eyeAt(through, 1.3).eye, eyeAt(through, 1.9).eye], half = eyeAt(through, 1.9 - 0.2).eye, line: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]], share = ((half[0] - from[0]) * line[0] + (half[1] - from[1]) * line[1] + (half[2] - from[2]) * line[2]) / (line[0] ** 2 + line[1] ** 2 + line[2] ** 2);
	expect(share > 0.1 && share < 0.9).toBe(true);
	expect(apart(half, from.map((value, i) => value + line[i] * share) as Vec3)).toBeLessThan(0.03);
});

test("no jump at the joins: the speed changes little from one picture to the next, at 24, 30 and 60 a second", () => {
	const { cameras, animation } = built({ ...SCENE, shots: SHOTS }), [run] = cameras, shots = animation.scenes[0].shots!;
	// What the viewer sees move: where the camera looks from and where it looks.
	const seen = (time: number) => { const { eye, looks } = eyeAt(run, time); return [...eye, ...looks]; };
	const speed = (from: number, to: number) => { const [a, b] = [seen(from), seen(to)]; return Math.hypot(...a.map((value, i) => b[i] - value)) / (to - from); };
	for (const [arrives, lasts] of [[shots[1].from, 0.17], [shots[2].from, 0.6]] as const) {
		// On the way itself, looked at finely: the speed at its ends is a small part of its greatest.
		const fine = Array.from({ length: Math.round((lasts + 0.2) * 240) }, (_, i) => speed(arrives - lasts - 0.1 + i / 240, arrives - lasts - 0.1 + (i + 1) / 240)), most = Math.max(...fine), moving = fine.findIndex((each) => each > 1e-6), stops = fine.findLastIndex((each) => each > 1e-6);
		expect(most).toBeGreaterThan(1);
		for (const at of [moving, stops]) expect([lasts, fine[at] / most < 0.12]).toEqual([lasts, true]);
		const steps = fine.slice(1).map((each, i) => Math.abs(each - fine[i]) / most);
		expect(Math.max(...steps)).toBeLessThan(lasts < 0.3 ? 0.3 : 0.2);
	}
	// The slow way, picture by picture: no step of speed as large as its greatest speed, which a way without easing has at once.
	for (const rate of [24, 30, 60]) {
		const from = Math.floor((shots[2].from - 0.8) * rate), frames = Array.from({ length: Math.round(1.2 * rate) }, (_, i) => speed((from + i) / rate, (from + i + 1) / rate)), most = Math.max(...frames);
		const steps = frames.slice(1).map((each, i) => Math.abs(each - frames[i]) / most);
		expect([rate, Math.max(...steps) < 0.55]).toEqual([rate, true]);
	}
});

test("the zoom changes evenly to the eye on the way to another lens", () => {
	const { cameras, animation } = built({ ...SCENE, shots: SHOTS }), [run] = cameras, shots = animation.scenes[0].shots!;
	const value = (path: string, time: number) => valueOf(run, path, time);
	// How large something at the place looked at is in the picture.
	const size = (time: number) => 1 / (value("cameraDistance", time) * Math.tan((value("cameraFov", time) * Math.PI) / 360));
	const [from, to] = [size(shots[2].from - 0.7), size(shots[2].from)], sets = shots[2].from - 0.6;
	expect([value("cameraFov", shots[2].from - 0.7), value("cameraFov", shots[2].from)]).toEqual([40, 24]);
	// Half of the way, which is eased, is half of the change in its logarithm; and it never turns back.
	let last = from, half = 0;
	for (let time = sets; time <= shots[2].from; time += 1 / 60) { const now = size(time); expect((now - last) * Math.sign(to - from)).toBeGreaterThan(-1e-3); last = now; if (!half && Math.abs(Math.log(now / from)) >= Math.abs(Math.log(to / from)) / 2) half = time; }
	expect(Math.abs(half - (sets + shots[2].from) / 2)).toBeLessThan(0.08);
});
