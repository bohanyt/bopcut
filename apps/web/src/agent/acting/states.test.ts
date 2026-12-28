import { expect, test } from "bun:test";
import { buildPlace } from "@/model3d/blocky-place";
import { partsOf } from "@/model3d/named-parts";
import { readOwnThing } from "@/model3d/own-thing";
import { trianglesOf } from "@/model3d/surface";
import { readOwnPlace } from "./own-place";
import type { Heard } from "./said";
import { buildAnimation, partKeys, readAnimation, readThings } from "./script";
import { boxesFile, FILES } from "./__tests__/made-up";

const car = readOwnThing(FILES.Car, { stands: true }), wreck = readOwnThing(FILES.Tower, { stands: true }), yard = trianglesOf(buildPlace("yard"))!;
/** A car whose roof comes off and whose window is only there once it is broken, or that is another file as a wreck. */
const STATES = { open: { hide: ["Roof"] }, broken: { hide: ["Roof"], show: ["Window"] }, wreck: { model: "wreck.glb" } };
const HALL = boxesFile([{ name: "Floor", size: [10, 0.2, 8], middle: [0, -0.1, 0] }, { name: "Sign", size: [1, 0.6, 0.1], middle: [2, 1.5, -3] }, { name: "Crate", size: [0.8, 0.8, 0.8], middle: [-3, 0.4, -1] }]), hall = readOwnPlace(HALL, "hall");
const assets = {
	character: (name: string) => ({ mediaId: name }), sky: (name: string) => ({ mediaId: name }),
	place: (name: string) => ({ mediaId: `place ${name}`, shape: name === "yard" ? yard : hall.triangles! }),
	thing: (name: string) => ({ mediaId: name, own: car, shape: trianglesOf(FILES.Car), states: { open: { hide: ["Roof"] }, broken: { hide: ["Roof"], show: ["Window"] }, wreck: { model: { mediaId: "Wreck", own: wreck } } } }),
};
const talk = "this is my car and now it melts right here oh no look at it then it is gone for good today";
const heard: Heard[] = talk.split(" ").map((text, i) => ({ text, start: 0.3 + i * 0.4, end: 0.3 + i * 0.4 + 0.32 }));
/** "car" begins at 1.5 s, "melts" at 3.1 s, "gone" at 7.5 s; a second scene begins just before "oh" at 4.3 s. */
const read = (scenes: object[]) => readAnimation({ lines: [{ who: "Ann", says: talk }], scenes }, ["Ann", "Dad"], { heard, length: heard.at(-1)!.end + 0.5, things: ["Car"], partsOf: () => [...partsOf(FILES.Car).keys()], statesOf: () => Object.keys(STATES), places: new Map([["hall.glb", hall.setting]]) });
const built = (scenes: object[]) => { const { animation, problems } = read(scenes); expect(problems).toEqual([]); const made = buildAnimation(animation, { canvas: { width: 1080, height: 1920 }, assets, id: "a" }); return { ...made, animation, clips: made.scenes.map(({ compound }) => compound!.elements!) }; };
const STOOD = { place: "yard", cast: [{ who: "Ann", at: "left" }] };
const keysOf = (clip: { keyframes?: { path: string; time: number; value: unknown; interpolation?: string }[] }, path: string) => (clip.keyframes ?? []).filter((key) => key.path === path).map(({ time, value }) => [time, value]);

test("the looks of a thing are read, and what is wrong is told with what to send", () => {
	expect(readThings([{ name: "Car", model: "car.glb", states: STATES }], []).things[0].states).toEqual(STATES);
	const wrong = readThings([{ name: "Car", model: "car.glb", states: { gone: { hide: ["Roof"] }, both: { model: "a.glb", hide: ["Roof"] }, none: {} } }], []).problems.join("\n");
	expect(wrong).toContain("things[0].states: gone is there already (there: as its file is, gone: not seen). Give yours another name");
	expect(wrong).toContain("things[0].states.both: either model, or hide and show of the parts of its own file");
	expect(wrong).toContain('things[0].states: other looks by a name, each {"model": another GLB} or {"hide": [parts], "show": [parts]}');
	const told = read([{ ...STOOD, things: [{ what: "Car", at: "middle", state: "brokn" }, { what: "Car", state: "melted", from: "melts" }, { what: "Tower", state: "gone" }, { what: "Car", state: "gone", from: 99 }, { what: "Car", at: "right", from: 2 }] }]).problems.join("\n");
	expect(told).toContain('scenes[0].things[0].state: no "brokn" (did you mean broken?). Pick one of there, gone, open, broken, wreck');
	expect(told).toContain('scenes[0].things[1].state: no "melted"');
	expect(told).toContain('scenes[0].things[2].what: no "Tower"');
	expect(told).toContain("scenes[0].things[3].from: 99 is not inside 0 to 9.5 s");
	expect(told).toContain('scenes[0].things[4].from: only for a change later in the scene, which has no at: {"what": "Car", "state": "gone", "from": "the words said then"}');
	// Nothing stands there: said with what to give first.
	expect(read([{ ...STOOD, things: [{ what: "Car", state: "gone" }] }]).problems.join("\n")).toContain('scenes[0].things[0]: nothing stands in this scene whose look could change. Give the thing a spot first: {"what": "Car", "at": "middle"}');
});

test("parts of a thing go and come at a word, with a cut or a short pop, and it stays so in the next scene", () => {
	const { animation, clips } = built([
		{ ...STOOD, things: [{ what: "Car", at: "middle" }, { what: "Car", state: "broken", from: "melts", pop: true }] },
		{ ...STOOD, from: "oh no", things: [{ what: "Car", at: "middle" }, { what: "Car", state: "there", from: "gone" }] },
	]);
	expect(animation.scenes[0].changes).toEqual([{ what: "Car", state: "broken", at: 3.1, pop: true }]);
	const [first, second] = clips.map((scene) => scene.filter(({ name }) => name === "Car"));
	// One clip all through: the window, which only the broken car has, is not seen until the word, the roof until then.
	expect(first.map(({ start, duration }) => [start, duration])).toEqual([[0, animation.scenes[0].to - animation.scenes[0].from]]);
	expect(keysOf(first[0], "part.Window.visible")).toEqual([[0, false], [3.1, true]]);
	expect(keysOf(first[0], "part.Roof.visible")).toEqual([[3.1, false]]);
	expect(first[0].keyframes!.filter(({ path }) => path.endsWith(".visible")).every(({ interpolation }) => interpolation === "hold")).toBe(true);
	// What comes pops: small, a little too large, as it is, within a fifth of a second. What goes is cut.
	expect(keysOf(first[0], "part.Window.scale")).toEqual([[3.1, 0.3], [3.18, 1.18], [3.28, 1]]);
	expect(keysOf(first[0], "part.Roof.scale")).toEqual([]);
	// The next scene says nothing of its look: still broken, until it is as its file is again, with a cut.
	expect(animation.scenes[1].things[0].state).toBe("broken");
	const back = Math.round((7.5 - animation.scenes[1].from) * 30) / 30;
	expect(keysOf(second[0], "part.Roof.visible")).toEqual([[0, false], [back, true]]);
	// The window, which only the broken car has, goes again then.
	expect(keysOf(second[0], "part.Window.visible")).toEqual([[back, false]]);
	expect(keysOf(second[0], "part.Roof.scale")).toEqual([]);
});

test("a thing is not there yet, comes, and is another file from a moment on", () => {
	const { clips, animation, unseen } = built([{ ...STOOD, things: [{ what: "Car", at: "middle", state: "gone" }, { what: "Car", state: "there", from: "car", pop: true }, { what: "Car", state: "wreck", from: "melts" }, { what: "Car", state: "gone", from: "gone" }], shots: [{ shot: "thing", on: "Car" }, { shot: "close", on: "Ann", when: "and now" }, { shot: "thing", on: "Car", when: "for good" }] }]);
	const length = animation.scenes[0].to, cars = clips[0].filter(({ name }) => name === "Car");
	// From "car" on the car's own file, from "melts" the other one, from "gone" nothing.
	expect(cars.map(({ agent_id, mediaId, start, duration }) => [agent_id, mediaId, start, Math.round(duration * 100) / 100])).toEqual([["a-scene-1-thing-car", "Car", 1.5, 1.6], ["a-scene-1-thing-car-2", "Wreck", 3.1, 4.4]]);
	expect(length).toBeGreaterThan(7);
	// It pops in as a whole; the other file comes with a cut, in its own size, where the car stood.
	expect(car.scale).toBe(1);
	expect(keysOf(cars[0], "modelScale")).toEqual([[0, 0.3], [0.08, 1.18], [0.18, 1]]);
	expect(keysOf(cars[0], "part.Window.visible")).toEqual([[0, false]]);
	expect([cars[1].keyframes, cars[1].params!["transform.positionX"], cars[1].model3d!.params!.modelScale]).toEqual([undefined, cars[0].params!["transform.positionX"], wreck.scale]);
	// A shot of it while it is gone is told.
	expect(unseen.filter((line) => line.includes("is gone then"))).toEqual(["0 s: Car is gone then, so the thing shot shows where it stood. Give the shot or the change another time.", `${Math.round(animation.scenes[0].shots![2].from * 100) / 100} s: Car is gone then, so the thing shot shows where it stood. Give the shot or the change another time.`]);
});

test("a named part of a place of one's own goes and comes, and a thing without looks is as it was", () => {
	const { clips, animation } = built([
		{ place: "hall.glb", cast: [{ who: "Ann", at: "left" }], things: [{ what: "Sign", state: "gone" }, { what: "Sign", state: "there", from: "melts", pop: true }, { what: "Crate", state: "gone", from: "car" }] },
		{ place: "hall.glb", from: "oh no", cast: [{ who: "Ann", at: "left" }] },
	]);
	const [place, next] = clips.map((scene) => scene.find(({ name }) => name === "Place")!);
	expect(keysOf(place, "part.Sign.visible")).toEqual([[0, false], [3.1, true]]);
	expect(keysOf(place, "part.Sign.scale")).toEqual([[3.1, 0.3], [3.18, 1.18], [3.28, 1]]);
	expect(keysOf(place, "part.Crate.visible")).toEqual([[1.5, false]]);
	// In the next scene there the crate is still gone, and the sign is there.
	expect(animation.scenes[1].changes).toEqual([{ what: "Crate", state: "gone", at: 0, part: true }]);
	expect(next.keyframes!.map(({ path, time, value }) => [path, time, value as unknown])).toEqual([["part.Crate.visible", 0, false]]);
	// One of the places that come with the editor has no parts to name.
	expect(read([{ ...STOOD, things: [{ what: "Fence", state: "gone" }] }]).problems.join("\n")).toContain("nothing stands in this scene whose look could change");
	// No look asked for: one clip all through the scene, without what only another look shows.
	const plain = built([{ ...STOOD, things: [{ what: "Car", at: "middle" }] }]).clips[0].filter(({ name }) => name === "Car");
	expect(plain.map(({ agent_id, start }) => [agent_id, start])).toEqual([["a-scene-1-thing-car", 0]]);
	expect(plain[0].keyframes!.map(({ path, time, value }) => [path, time, value as unknown])).toEqual([["part.Window.visible", 0, false]]);
	// Keys of a part that goes near the end of a clip stay inside it.
	expect(partKeys([{ at: 0, hidden: new Set(["A B"]) }, { at: 0.9, hidden: new Set(), pop: true }], 1).map(({ path, time }) => [path, time])).toEqual([["part.A_B.visible", 0], ["part.A_B.visible", 0.9], ["part.A_B.scale", 0.9], ["part.A_B.scale", 0.98], ["part.A_B.scale", 1]]);
});

test("of two parts of the place that come at the same word, only the one that asks for it pops", () => {
	const { clips } = built([{ place: "hall.glb", cast: [{ who: "Ann", at: "left" }], things: [{ what: "Sign", state: "gone" }, { what: "Crate", state: "gone" }, { what: "Sign", state: "there", from: "melts", pop: true }, { what: "Crate", state: "there", from: "melts" }] }]);
	const place = clips[0].find(({ name }) => name === "Place")!;
	expect([keysOf(place, "part.Sign.visible"), keysOf(place, "part.Crate.visible")]).toEqual([[[0, false], [3.1, true]], [[0, false], [3.1, true]]]);
	expect(keysOf(place, "part.Sign.scale")).toEqual([[3.1, 0.3], [3.18, 1.18], [3.28, 1]]);
	expect(keysOf(place, "part.Crate.scale")).toEqual([]);
});
