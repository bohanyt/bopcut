import { afterAll, expect, mock, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildBlockyCharacter } from "@/model3d/blocky-character";
import { drawSkin } from "@/model3d/draw-skin";
import { emptyGeometry, GlbWriter } from "@/model3d/glb-writer";
import { CANVAS_UNITS } from "@/space3d/units";
import { buildDefaultScene } from "@/timeline/scenes";
import { TICKS_PER_SECOND } from "@/wasm";
import { checkScene, type Over, readModel, readSurface } from "./check";
import { actingLines } from "./check-timeline";
import { type Clip, readMade } from "./kept";
import { buildAnimation, readAnimation } from "./script";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("../draft");

const canvas = { width: 1080, height: 1920 }, T = TICKS_PER_SECOND, LENGTH = 5;
const person = readModel(buildBlockyCharacter(drawSkin({}))), models = new Map([["Ann", person], ["Ben", person]]);
/** A scene on the timeline as make_animation places it. */
function placed(more: object = {}, start = 0) {
	const { animation, problems } = readAnimation({ lines: [{ who: "Ann", says: "is that my cup over there", from: 0.6, to: 4.2 }], scenes: [{ place: "yard", cast: [{ who: "Ann", at: "left" }, { who: "Ben", at: "right" }], shots: [{ shot: "two" }], ...more }] } as never, ["Ann", "Ben"], { heard: null, length: LENGTH });
	expect(problems).toEqual([]);
	const media = (name: string) => ({ mediaId: name });
	const { scenes } = buildAnimation(animation, { canvas, assets: { character: media, place: media, sky: media }, id: "a", start }), root = buildDefaultScene({ name: "Main", isMain: true });
	const result = computeAgentDraft({
		scenes: [root], rootSceneId: root.id, ops: scenes.map((element) => ({ op: "add", element, track: { name: "Main", type: "video" } })) as never, canvas, fps: { numerator: 30, denominator: 1 }, ripple: false,
		mediaFor: (element) => (element.mediaId ? { id: element.mediaId, type: "model" } : undefined), isModel: () => true,
	});
	return result.scenes;
}
const scene = (more?: object): Clip[] => { const scenes = placed(more); return Object.values(readMade({ root: scenes[0], scenes, mine: () => true }).scenes)[0].clips; };
const says = (clips: Clip[], over?: Over[]) => checkScene({ clips, models, canvas, length: LENGTH, over });
const named = (clips: Clip[], name: string) => clips.find((clip) => clip.name === name)!;
const keys = (...list: [number, number][]) => ({ keys: list.map(([time, value]) => ({ time: Math.round(time * T), value, segmentToNext: "linear" as const })) }) as unknown as Clip["animations"][string];

test("what make_animation makes has nothing to say about it: walking, turning, running, sitting down", () => {
	expect(says(scene())).toEqual([]);
	expect(says(scene({ actions: [{ who: "Ann", do: "walk", to: "middle", when: 1 }, { who: "Ben", do: "wave", when: 2 }, { who: "Ann", do: "tap", at: "Ben", when: 3.4 }] }))).toEqual([]);
	expect(says(scene({ place: "room", cast: [{ who: "Ann", at: "left" }, { who: "Ben", at: "door" }], shots: [{ shot: "wide" }], actions: [{ who: "Ben", do: "run", to: "bed", when: 1 }] }))).toEqual([]);
});

test("a foot that slides, a knee and an elbow the wrong way, and a jump, each with its time and what to change", () => {
	const clips = scene(), ann = named(clips, "Ann");
	const from = ann.params["transform.positionX"] as number, pixels = canvas.height / CANVAS_UNITS;
	ann.animations["transform.positionX"] = keys([0, from], [1, from], [2, from + pixels], [5, from + pixels]);
	ann.animations["part.ForearmL.rotationX"] = keys([0, 0], [3, 0], [3.3, 70], [3.8, 70], [4, 0]);
	ann.animations["part.Head.rotationY"] = keys([0, 0], [4.5, 0], [4.52, 80], [5, 80]);
	const found = says(clips), one = (text: string) => found.find((each) => each.says.includes(text))!;
	expect(one("Ann's right foot slides")).toBeDefined();
	expect(one("Ann's left foot slides").from).toBeCloseTo(1, 0);
	expect(one("Ann's left elbow bends backwards. part.ForearmL.rotationX").from).toBeGreaterThan(2.9);
	expect(one("Ann's Head jumps").from).toBeCloseTo(4.5, 1);
	expect(found.some((each) => each.says.includes("Ben"))).toBe(false);
});

test("somebody in the air, and a statue", () => {
	const clips = scene(), ben = named(clips, "Ben");
	ben.params["transform.positionY"] = -300;
	ben.animations = {};
	const found = says(clips).map((each) => each.says).join("; ");
	expect(found).toContain("Ben hangs");
	expect(found).toContain("Ben does not move at all for");
});

test("somebody on a stage of the place stands on it, and hangs when nothing is under the feet", () => {
	const file = new GlbWriter(), top = emptyGeometry();
	for (const x of [-1, 1]) for (const z of [-1, 1]) { top.pos.push(x, 0, z); top.normal.push(0, 1, 0); top.uv.push(0, 0); }
	top.idx.push(0, 1, 2, 1, 3, 2);
	const glb = file.finish({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: "Stage", mesh: 0 }], meshes: [{ primitives: [file.primitive(top, 0)] }], materials: [{}] });
	const stage = readSurface(glb, readModel(glb)), pixels = canvas.height / CANVAS_UNITS;
	/** Ben 300 px up, and the top of a stage at that height, `aside` units from under him. */
	const on = (aside: number) => {
		const clips = scene(), ben = named(clips, "Ben");
		ben.params["transform.positionY"] = ((ben.params["transform.positionY"] as number | undefined) ?? 0) - 300;
		for (const key of ben.animations["transform.positionY"]?.keys ?? []) (key as { value: number }).value -= 300;
		const clip: Clip = { ...ben, id: "stage", name: "Stage", mediaId: "Stage", params: { "transform.positionX": (ben.params["transform.positionX"] as number) + aside * pixels, "transform.positionY": -300, "transform.positionZ": (ben.params["transform.positionZ"] as number | undefined) ?? 0 }, animations: {} };
		return checkScene({ clips: [...clips, clip], models: new Map([...models, ["Stage", stage]]), canvas, length: LENGTH }).map((each) => each.says).join("; ");
	};
	expect(on(0)).not.toContain("hangs");
	expect(on(3)).toContain("Ben hangs 0.4");
});

test("the floor is where the scene has it: a whole scene lower than 0, walking, and one of them in the air there", () => {
	const lower = (list: Clip[], by: number, who?: string) => {
		for (const clip of list) if (!who || clip.name === who) {
			clip.params["transform.positionY"] = ((clip.params["transform.positionY"] as number | undefined) ?? 0) + by;
			for (const key of clip.animations["transform.positionY"]?.keys ?? []) (key as { value: number }).value += by;
		}
		return list;
	};
	const walks = { actions: [{ who: "Ann", do: "walk", to: "middle", when: 1 }] };
	expect(says(lower(scene(walks), 662))).toEqual([]);
	expect(says(lower(lower(scene(walks), 662), -300, "Ben")).map((each) => each.says).join("; ")).toContain("Ben hangs 0.4");
});

test("a text over a face, a face out of the picture, and two in one place", () => {
	const clips = scene();
	const text = (y: number): Over => ({ name: "Sale", from: 1, to: 3, x: 0, y, wide: 1.8, high: 0.5 });
	expect(says(clips, [text(0.8)])).toEqual([]);
	const covered = says(clips, [text(-0.05)]).filter((each) => each.says.includes('the text "Sale" lies over'));
	expect(covered.length).toBeGreaterThan(0);
	expect(covered[0].from).toBeCloseTo(1, 1);
	// Beside the face there is room.
	expect(says(clips, [{ ...text(-0.05), x: 0, wide: 0.01 }])).toEqual([]);

	const camera = clips.find(({ definitionId }) => definitionId === "camera3d")!;
	camera.animations["transform.positionX"] = keys([0, 6000], [5, 6000]);
	expect(says(clips).map((each) => each.says).join("; ")).toContain("Ann talks, and their face is not in the picture");

	const close = scene(), [ann, ben] = [named(close, "Ann"), named(close, "Ben")];
	for (const axis of ["X", "Z"]) { ben.params[`transform.position${axis}`] = ann.params[`transform.position${axis}`]; ben.animations[`transform.position${axis}`] = ann.animations[`transform.position${axis}`]; }
	expect(says(close).some((each) => each.says.includes("the heads of Ben and Ann go into each other"))).toBe(true);
});

test("a wrist that breaks off is told about where it is seen from near, and only there", () => {
	const bent = (shot: string, by: number) => {
		const clips = scene({ shots: [{ shot, on: "Ann" }] }), ann = named(clips, "Ann");
		for (const part of Object.keys(ann.animations)) if (/^part\.(Arm|Forearm|Hand|Shoulder|Twist)R\./.test(part)) delete ann.animations[part];
		ann.animations["part.ArmR.rotationX"] = keys([0, -20], [5, -20]);
		ann.animations["part.ForearmR.rotationX"] = keys([0, -80], [5, -80]);
		ann.animations["part.HandR.rotationX"] = keys([0, 0], [1, 0], [1.5, by], [3.5, by], [4, 0]);
		return says(clips).filter((each) => each.says.includes("wrist is bent"));
	};
	const [found] = bent("hand", 62);
	expect(found.says).toContain("Ann's right wrist is bent by 62 degrees");
	expect([found.from > 1, found.to < 4.1]).toEqual([true, true]);
	expect(bent("hand", 40)).toEqual([]);
	expect(bent("wide", 62)).toEqual([]);
});

test("a thing before the mouth, and one in the air away from every hand", () => {
	const file = new GlbWriter(), board = emptyGeometry(), pixels = canvas.height / CANVAS_UNITS;
	for (const x of [-0.4, 0.4]) for (const y of [-0.3, 0.3]) for (const z of [-0.01, 0.01]) { board.pos.push(x, y, z); board.normal.push(0, 0, 1); board.uv.push(0, 0); }
	board.idx.push(0, 1, 2, 5, 6, 7);
	const model = readModel(file.finish({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: "Board", mesh: 0 }], meshes: [{ primitives: [file.primitive(board, 0)] }], materials: [{}] }));
	const held = (up: number) => {
		const clips = scene(), ann = named(clips, "Ann"), x = ann.params["transform.positionX"] as number, y = -up * pixels, z = 0.7 * pixels;
		const clip: Clip = { ...ann, id: "board", name: "Board", mediaId: "Board", params: { "transform.positionX": x, "transform.positionY": y, "transform.positionZ": z }, animations: { "transform.positionY": keys([0, y], [5, y]) } };
		return checkScene({ clips: [...clips, clip], models: new Map([...models, ["Board", model]]), canvas, length: LENGTH }).map((each) => each.says).join("; ");
	};
	expect(held(1.5)).toContain("Board hides the mouth of Ann");
	expect(held(1.5)).toContain("Board hangs in the air");
	expect(held(0.7)).not.toContain("hides");
});

const data = process.env.BOPENCUT_DATA;
afterAll(() => { if (data === undefined) delete process.env.BOPENCUT_DATA; else process.env.BOPENCUT_DATA = data; });
test("a saved timeline is looked over by its own seconds, only where it is asked", async () => {
	const folder = await fs.mkdtemp(path.join(os.tmpdir(), "acting-")), media = path.join(folder, "projects", "p1", "media");
	process.env.BOPENCUT_DATA = folder;
	try {
		await fs.mkdir(path.join(media, "_metadata"), { recursive: true });
		for (const name of ["Ann", "Ben"]) {
			await fs.writeFile(path.join(media, `${name}.glb`), buildBlockyCharacter(drawSkin({})));
			await fs.writeFile(path.join(media, "_metadata", `${name}.json`), JSON.stringify({ name, type: "model", diskFile: `${name}.glb` }));
		}
		const scenes = placed({ shots: [{ shot: "two" }] }, 2), inside = scenes.find(({ space }) => space === "3d")!;
		const look = (part: { from?: number; to?: number } = {}) => actingLines({ projectId: "p1", scene: scenes[0], scenes, canvas, signal: AbortSignal.timeout(10_000), ...part });
		expect(await look()).toEqual([]);
		const ann = [inside.tracks.main, ...inside.tracks.overlay].flatMap((track): { name: string; animations?: unknown }[] => track.elements).find(({ name }) => name === "Ann")!;
		ann.animations = { ...(ann.animations as object), "part.ForearmL.rotationX": keys([0, 0], [1, 0], [1.3, 70], [1.8, 70], [2, 0]) };
		// Second 1 of the scene is second 3 of the timeline.
		expect(await look()).toEqual([expect.stringMatching(/^3\.\d+–3\.\d+ s: Ann's left elbow bends backwards\. .+\. See it: get_frames \{"times":\[3\.5\],"area":\[0\.1,0\.44,0\.31,0\.17\]\}$/)]);
		expect(await look({ from: 5 })).toEqual([]);
	} finally { await fs.rm(folder, { recursive: true, force: true }); }
});
