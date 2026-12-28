import { expect, test } from "bun:test";
import { buildBlockyCharacter } from "@/model3d/blocky-character";
import { emptyGeometry, GlbWriter } from "@/model3d/glb-writer";
import { readOwnCharacter } from "@/model3d/own-character";
import { drawSkin } from "@/model3d/draw-skin";
import { CANVAS_UNITS } from "@/space3d/units";
import type { Vec3 } from "./rig";
import type { Heard } from "./said";
import { readOwnPlace } from "./own-place";
import { buildAnimation, readAnimation } from "./script";
import { between, solidOf } from "./sight";
import { FILES, pictureOf } from "./__tests__/made-up";
import { partsOf } from "@/model3d/named-parts";
import { readOwnThing } from "@/model3d/own-thing";
import { trianglesOf } from "@/model3d/surface";

/** A file of boxes that are named parts, and of empties: named places with nothing to show. */
function placeFile(parts: readonly { name: string; size: Vec3; middle: Vec3 }[], empties: readonly { name: string; at: Vec3 }[]): Uint8Array {
	const file = new GlbWriter(), geometry = emptyGeometry();
	for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) { geometry.pos.push(x, y, z); geometry.normal.push(0, 0, 1); geometry.uv.push(0, 0); }
	geometry.idx.push(0, 1, 2, 1, 3, 2, 4, 6, 5, 5, 6, 7, 0, 4, 1, 1, 4, 5, 2, 3, 6, 3, 7, 6, 0, 2, 4, 2, 6, 4, 1, 5, 3, 3, 5, 7);
	return file.finish({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: "Hall", children: [...parts, ...empties].map((_, i) => i + 1) }, ...parts.map(({ name, size, middle }) => ({ name, mesh: 0, translation: middle, scale: size })), ...empties.map(({ name, at }) => ({ name, translation: at }))], meshes: [{ primitives: [file.primitive(geometry, 0)] }], materials: [{}] });
}
/** A hall 10 wide and 8 deep, open to the front and to the sky, with a door in its back wall, a table and a low stage. */
const HALL = placeFile([
	{ name: "Floor", size: [10, 0.2, 8], middle: [0, -0.1, 0] }, { name: "WallBack", size: [10, 3, 0.2], middle: [0, 1.5, -4.1] }, { name: "WallLeft", size: [0.2, 3, 8], middle: [-5.1, 1.5, 0] }, { name: "WallRight", size: [0.2, 3, 8], middle: [5.1, 1.5, 0] },
	{ name: "Door", size: [1, 2, 0.1], middle: [2, 1, -3.95] }, { name: "Table", size: [1.6, 0.8, 0.8], middle: [-3, 0.4, -1] }, { name: "Stage", size: [3, 0.4, 2], middle: [0, 0.2, -2.5] },
], [{ name: "Window", at: [-4.5, 1.5, 1] }, { name: "Corner", at: [4, 0, 3] }]);
const hall = readOwnPlace(HALL, "hall"), tall = { width: 1080, height: 1920 }, pixels = tall.height / CANVAS_UNITS;
const own = readOwnCharacter(buildBlockyCharacter(drawSkin({})));
const assets = { character: (name: string) => ({ mediaId: name, own }), place: (name: string) => ({ mediaId: name, shape: hall.triangles! }), sky: (name: string) => ({ mediaId: name }) };
const talk = "so this is the hall and that is its door over there now come up on the stage with me today";
const heard: Heard[] = talk.split(" ").map((text, i) => ({ text, start: 0.3 + i * 0.4, end: 0.3 + i * 0.4 + 0.32 }));
const read = (scene: object) => readAnimation({ lines: [{ who: "Ann", says: talk }], scenes: [{ place: "hall.glb", ...scene }] }, ["Ann", "Dad"], { heard, length: heard.at(-1)!.end + 0.5, places: new Map([["hall.glb", hall.setting]]) });
const built = (scene: object) => { const { animation, problems } = read(scene); expect(problems).toEqual([]); const made = buildAnimation(animation, { canvas: tall, assets, id: "a" }), clips = made.scenes[0].compound!.elements!; return { ...made, animation, clips, cameras: clips.filter(({ graphic }) => graphic?.definitionId === "camera3d") }; };
const corners = (from: Vec3, to: Vec3): Vec3[] => Array.from({ length: 8 }, (_, corner) => [0, 1, 2].map((i) => (corner >> i & 1 ? to : from)[i]) as Vec3);

test("the parts and empties of a model are its spots, on the floor it has there, inside the walls it has", () => {
	const { setting, parts, empties } = hall, { spots } = setting;
	expect(parts).toEqual(["WallBack", "WallLeft", "WallRight", "Door", "Table", "Stage"]);
	expect(empties).toEqual(["Window", "Corner"]);
	// The walls are 5 to the sides and 4 behind; no roof, so it is day.
	expect([setting.walls, setting.light, setting.rises]).toEqual([{ side: 4.7, back: -3.7 }, "day", undefined]);
	// Before the door and before the table, on the side of the middle; what a look or a shot is of is the part itself.
	expect([spots.Door.z > -3.9 && spots.Door.z < -3 && Math.abs(spots.Door.x - 2) < 0.6, spots.Door.looks, spots.Door.shows!.slice(0, 2)]).toEqual([true, { x: 2, y: 1, z: -3.95 }, [[1.5, 0, -4], [2.5, 2, -3.9]]]);
	expect(Math.hypot(spots.Table.x + 3, spots.Table.z + 1)).toBeGreaterThan(0.9);
	expect(Math.hypot(spots.Table.x, spots.Table.z)).toBeLessThan(Math.hypot(3, 1));
	// A low, wide part is stood on; an empty is where it is, on the floor under it.
	expect(spots.Stage).toMatchObject({ x: 0, z: -2.5, y: 0.4 });
	expect([spots.Window, spots.Corner]).toEqual([{ x: -4.5, z: 1 }, { x: 4, z: 3 }]);
	// The usual spots are there too, on the stage where that is.
	expect([spots.left, spots.back.y, spots.front.y, Object.keys(spots).includes("off-left")]).toEqual([{ x: -0.95, z: 0 }, 0.4, undefined, true]);
	// A model nobody named anything in has the usual spots.
	expect(Object.keys(readOwnPlace(placeFile([{ name: "", size: [6, 0.2, 6], middle: [0, -0.1, 0] }], [])).setting.spots)).toContain("middle");
});

test("its names are where people stand, what they look at and what a shot is of, with characters of one's own", () => {
	const scene = { cast: [{ who: "Ann", at: "Stage" }, { who: "Dad", at: "Table" }], actions: [{ who: "Dad", do: "point", at: "Door", when: "its door" }], shots: [{ shot: "two" }, { shot: "thing", on: "Door", when: "its door" }, { shot: "detail", on: "Table", when: "come up", via: "sweep" }] };
	const { clips, cameras, unseen, notes } = built(scene);
	// Nothing hides what the shots are of, and the camera goes through nothing on its way.
	expect([...unseen, ...notes].filter((line) => /hides|goes through|stands near the camera/.test(line))).toEqual([]);
	// Ann stands on the stage, 0.4 high; Dad before the table on the floor.
	const ann = clips.find(({ name }) => name === "Ann")!, dad = clips.find(({ name }) => name === "Dad")!;
	expect([Number(ann.params!["transform.positionY"]), Math.abs(Number(dad.params!["transform.positionY"] ?? 0))]).toEqual([Math.round(-0.4 * pixels), 0]);
	expect(Number(ann.params!["transform.positionZ"])).toBeCloseTo(-2.5 * pixels, -1);
	// The door, all of it, from inside the hall, with no wall and no table between.
	const door = pictureOf(cameras[1], tall), walls = [solidOf(hall.triangles!)];
	for (const corner of corners([1.5, 0, -3.9], [2.5, 2, -3.9])) expect(door.inside(corner, 1)).toBe(true);
	expect([Math.abs(door.eye[0]) < 4.7, door.eye[2] > -3.7, door.eye[1] > 0.09]).toEqual([true, true, true]);
	expect(between(walls, [2, 1, -3.8], door.eye)).toBeUndefined();
	// On its way to the table the camera stays in the hall and over its floor.
	const run = cameras[1];
	for (let time = 0; time < run.duration; time += 1 / 30) { const { eye } = pictureOf(run, tall, time); expect([time.toFixed(2), Math.abs(eye[0]) < 4.9 && eye[2] > -3.9 && eye[1] > 0.09]).toEqual([time.toFixed(2), true]); }
	// A spot it has not is told with the names it has.
	const wrong = read({ cast: [{ who: "Ann", at: "Roof" }] }).problems.join("\n");
	expect(wrong).toContain('scenes[0].cast[0].at (in hall.glb): no "Roof"');
	expect(wrong).toContain("Door");
});

test("a part is stood on by how high its top lies, not by how thick it is: a table top and a thin roof are stood before", () => {
	const { spots } = readOwnPlace(placeFile([
		{ name: "Floor", size: [10, 0.2, 8], middle: [0, -0.1, 0] }, { name: "Step", size: [2, 0.2, 1], middle: [0, 0.1, -3] },
		{ name: "Top", size: [1.6, 0.1, 0.9], middle: [-3, 0.85, -1] }, { name: "Awning", size: [2, 0.1, 1], middle: [3, 2.5, -2] }, { name: "Block", size: [3, 1, 2], middle: [0, 0.5, 2.5] },
	], [{ name: "Up", at: [0, 1, 2.5] }]), "hall").setting;
	expect(spots.Step).toMatchObject({ x: 0, z: -3, y: 0.2 });
	// As thin as the step, and too high to step on: the spot is on the floor before them, on the side of the middle.
	for (const [name, x, z] of [["Top", -3, -1], ["Awning", 3, -2], ["Block", 0, 2.5]] as const) expect([name, spots[name].y, Math.hypot(spots[name].x - x, spots[name].z - z) > 0.9, Math.hypot(spots[name].x, spots[name].z) < Math.hypot(x, z)]).toEqual([name, undefined, true, true]);
	// An empty on something high is a spot up there.
	expect(spots.Up).toEqual({ x: 0, z: 2.5, y: 1 });
});

test("a thing at a spot that lies higher stands on its floor, and a shot of it looks up there", () => {
	const high = readOwnPlace(placeFile([{ name: "Floor", size: [12, 0.2, 12], middle: [0, -0.1, 0] }, { name: "Deck", size: [3, 2, 2], middle: [0, 1, -2.5] }], [{ name: "Up", at: [0, 2, -2.5] }, { name: "Down", at: [3, 0, 1] }]), "deck"), car = readOwnThing(FILES.Car, { stands: true });
	expect(high.setting.spots.Up).toEqual({ x: 0, z: -2.5, y: 2 });
	const made = (at: string) => {
		const { animation, problems } = readAnimation({ lines: [{ who: "Ann", says: talk }], scenes: [{ place: "deck.glb", things: [{ what: "Car", at }], cast: [{ who: "Ann", at: "front" }], shots: [{ shot: "thing", on: "Car" }] }] }, ["Ann", "Dad"], { heard, length: heard.at(-1)!.end + 0.5, places: new Map([["deck.glb", high.setting]]), things: ["Car"], partsOf: () => [...partsOf(FILES.Car).keys()] });
		expect(problems).toEqual([]);
		const clips = buildAnimation(animation, { canvas: tall, assets: { ...assets, place: (name: string) => ({ mediaId: name, shape: high.triangles! }), thing: (name: string) => ({ mediaId: name, own: car, shape: trianglesOf(FILES.Car) }) }, id: "a" }).scenes[0].compound!.elements!;
		return { thing: clips.find(({ name }) => name === "Car")!, camera: clips.find(({ graphic }) => graphic?.definitionId === "camera3d")! };
	};
	const [up, down] = [made("Up"), made("Down")], heightOf = ({ thing }: typeof up) => -Number(thing.params!["transform.positionY"] ?? 0) / pixels;
	// Two units higher than the same car on the floor.
	expect(heightOf(up) - heightOf(down)).toBeCloseTo(2, 1);
	// All of it is in the picture where it stands, from its wheels on the deck to its roof.
	const picture = pictureOf(up.camera, tall), [, tallness] = car.size;
	for (const y of [2, 2 + tallness / 2, 2 + tallness]) expect([y, picture.inside([0, y, -2.5], 1)]).toEqual([y, true]);
	// The camera looks at it up there: two units higher than at the same car on the floor.
	expect(picture.looks[1] - pictureOf(down.camera, tall).looks[1]).toBeCloseTo(2, 0);
});
