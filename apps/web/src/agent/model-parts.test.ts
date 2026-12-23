import { expect, mock, test } from "bun:test";
import type { TScene } from "@/timeline";
import { fixture, rect, scene } from "@/timeline/__tests__/compound-fixtures";
import type { DraftOp } from "./draft";
import { type ModelSource, modelPartsForDraft } from "./model-parts";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");

const FILE = { nodes: [{ name: "Body" }, { name: "Head" }, { name: "Left Arm", mesh: 0 }, { name: "Shovel" }, { mesh: 0 }, { name: "Leg" }, { name: "Leg" }, {}], meshes: [{ name: "Hat" }] };
function glb(json: object, junk = 200): Uint8Array {
	const text = new TextEncoder().encode(JSON.stringify(json)), bytes = new Uint8Array(20 + text.length + junk), view = new DataView(bytes.buffer);
	view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, bytes.length, true);
	view.setUint32(12, text.length, true); view.setUint32(16, 0x4e4f534a, true);
	bytes.set(text, 20);
	return bytes;
}
const reads: number[] = [];
const source = (name: string, bytes: Uint8Array): ModelSource => ({ name, size: bytes.length, read: async (from, to) => { reads.push(to - from); return bytes.slice(from, to); } });
const FILES: Record<string, ModelSource> = { miner: source("miner.glb", glb(FILE)), plain: source("plain.gltf", new TextEncoder().encode(JSON.stringify(FILE))), old: source("old.fbx", new Uint8Array(50)), unlit: source("unlit.glb", glb({ nodes: [{ name: "Body" }], materials: [{ extensions: { KHR_materials_unlit: {} } }] })), half: source("half.glb", glb({ materials: [{ extensions: { KHR_materials_unlit: {} } }, {}] })), broken: source("broken.glb", new Uint8Array(30)) };

const model = (id: string, mediaId = "miner", params: Record<string, unknown> = {}) => ({ ...rect(id, 0, 4), type: "image", definitionId: undefined, mediaId, agentId: id, params: { "transform.positionX": 0, ...params } });
const project = (...clips: object[]): TScene[] => [scene("main", { ...fixture()[0].tracks, overlay: [{ id: "t-models", name: "Models", type: "video", muted: false, hidden: false, elements: clips }] } as never)];
async function run(scenes: TScene[], ...ops: unknown[]) {
	const models = await modelPartsForDraft({ ops: ops as DraftOp[], elementsOf: () => [], scenes, rootSceneId: "main", mediaIdOf: () => undefined, open: (id) => FILES[id] ?? null });
	return computeAgentDraft({ scenes, rootSceneId: "main", ops: ops as DraftOp[], mediaFor: () => undefined, models, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false }).results as { ok: boolean; error?: string; warnings?: string[] }[];
}
const set = (params: Record<string, unknown>, agentId = "miner") => ({ op: "set", match: { agentId }, params });

test("a part the model does not have is told, with the one meant and those there are", async () => {
	const [set1] = await run(project(model("miner")), set({ "part.LeftArm.rotationX": 20, "part.Head.rotationY": 5, "part.Tail.positionY": 1 }));
	expect(set1.ok).toBe(true);
	expect(set1.warnings).toEqual(['miner: the model has no such part, so this does nothing: part.LeftArm.* (did you mean "Left_Arm"?), part.Tail.*; its parts: Body, Head, Left_Arm, Shovel, Hat, Leg']);
});

test("names as the editor reads them are right: spaces, repeats, and a part named by its mesh", async () => {
	const [result] = await run(project(model("miner")), set({ "part.Left_Arm.rotationX": 20, "part.Leg_1.rotationX": 20, "part.Hat.positionY": 1 }));
	expect(result).not.toHaveProperty("warnings");
});

test("keyframes, ready-made motions and what a hand holds are checked too, and a name is told once", async () => {
	const keys = { op: "set", match: { agentId: "miner" }, keyframes: [{ path: "part.Arm.rotationX", time: 0, value: 0 }, { path: "part.Arm.rotationX", time: 1, value: 9 }, { path: "part.Arm.rotationY", time: 1, value: 9 }] };
	const [moved, again, held, motion] = await run(project(model("miner")), keys, set({ "part.Arm.rotationX": 3 }), set({ "hold.Left_Arm.object": "Spade", "hold.Left_Arm.elbow": 10 }), { op: "motion", match: { agentId: "miner" }, motion: "nod", parts: { head: "Kepala" } });
	expect(moved.warnings).toHaveLength(1);
	expect(moved.warnings![0]).toContain("this does nothing: part.Arm.*; its parts");
	expect(again).not.toHaveProperty("warnings");
	expect(held.warnings![0]).toContain('hold.Left_Arm.object "Spade"');
	expect(motion.warnings![0]).toContain("part.Kepala.*");
});

test("only the file's description is read, and only for a draft that moves parts", async () => {
	reads.length = 0;
	const scenes = project(model("miner"), model("plain", "plain"), model("old", "old"), model("broken", "broken"), model("gone", "gone"));
	await run(scenes, set({ opacity: 0.5 }));
	expect(reads).toEqual([]);
	const [miner] = await run(scenes, set({ "part.Nose.scale": 2 }));
	expect(miner.warnings).toHaveLength(1);
	expect(reads).toEqual([20, new TextEncoder().encode(JSON.stringify(FILE)).length]);
	const results = await run(scenes, ...["plain", "old", "broken", "gone"].map((id) => set({ "part.Nose.scale": 2 }, id)));
	expect(results.map(({ ok, warnings }) => [ok, warnings?.length ?? 0])).toEqual([[true, 1], [true, 0], [true, 0], [true, 0]]);
});

test("a model whose file says it takes no light is told of once, when its 3D scene has lights", async () => {
	const lamp = { ...rect("lamp", 0, 4), agentId: "lamp", definitionId: "light3d" };
	const space = (...clips: object[]): TScene[] => project(...clips).map((made) => ({ ...made, space: "3d" }) as TScene);
	const add = { op: "add", track: { name: "Lights" }, element: { agent_id: "lamp2", name: "lamp2", graphic: { definitionId: "light3d" }, start: 0, duration: 4 } };
	// The scene's first light: every unlit model in it, but not one shaded by bopcut or one with a lit material.
	const [first] = await run(space(model("miner", "unlit"), model("flat", "unlit", { modelShading: "flat" }), model("half", "half")), add);
	expect(first.ok).toBe(true);
	expect(first.warnings).toEqual(['miner: the materials in this model\'s file are unlit, so the scene\'s lights do not change it; set params.modelShading to "flat" or "toon"']);
	const [again] = await run(space(model("miner", "unlit"), lamp), add);
	expect(again.ok).toBe(true);
	expect(again).not.toHaveProperty("warnings");
	const [outside] = await run(project(model("miner", "unlit")), add);
	expect(outside.warnings ?? []).toEqual([]);
});
