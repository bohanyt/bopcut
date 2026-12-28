import { expect, test } from "bun:test";
import { buildPlace } from "@/model3d/blocky-place";
import { partsOf } from "@/model3d/named-parts";
import { NECK } from "@/model3d/own-character";
import { readOwnThing } from "@/model3d/own-thing";
import { trianglesOf } from "@/model3d/surface";
import { CANVAS_UNITS } from "@/space3d/units";
import type { Vec3 } from "./rig";
import type { Heard } from "./said";
import { FILES, pictureOf } from "./__tests__/made-up";
import { buildAnimation, readAnimation } from "./script";
import { planShots } from "./shots";
import { between, solidOf } from "./sight";

const owns = { Tower: readOwnThing(FILES.Tower, { stands: true }), Car: readOwnThing(FILES.Car, { stands: true }) };
const yard = trianglesOf(buildPlace("yard"))!, room = trianglesOf(buildPlace("room"))!;
const assets = { character: (name: string) => ({ mediaId: name }), place: (name: string) => ({ mediaId: name, shape: name === "room" ? room : yard }), sky: (name: string) => ({ mediaId: name }), thing: (name: string) => ({ mediaId: name, own: owns[name as "Tower"], shape: trianglesOf(FILES[name as "Tower"]) }) };
const heard = (text: string, step = 0.4): Heard[] => text.split(" ").map((word, i) => ({ text: word, start: 0.3 + i * step, end: 0.3 + i * step + step * 0.8 }));
const talk = "look at the tower over there it is so tall and my car is right beside it now";
const tall = { width: 1080, height: 1920 }, wide = { width: 1920, height: 1080 };
const read = (scene: object, words = talk) => { const said = heard(words); return readAnimation({ lines: [{ who: "Ann", says: words }], scenes: [{ place: "yard", ...scene }] }, ["Ann", "Dad"], { heard: said, length: said.at(-1)!.end + 0.5, things: ["Tower", "Car"], partsOf: (thing) => [...partsOf(FILES[thing as "Tower"]).keys()] }); };
const built = (scene: object, canvas = tall, words = talk) => {
	const { animation, problems } = read(scene, words);
	expect(problems).toEqual([]);
	const made = buildAnimation(animation, { canvas, assets, id: "a" });
	return { ...made, clips: made.scenes[0].compound!.elements!, cameras: made.scenes[0].compound!.elements!.filter(({ graphic }) => graphic?.definitionId === "camera3d") };
};
const STANDS = { things: [{ what: "Tower", at: "back" }, { what: "Car", at: "right", faces: "half-left" }], cast: [{ who: "Ann", at: "left" }] };

const corners = (from: Vec3, to: Vec3): Vec3[] => Array.from({ length: 8 }, (_, corner) => [0, 1, 2].map((i) => (corner >> i & 1 ? to : from)[i]) as Vec3);
/** The tower stands at back (0, -1.9), the car at right (0.95, 0), turned half to the left. */
const TOWER = corners([-1, 0, -2.9], [1, 6, -0.9]), CAR_MIDDLE: Vec3 = [0.95, 0.75, 0];

test("a shot names a thing, a part of it or a spot, and what is wrong is told with the names there are", () => {
	const shotsOf = (shots: object[]) => read({ ...STANDS, shots });
	const { animation, problems } = shotsOf([{ shot: "thing", on: "tower", angle: "low" }, { shot: "close", on: "Car", when: "my car" }, { shot: "detail", on: "Tower.door", when: "tall" }, { shot: "thing", on: ["Car", "Ann"], when: "right" }, { shot: "inside", on: ["car.window", "Ann"], when: "now" }]);
	expect(problems).toEqual([]);
	expect(animation.scenes[0].shots!.map(({ shot, on, things, lens }) => [shot, things, on, lens])).toEqual([["thing", ["Tower"], [], undefined], ["detail", ["Tower.Door"], [], undefined], ["detail", ["Car"], [], undefined], ["thing", ["Car"], ["Ann"], undefined], ["inside", ["Car.Window"], ["Ann"], "wide"]]);
	// The only thing that stands there needs no name; a spot is a place to show too.
	expect(read({ things: [{ what: "Car", at: "right" }], cast: [], shots: [{ shot: "thing" }, { shot: "wide", on: "back", when: 2 }] }).animation.scenes[0].shots!.map(({ shot, things }) => [shot, things])).toEqual([["thing", ["Car"]], ["thing", ["back"]]]);
	const wrong = shotsOf([{ shot: "thing" }, { shot: "thing", on: "Towr", when: 1 }, { shot: "hand", on: "Tower", when: 2 }, { shot: "detail", on: "Tower.Roof", when: 3 }, { shot: "thing", on: "Phone", when: 4 }, { shot: "inside", on: ["Car", "Tower"], when: 5 }]).problems.join("\n");
	for (const part of ["shots[0].on: what the thing shot is of. A thing that stands in this scene (Tower, Car), a part of one (Tower.Name), or a spot of the place (left, middle", "shots[1].on (in this scene): no \"Towr\" (did you mean Tower?). Pick one of Ann, Tower, Car, left", "shots[2]: hand is of people. Of Tower: \"shot\": \"thing\"", "shots[3].on: Tower has no part \"Roof\", or several. Pick one of Tower.Root, Tower.Wall, Tower.Door, Tower.Flag", "shots[4].on: Phone does not stand in this scene", "shots[5].on: inside is from one thing or spot"]) expect(wrong).toContain(part);
	// A scene without things says how to get one.
	expect(read({ cast: [{ who: "Ann", at: "left" }], shots: [{ shot: "thing" }] }).problems.join("\n")).toContain("Nothing stands in scenes[0]: give things at the top {name, model} and this scene things [{what, at}]");
});

test("a thing is seen whole, from low, level and high, inside the frame, over the floor and with nothing in the way", () => {
	for (const canvas of [tall, wide]) for (const angle of ["low", "level", "high"] as const) {
		const { cameras, unseen, notes } = built({ ...STANDS, shots: [{ shot: "thing", on: "Tower", angle }] }, canvas), view = pictureOf(cameras[0], canvas);
		expect([angle, unseen, notes]).toEqual([angle, [], []]);
		for (const corner of TOWER) expect([angle, canvas.width, view.inside(corner, 0.9)]).toEqual([angle, canvas.width, true]);
		expect(view.eye[1]).toBeGreaterThan(0.09);
		// From below the camera is near the floor and looks up; from above it looks down on the roof.
		if (angle === "low") expect(view.eye[1]).toBeLessThan(0.5);
		if (angle === "high") expect(view.eye[1]).toBeGreaterThan(6);
		// Neither the car nor the place is between the camera and the middle of the tower.
		expect(between([solidOf(yard), solidOf(trianglesOf(FILES.Car)!, "Car", { place: [0.95, 0, 0] })], [0, 3, -1.9], view.eye)).toBeUndefined();
	}
});

test("near a thing, a part of it fills the picture, and who is named stands beside it in the frame", () => {
	const { cameras, unseen } = built({ ...STANDS, shots: [{ shot: "thing", on: "Tower" }, { shot: "detail", on: "Tower.Door", when: 2 }, { shot: "thing", on: ["Car", "Ann"], when: 4 }, { shot: "detail", on: "Car", when: 6 }] });
	expect(unseen).toEqual([]);
	const [whole, door, both, near] = cameras.map((camera) => pictureOf(camera, tall));
	// The door is 0.8 wide: it takes most of the picture's width, and the whole tower no longer fits.
	const [left, right] = [door.seen([-0.4, 0.8, -0.85]), door.seen([0.4, 0.8, -0.85])];
	expect(Math.abs(right.x - left.x)).toBeGreaterThan(0.75);
	expect(door.inside([-0.4, 0, -0.85]) && door.inside([0.4, 1.6, -0.85])).toBe(true);
	expect(TOWER.every((corner) => door.inside(corner))).toBe(false);
	expect(Math.hypot(door.eye[0], door.eye[2] + 1.9)).toBeLessThan(Math.hypot(whole.eye[0], whole.eye[2] + 1.9) / 2);
	// Ann stands at left: her head and the car are both in it, and apart.
	const head: Vec3 = [-0.95, NECK + 0.25, 0];
	expect([both.inside(head, 0.95), both.inside(CAR_MIDDLE, 0.8)]).toEqual([true, true]);
	expect(Math.abs(both.seen(head).x - both.seen(CAR_MIDDLE).x)).toBeGreaterThan(0.4);
	// Near the car, it is larger than whole.
	expect(near.seen(CAR_MIDDLE).away).toBeLessThan(both.seen(CAR_MIDDLE).away);
});

test("the camera goes round who stands before a thing, stays inside the walls, and says what it cannot show", () => {
	// Dad stands at front, between the car at middle and where the camera would be.
	const scene = { things: [{ what: "Car", at: "middle" }], cast: [{ who: "Dad", at: "front" }, { who: "Ann", at: "back-left" }], shots: [{ shot: "detail", on: "Car.Window" }] };
	const { cameras, unseen } = built(scene), view = pictureOf(cameras[0], tall), window: Vec3 = [0, 1.1, 1.02];
	expect(unseen).toEqual([]);
	// Not along the line through him: he would hide the window.
	const aside = (place: Vec3) => { const [dx, dz] = [view.eye[0] - window[0], view.eye[2] - window[2]], long = Math.hypot(dx, dz); return Math.abs((place[0] - window[0]) * dz - (place[2] - window[2]) * dx) / long; };
	expect(aside([0, 0, 1.4])).toBeGreaterThan(0.3);
	expect(view.inside(window, 0.5)).toBe(true);
	// In a room, the camera of a tower that hardly fits stays before the back wall and between the side walls.
	const inRoom = built({ place: "room", things: [{ what: "Tower", at: "middle" }], cast: [], shots: [{ shot: "thing", on: "Tower" }] }), eye = pictureOf(inRoom.cameras[0], tall).eye;
	expect([Math.abs(eye[0]) < 2.7, eye[2] > -2.6]).toEqual([true, true]);
	// A door that looks at the back wall of a room: the tower itself, or that wall, is before it from wherever a camera can stand.
	const hidden = built({ place: "room", things: [{ what: "Tower", at: "door", faces: "back" }], cast: [], shots: [{ shot: "detail", on: "Tower.Door" }] });
	expect(hidden.unseen.join("\n")).toMatch(/^0 s: (Tower|the place) hides Tower\.Door in the detail shot, from every side it was tried\. Give it( or Tower)? another spot, turn Tower with faces\.$/);
});

test("from inside a thing the camera is in it and looks at who looks in, or out of its front", () => {
	const { cameras, shots } = built({ ...STANDS, cast: [{ who: "Ann", at: "front" }], shots: [{ shot: "inside", on: ["Car.Window", "Ann"] }, { shot: "inside", on: "Car", when: 3, move: "orbit-left" }, { shot: "inside", on: "left", when: 6 }] });
	expect(shots.map(({ shot, on }) => [shot, on])).toEqual([["inside", ["Car.Window", "Ann"]], ["inside", ["Car"]], ["inside", ["left"]]]);
	const [looksIn, out, spot] = cameras.map((camera) => pictureOf(camera, tall));
	// In the car, which is 1.6 wide and 3 long and turned half left: no further than its corner from its middle, and under its roof.
	for (const { eye } of [looksIn, out]) expect([Math.hypot(eye[0] - 0.95, eye[2]) < 1.7, eye[1] > 0.2 && eye[1] < 1.5]).toEqual([true, true]);
	// Ann's head is in the middle of the picture, seen through the window.
	const head = looksIn.seen([0, NECK + 0.25, 1.4]);
	expect([Math.abs(head.x) < 0.1, Math.abs(head.y) < 0.1]).toEqual([true, true]);
	expect(cameras[0].graphic!.params!.cameraFov).toBe(62);
	// Without anybody, it looks out of the front, and a look round leaves the camera where it is.
	const end = pictureOf(cameras[1], tall, cameras[1].duration - 0.05);
	expect(Math.hypot(...out.eye.map((value, i) => value - end.eye[i]))).toBeLessThan(0.05);
	expect(Math.hypot(...out.looks.map((value, i) => value - end.looks[i]))).toBeGreaterThan(0.5);
	// At a spot of the place it stands there.
	expect(Math.hypot(spot.eye[0] + 0.95, spot.eye[2])).toBeLessThan(0.6);
});

test("a scene nobody is in shows what stands there, or the middle of the place", () => {
	const { cameras, shots } = built({ things: [{ what: "Tower", at: "back" }], cast: [] });
	expect(shots).toEqual([{ at: 0, shot: "thing", on: ["Tower"] }]);
	for (const corner of TOWER) expect(pictureOf(cameras[0], tall).inside(corner)).toBe(true);
	const bare = built({ cast: [] });
	expect(bare.shots).toEqual([{ at: 0, shot: "wide", on: [] }]);
	expect(Object.values(bare.cameras[0].params!).every((value) => Number.isFinite(value))).toBe(true);
});

test("left alone, the camera shows a thing only when the words name it, and comes back", () => {
	const plan = (named?: { what: string; at: number }[]) => planShots({ length: 9, people: ["Ann", "Dad"], lines: [{ who: "Ann", from: 0.3, to: 2.3, words: heard("look at the tower over") }, { who: "Dad", from: 5, to: 8, words: [{ text: "yes", start: 5, end: 5.4 }] }], loud: [], first: true, tall: true, named });
	// Nothing named: exactly as before.
	expect(plan([])).toEqual(plan());
	expect(plan().some(({ shot }) => shot === "thing")).toBe(false);
	const shown = plan([{ what: "Tower", at: 1.5 }]), at = shown.findIndex(({ shot }) => shot === "thing");
	expect(shown[at]).toMatchObject({ shot: "thing", things: ["Tower"], on: [], from: 1.45 });
	expect(shown[at].to - shown[at].from).toBeCloseTo(1.4, 5);
	expect(shown[at + 1]).toMatchObject({ shot: shown[at - 1].shot, on: shown[at - 1].on });
	// In a whole scene: "tower" is said, "car" too; "machine" is not there.
	const { shots } = built(STANDS);
	expect(shots.filter(({ shot }) => shot === "thing").map(({ on }) => on)).toEqual([["Tower"], ["Car"]]);
	expect(built(STANDS, tall, "look at that over there it is so tall and mine is right beside it now").shots.some(({ shot }) => shot === "thing")).toBe(false);
	// Named as the scene begins, it is shown as soon as the first picture has had its time; far too soon after a cut, not at all.
	expect(plan([{ what: "Tower", at: 0.3 }]).find(({ shot }) => shot === "thing")!.from).toBeCloseTo(0.7, 5);
});

test("a spot shows what it is beside, a thin part its broad side, and nobody who is not named stands before the camera", () => {
	// The desk of the room, all of it, with the screen on it.
	const room = built({ place: "room", cast: [{ who: "Ann", at: "bed" }], shots: [{ shot: "thing", on: "desk" }] }), desk = pictureOf(room.cameras[0], tall);
	expect(room.unseen).toEqual([]);
	for (const corner of corners([-2.9, 0, -2.95], [-1.1, 1.8, -2])) expect(desk.inside(corner, 1)).toBe(true);
	// A flag 0.6 wide and 0.05 thick on a tower: seen from before it, not along its edge, though from far below the tower's own top hides it.
	const { cameras, unseen } = built({ things: [{ what: "Tower", at: "back" }], cast: [{ who: "Ann", at: "left" }], shots: [{ shot: "detail", on: "Tower.Flag", angle: "low" }] }), flag = pictureOf(cameras[0], tall);
	expect(unseen).toEqual([]);
	expect(Math.abs(flag.seen([0.6, 6.4, -1.9]).x - flag.seen([0, 6.4, -1.9]).x)).toBeGreaterThan(0.9);
	expect(flag.eye[1]).toBeLessThan(6.4);
	// Ann and Dad stand left and right before a door: the camera looks between them, not past the shoulder of one.
	const scene = { things: [{ what: "Tower", at: "back" }], cast: [{ who: "Ann", at: "left" }, { who: "Dad", at: "right" }] };
	const door = built({ ...scene, shots: [{ shot: "detail", on: "Tower.Door" }] }), eye = pictureOf(door.cameras[0], tall).eye;
	expect(door.unseen).toEqual([]);
	for (const x of [-0.95, 0.95]) expect(Math.hypot(eye[0] - x, eye[2])).toBeGreaterThan(0.75);
	// Named with the thing, somebody is beside it in the picture, whole, not behind it.
	const both = pictureOf(built({ things: [{ what: "Car", at: "middle" }], cast: [{ who: "Ann", at: "left" }], shots: [{ shot: "thing", on: ["Car", "Ann"] }] }).cameras[0], tall);
	expect(Math.abs(both.seen([-0.95, 0.9, 0]).x - both.seen([0, 0.9, 0]).x)).toBeGreaterThan(0.45);
});

test("check tells when the words name a thing that the given shot does not show", () => {
	const told = built({ ...STANDS, shots: [{ shot: "face", on: "Ann" }] }).unseen.join("\n");
	expect(told).toContain('1.5 s: "tower" is said, and Tower is not in the picture of the face shot from 0 s. In scenes[0].shots add {"shot":"thing","on":"Tower","when":"tower over there"}.');
	// Shown at its word, nothing is told; neither when a wide shot has it in the picture anyway.
	expect(built({ ...STANDS, shots: [{ shot: "face", on: "Ann" }, { shot: "thing", on: "Tower", when: "tower" }, { shot: "thing", on: ["Car", "Ann"], when: "my car" }] }).unseen).toEqual([]);
});
