// Whether the fingers of somebody are on what they hold, on a character that has fingers.
import { expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { emptyGeometry, GlbWriter } from "@/model3d/glb-writer";
import { readOwnCharacter } from "@/model3d/own-character";
import { type GripName, readOwnThing } from "@/model3d/own-thing";
import { buildDefaultScene } from "@/timeline/scenes";
import { CANVAS_UNITS } from "@/space3d/units";
import { TICKS_PER_SECOND } from "@/wasm";
import { checkScene, readModel, readSurface } from "./check";
import { type Clip, readMade } from "./kept";
import type { Vec3 } from "./rig";
import { buildAnimation, readAnimation, thingsHeld } from "./script";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("../draft");

/** A closed box that stands on its zero. */
function box([width, height, depth]: Vec3): Uint8Array {
	const file = new GlbWriter(), shape = emptyGeometry();
	for (const x of [-0.5, 0.5]) for (const y of [0, 1]) for (const z of [-0.5, 0.5]) { shape.pos.push(x * width, y * height, z * depth); shape.normal.push(0, 0, 1); shape.uv.push(0, 0); }
	for (const [a, b, c, d] of [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]) shape.idx.push(a, b, c, a, c, d);
	return file.finish({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: "Box", mesh: 0 }], meshes: [{ primitives: [file.primitive(shape, 0)] }], materials: [{}] });
}
const canvas = { width: 1080, height: 1920 }, pixels = canvas.height / CANVAS_UNITS, LENGTH = 5;
const own = readOwnCharacter(new Uint8Array(readFileSync(path.join(import.meta.dir, "../../../public/characters/streamer.glb"))), {}), built = own.build([]), person = readSurface(built, readModel(built));

/** Ann with a thing in her hand, who gives it to Ben. */
function scene(file: Uint8Array, grip?: GripName): { clips: Clip[]; look: (clips: Clip[]) => string[]; all: (clips: Clip[]) => string[] } {
	const { animation, problems } = readAnimation({ lines: [{ who: "Ann", says: "this one is for you", from: 0.4, to: 2 }], scenes: [{ place: "yard", cast: [{ who: "Ann", at: "left", holds: "Thing" }, { who: "Ben", at: "right" }], actions: [{ who: "Ann", do: "offer", when: 0.8 }, { who: "Ben", do: "take", when: 2 }], shots: [{ shot: "two" }] }] } as never, ["Ann", "Ben"], { heard: null, length: LENGTH, things: ["Thing"] } as never);
	expect(problems).toEqual([]);
	const thing = readOwnThing(file, { ...(grip && { grip }), stands: !thingsHeld(animation).has("Thing") }), media = (name: string) => ({ mediaId: name });
	const { scenes } = buildAnimation(animation, { canvas, assets: { character: (name: string) => ({ mediaId: name, own }), thing: (name: string) => ({ mediaId: name, own: thing }), place: media, sky: media } as never, id: "a" }), root = buildDefaultScene({ name: "Main", isMain: true });
	const made = computeAgentDraft({ scenes: [root], rootSceneId: root.id, ops: scenes.map((element) => ({ op: "add", element, track: { name: "Main", type: "video" } })) as never, canvas, fps: { numerator: 30, denominator: 1 }, ripple: false, mediaFor: (element) => (element.mediaId ? { id: element.mediaId, type: "model" } : undefined), isModel: () => true }).scenes;
	const models = new Map([["Ann", person], ["Ben", person], ["Thing", readSurface(file, readModel(file))]]);
	return { clips: Object.values(readMade({ root: made[0], scenes: made, mine: () => true }).scenes)[0].clips, all: (clips) => checkScene({ clips, models, canvas, length: LENGTH }).map(({ says }) => says), look: (clips) => checkScene({ clips, models, canvas, length: LENGTH }).map(({ says }) => says).filter((says) => / hand (touches|goe?s? \d|is on one side)/.test(says)) };
}
/** The thing this far off, in units down. */
const aside = (clips: Clip[], by: number) => { const thing = clips.find(({ name }) => name === "Thing")!; for (const key of thing.animations["transform.positionY"]!.keys) (key as { value: number }).value += by * pixels; return clips; };

test("thumb and fingers lie on what they hold, neither beside it nor in it, from hand to hand (L040)", () => {
	for (const [size, grip] of [[[0.17, 0.107, 0.004]], [[0.3, 0.22, 0.04], "level"], [[0.3, 0.12, 0.3], "palm"]] as [Vec3, GripName?][]) { const { clips, look } = scene(box(size), grip); expect(look(clips)).toEqual([]); }
});

test("a thing that goes along beside the fingers, and a finger in it, are told with whose hand and how far", () => {
	const card = scene(box([0.17, 0.107, 0.004]));
	expect(card.look(aside(card.clips, -0.33)).join("; ")).toMatch(/no finger of Ann's right hand touches Thing, which goes along \d+(\.\d)? cm beside it/);
	const cake = scene(box([0.4, 0.4, 0.4]), "palm");
	expect(cake.look(aside(cake.clips, 0.2)).join("; ")).toMatch(/of Ann's right hand goe?s? \d+(\.\d)? cm into Thing/);
});

test("pupils that glance stay before the white of a round eye, and one that is moved flat to the side is told about (L041)", () => {
	const { clips, all } = scene(box([0.17, 0.107, 0.004])), ann = clips.find(({ name }) => name === "Ann")!;
	expect(ann.animations["part.PupilR.positionZ"]!.keys.map(({ value }) => Math.abs(Number(value))).sort((a, b) => b - a)[0]).toBeGreaterThan(0.0004);
	expect(all(clips).filter((says) => says.includes("pupil"))).toEqual([]);
	const still = (value: number) => ({ keys: [{ time: 0, value, segmentToNext: "linear" }] }) as unknown as Clip["animations"][string];
	Object.assign(ann.animations, { "part.PupilR.positionX": still(0.01), "part.PupilR.positionY": still(0), "part.PupilR.positionZ": still(0) });
	expect(all(clips).join("; ")).toMatch(/the right pupil of Ann goes behind the white of the eye, which is round\. Bring it 0\.00\d further to the front there: part\.PupilR\.positionZ/);
});

test("an elbow that is moved into its own body is told about, and one that holds, gives and takes is not in there", () => {
	const { clips, all } = scene(box([0.17, 0.107, 0.004])), ann = clips.find(({ name }) => name === "Ann")!;
	expect(all(clips).filter((says) => says.includes("elbow"))).toEqual([]);
	const still = (value: number) => ({ keys: [{ time: 0, value, segmentToNext: "linear" }] }) as unknown as Clip["animations"][string];
	Object.assign(ann.animations, { "part.ArmR.rotationX": still(-25), "part.ArmR.rotationY": still(0), "part.ArmR.rotationZ": still(65) });
	expect(all(clips).join("; ")).toMatch(/Ann's right elbow is 0\.\d+ inside their body\. Swing it out: part\.ArmR\.rotationZ below 0/);
});

test("a thing nobody holds is not told about", () => {
	const { clips, look } = scene(box([0.17, 0.107, 0.004])), thing = clips.find(({ name }) => name === "Thing")!;
	thing.animations = {};
	Object.assign(thing.params, { "transform.positionX": 0, "transform.positionY": 0, "transform.positionZ": -3 * pixels });
	expect(look(clips)).toEqual([]);
	expect(clips[0].startTime / TICKS_PER_SECOND).toBe(0);
});

test("something flat needs a finger on both sides, or a hand under it", () => {
	/** Somebody made of boxes, with a thumb over the card and a finger under it, or only one of them. */
	const body = (fingers: Record<string, number>) => {
		const file = new GlbWriter(), nodes: object[] = [], meshes: object[] = [];
		const put = (name: string, translation: Vec3, [w, h, d]: Vec3, children: number[] = []) => {
			const shape = emptyGeometry();
			for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) { shape.pos.push(x * w, y * h, z * d); shape.normal.push(0, 0, 1); shape.uv.push(0, 0); }
			shape.idx.push(0, 1, 3, 4, 6, 7);
			return nodes.push({ name, translation, mesh: meshes.push({ primitives: [file.primitive(shape, 0)] }) - 1, ...(children.length && { children }) }) - 1;
		};
		const hand = put("HandR", [0, -0.5, 0], [0.1, 0.1, 0.1], Object.entries(fingers).flatMap(([name, y]) => [put(name, [0.15, y, 0], [0.1, 0.04, 0.04]), put(`${name}2`, [0.2, y, 0], [0.05, 0.04, 0.04])]));
		const top = [put("Head", [0, 1.5, 0], [0.4, 0.4, 0.4]), put("ArmR", [-0.3, 1.4, 0], [0.1, 0.1, 0.1], [hand]), put("LegR", [-0.1, 0.7, 0], [0.1, 1.4, 0.1])];
		const glb = file.finish({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: top }], nodes: nodes as never, meshes: meshes as never, materials: [{}] });
		return readSurface(glb, readModel(glb));
	};
	const card = box([0.2, 0.01, 0.1]), thing = readSurface(card, readModel(card)), goes = (from: number) => ({ keys: [{ time: 0, value: from * pixels, segmentToNext: "linear" }, { time: 3 * TICKS_PER_SECOND, value: (from + 1) * pixels, segmentToNext: "linear" }] }) as unknown as Clip["animations"][string];
	const look = (fingers: Record<string, number>) => {
		const base = scene(card).clips.find(({ name }) => name === "Ann")!, clip = (name: string, x: number, y: number): Clip => ({ ...base, id: name, name, mediaId: name, params: { "transform.positionY": -y * pixels, "transform.positionZ": 0 }, animations: { "transform.positionX": goes(x) } });
		return checkScene({ clips: [clip("Ann", 0, 0), clip("Card", -0.08, 0.895)], models: new Map([["Ann", body(fingers)], ["Card", thing]]), canvas, length: 3 }).map(({ says }) => says).filter((says) => says.includes("hand"));
	};
	expect(look({ ThumbR: 0.026, IndexR: -0.026 })).toEqual([]);
	expect(look({ IndexR: -0.026, ThumbR: 0.2 })).toEqual([]);
	expect(look({ ThumbR: 0.026, IndexR: -0.2 })).toEqual([expect.stringContaining("Ann's right hand is on one side of Card only, so nothing holds it")]);
});
