import { describe, expect, mock, test } from "bun:test";
import { AnimationClip, Group, Mesh, BoxGeometry, MeshBasicMaterial, VectorKeyframeTrack } from "three";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { getElementParam } from "@/params/registry";
import { coerceParamValue } from "@/params";
import { movedParts, parsePartKey, partOffsets, partParamDefinition, partParamKey } from "./parts";
import { poseModel, prepareModel } from "./render";
import { model3dState } from "./state";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));

describe("model parts", () => {
	test("keys name a node and a channel; a name keeps its underscores and digits", () => {
		expect(parsePartKey("part.ArmL.rotationZ")).toEqual({ name: "ArmL", channel: "rotationZ" });
		expect(parsePartKey("part.Lock_shackle_1.positionY")).toEqual({ name: "Lock_shackle_1", channel: "positionY" });
		expect(parsePartKey("part.ArmL.spin")).toBeNull();
		expect(parsePartKey("rotationZ")).toBeNull();
		expect(partParamKey("Head", "scale")).toBe("part.Head.scale");
		expect([partParamDefinition("Head", "scale").default, partParamDefinition("Head", "rotationX").default]).toEqual([1, 0]);
	});

	test("offsets: only what differs from rest, turns in radians", () => {
		const parts = partOffsets({ "part.ArmL.rotationZ": 90, "part.ArmL.positionY": 0.5, "part.Head.scale": 1, "part.Leg.rotationX": 0, rotationY: 30, "part.Tail.scale": 2 });
		expect([...parts.keys()]).toEqual(["ArmL", "Tail"]);
		expect(parts.get("ArmL")!.rotation[2]).toBeCloseTo(Math.PI / 2, 9);
		expect(parts.get("ArmL")!.position).toEqual([0, 0.5, 0]);
		expect(parts.get("Tail")!.scale).toBe(2);
	});

	test("moved parts: those away from rest or with keyframes, however far; one back at rest is not", () => {
		const params = { "part.ArmL.positionY": 1800, "part.Head.scale": 1, "part.Leg.rotationX": 0 };
		expect([...movedParts({ params, animations: { "part.Tail.scale": {}, rotationY: {} } })]).toEqual(["ArmL", "Tail"]);
		expect(coerceParamValue({ param: partParamDefinition("ArmL", "positionY"), value: 1800 })).toBe(1800);
	});

	test("a part moves on top of the file's animation and goes back as stored when the clip stops moving it", () => {
		const body = new Group();
		body.name = "Body";
		const arm = new Mesh(new BoxGeometry(0.2, 1, 0.2), new MeshBasicMaterial());
		arm.name = "ArmL";
		arm.position.set(1, 0, 0);
		body.add(arm);
		const root = new Group().add(body);
		// The file raises the arm by 1 over a second.
		const lift = new AnimationClip("lift", 1, [new VectorKeyframeTrack("ArmL.position", [0, 1], [1, 0, 0, 1, 1, 0])]);
		const model = prepareModel(root, [lift]);
		expect([...model.parts.keys()]).toEqual(["Body", "ArmL"]);
		poseModel(model, model3dState({ "part.ArmL.positionZ": 0.5, "part.ArmL.rotationZ": 90, "part.ArmL.scale": 2 }), 1);
		expect(arm.position.toArray()).toEqual([1, 1, 0.5]);
		expect(arm.rotation.z).toBeCloseTo(Math.PI / 2, 6);
		expect(arm.scale.toArray()).toEqual([2, 2, 2]);
		poseModel(model, model3dState({}), 0);
		expect(arm.position.toArray()).toEqual([1, 0, 0]);
		expect(arm.rotation.z).toBeCloseTo(0, 9);
		expect(arm.scale.toArray()).toEqual([1, 1, 1]);
	});

	test("part params are known on image clips (models) and text (its letters in 3D), so they take keyframes; not on other clips", () => {
		const image = { type: "image", params: {} } as unknown as TimelineElement;
		const text = { type: "text", params: {} } as unknown as TimelineElement;
		const sticker = { type: "sticker", params: {} } as unknown as TimelineElement;
		expect(getElementParam({ element: image, key: "part.ArmL.rotationZ" })).toMatchObject({ key: "part.ArmL.rotationZ", type: "number", default: 0 });
		expect(getElementParam({ element: text, key: "part.word_1.rotationZ" })).toMatchObject({ key: "part.word_1.rotationZ", type: "number" });
		expect(getElementParam({ element: sticker, key: "part.ArmL.rotationZ" })).toBeNull();
	});

	test("an agent keyframes a part like any param", async () => {
		const { computeAgentDraft } = await import("@/agent/draft");
		const scenes: TScene[] = [{
			id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
			tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: [], audio: [] } as unknown as SceneTracks,
		} as TScene];
		const element = { agent_id: "chef", name: "Chef", asset: { path: "chef.glb", type: "model", name: "Chef" }, start: 0, duration: 2,
			model3d: { params: { modelPlacement: "file", "part.ArmL.rotationZ": 10 } },
			keyframes: [{ path: "part.ArmL.rotationZ", time: 0, value: 0 }, { path: "part.ArmL.rotationZ", time: 1, value: 45, easing: "out-back" }] };
		const { results, scenes: next } = computeAgentDraft({
			scenes, rootSceneId: "main", ops: [{ op: "add", track: { name: "Models", type: "video" }, element } as never],
			mediaFor: () => ({ id: "m-chef", type: "model", width: 1, height: 1 }), canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false,
		});
		expect(results[0]).toMatchObject({ ok: true });
		const clip = next[0].tracks.overlay.flatMap((track) => track.elements as TimelineElement[]).find((e) => e.agentId === "chef")!;
		expect(clip.params["part.ArmL.rotationZ"]).toBe(10);
		expect(Object.keys(clip.animations ?? {})).toContain("part.ArmL.rotationZ");
	});
});
