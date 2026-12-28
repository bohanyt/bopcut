import { describe, expect, mock, test } from "bun:test";
import { AnimationClip, Group, Mesh, BoxGeometry, MeshBasicMaterial, VectorKeyframeTrack } from "three";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { getElementParam } from "@/params/registry";
import { coerceParamValue } from "@/params";
import { movedParts, parsePartKey, partOffsets, partParamDefinition, partParamKey } from "./parts";
import { poseModel, prepareModel } from "./render";
import { modelParamsAt } from "./params-at-time";
import { model3dState } from "./state";
import { TICKS_PER_SECOND } from "@/wasm";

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

	test("a hidden part is not drawn, nor anything below it, and comes back as stored; a part the file hides stays so", () => {
		const head = new Group(), smile = new Mesh(new BoxGeometry(), new MeshBasicMaterial()), open = new Mesh(new BoxGeometry(), new MeshBasicMaterial()), spare = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
		[head.name, smile.name, open.name, spare.name] = ["Head", "mouth_smile", "mouth_open", "Spare"];
		spare.visible = false;
		head.add(smile, open);
		const model = prepareModel(new Group().add(head, spare));
		const shown = (params: Record<string, number | boolean>) => {
			poseModel(model, model3dState(params));
			return [head, smile, open, spare].filter((part) => part.visible).map((part) => part.name);
		};
		expect(shown({ "part.mouth_smile.visible": false, "part.Head.rotationY": 30 })).toEqual(["Head", "mouth_open"]);
		expect(shown({ "part.mouth_open.visible": false, "part.mouth_smile.visible": true, "part.Spare.visible": true })).toEqual(["Head", "mouth_smile"]);
		expect(shown({ "part.Head.visible": false })).toEqual(["mouth_smile", "mouth_open"]);
		expect(shown({})).toEqual(["Head", "mouth_smile", "mouth_open"]);
		// A part hidden the old way, by its size, keeps it.
		poseModel(model, model3dState({ "part.mouth_open.scale": 0.0001 }));
		expect([open.visible, open.scale.x]).toEqual([true, 0.0001]);
	});

	test("shown or hidden is a setting of its own: on by default, and a part that is only hidden counts as changed", () => {
		expect(parsePartKey("part.mouth_open.visible")).toEqual({ name: "mouth_open", channel: "visible" });
		const param = partParamDefinition("mouth_open", "visible");
		expect([param.default, coerceParamValue({ param, value: false }), coerceParamValue({ param, value: 0 })]).toEqual([true, false, null]);
		const params = { "part.mouth_open.visible": false, "part.mouth_smile.visible": true };
		expect([...partOffsets(params)]).toEqual([["mouth_open", { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1, hidden: true }]]);
		expect([...movedParts({ params })]).toEqual(["mouth_open"]);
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

	test("an agent takes a face through its mouths with keyframes, which hold until the next one", async () => {
		const { computeAgentDraft } = await import("@/agent/draft");
		const scenes: TScene[] = [{
			id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
			tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: [], audio: [] } as unknown as SceneTracks,
		} as TScene];
		const at = (part: string, values: [number, boolean][]) => values.map(([time, value]) => ({ path: `part.${part}.visible`, time, value }));
		const element = { agent_id: "face", name: "Face", asset: { path: "face.glb", type: "model", name: "Face" }, start: 0, duration: 3,
			model3d: { params: { "part.hand_closed.visible": false } },
			keyframes: [...at("mouth_a", [[0, true], [1, false]]), ...at("mouth_o", [[0, false], [1, true], [2, false]]), ...at("mouth_smile", [[0, false], [2, true]])] };
		const { results, scenes: next } = computeAgentDraft({
			scenes, rootSceneId: "main", ops: [{ op: "add", track: { name: "Models", type: "video" }, element } as never],
			mediaFor: () => ({ id: "m-face", type: "model", width: 1, height: 1 }), canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false,
		});
		expect(results[0]).toMatchObject({ ok: true });
		const clip = next[0].tracks.overlay.flatMap((track) => track.elements as TimelineElement[]).find((e) => e.agentId === "face")!;
		const hiddenAt = (seconds: number) => [...model3dState(modelParamsAt({ params: clip.params, animations: clip.animations, localTime: seconds * TICKS_PER_SECOND })).parts].filter(([, { hidden }]) => hidden).map(([name]) => name).sort();
		expect([0, 0.9, 1, 1.9, 2, 2.9].map((seconds) => hiddenAt(seconds).filter((name) => name !== "hand_closed").join())).toEqual([
			"mouth_o,mouth_smile", "mouth_o,mouth_smile", "mouth_a,mouth_smile", "mouth_a,mouth_smile", "mouth_a,mouth_o", "mouth_a,mouth_o",
		]);
		expect(hiddenAt(1)).toContain("hand_closed");
	});
});

test("a part keeps a small move and a part of a degree (L042)", () => {
	expect(coerceParamValue({ param: partParamDefinition("PupilR", "positionX"), value: 0.00312 })).toBe(0.0031);
	expect(coerceParamValue({ param: partParamDefinition("ArmR", "rotationZ"), value: 12.34 })).toBe(12.3);
});

test("a part is wet, all of it or in puddles, between 0 and 1; a dry one is not counted", () => {
	expect(parsePartKey("part.Road.wet")).toEqual({ name: "Road", channel: "wet" });
	expect(parsePartKey("part.Road.puddles")).toEqual({ name: "Road", channel: "puddles" });
	const parts = partOffsets({ "part.Road.wet": 0.7, "part.Road.puddles": 2, "part.Wall.wet": 0, "part.Wall.puddles": 0 });
	expect([...parts.keys()]).toEqual(["Road"]);
	expect(parts.get("Road")).toEqual({ position: [0, 0, 0], rotation: [0, 0, 0], scale: 1, wet: 0.7, puddles: 1 });
	const wet = partParamDefinition("Road", "wet");
	expect([wet.key, wet.type, wet.default, wet.type === "number" && wet.min, wet.type === "number" && wet.max]).toEqual(["part.Road.wet", "number", 0, 0, 1]);
	// A model that is wet nowhere has the state it always had.
	expect([...model3dState({ "part.Wall.wet": 0 }).parts]).toEqual([]);
	expect(model3dState({ "part.Road.wet": 0.5 }).parts.get("Road")?.wet).toBe(0.5);
});
