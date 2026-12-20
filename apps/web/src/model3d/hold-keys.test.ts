import { expect, mock, test } from "bun:test";
import { AnimationClip, BoxGeometry, Group, Mesh, MeshBasicMaterial, Quaternion, QuaternionKeyframeTrack, Vector3 } from "three";
import type { ElementAnimations } from "@/animation/types";
import type { ParamValues } from "@/params";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";
import { holdAsKeys } from "./hold-keys";
import { modelParamsAt } from "./params-at-time";
import { poseModel, prepareModel, type PreparedModel } from "./render";
import { model3dState } from "./state";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));

const ticks = (seconds: number) => mediaTime({ ticks: Math.round(seconds * TICKS_PER_SECOND) });
const part = (name: string, x: number, y: number, z: number, ...children: Mesh[]) => {
	const mesh = new Mesh(new BoxGeometry(0.05, 0.05, 0.05), new MeshBasicMaterial());
	mesh.name = name;
	mesh.position.set(x, y, z);
	if (children.length) mesh.add(...children);
	return mesh;
};
function worker(animations: AnimationClip[] = []) {
	const figure = new Group().add(part("Body", 0, 1, 0, part("Arm", 0.2, 0, 0, part("Fore", 0, -0.4, 0, part("Hand", 0, -0.4, 0)))), part("Tool", 0, 0.9, 0.4));
	figure.name = "Figure";
	return prepareModel(new Group().add(figure), animations);
}
const keyed = (values: [number, number][]) => ({ keys: values.map(([seconds, value], index) => ({ id: String(index), time: ticks(seconds), value, segmentToNext: "linear" as const, tangentMode: "flat" as const })) });
const duration = ticks(3);
type Clip = { params: ParamValues; animations?: ElementAnimations; duration: typeof duration; trimStart: ReturnType<typeof ticks> };

/** Where the hand is in the model at a moment of the clip. */
const handAt = (model: PreparedModel, clip: Clip, seconds: number) => {
	poseModel(model, model3dState(modelParamsAt({ ...clip, localTime: ticks(seconds) })), seconds + clip.trimStart / TICKS_PER_SECOND).updateMatrixWorld(true);
	return model.root.worldToLocal(model.parts.get("Hand")!.node.getWorldPosition(new Vector3()));
};
/** How far the hand ever is from where the hold had it, at 24 and at 30 pictures a second. */
function furthest(model: PreparedModel, before: Clip, after: Clip): number {
	let most = 0;
	for (const rate of [24, 30]) for (let frame = 0; frame <= 3 * rate; frame++) most = Math.max(most, handAt(model, before, frame / rate).distanceTo(handAt(model, after, frame / rate)));
	return most;
}
const turnedInto = (model: PreparedModel, clip: Clip) => {
	const made = holdAsKeys({ model, element: clip, hand: "Hand" })!;
	return { ...clip, params: { ...clip.params, ...made.params }, animations: made.animations };
};

test("the arm's keyframes play as the hold did, with the hold gone and few of them", () => {
	const model = worker();
	const clip: Clip = {
		duration, trimStart: ticks(0),
		params: { "hold.Hand.object": "Tool", "hold.Hand.positionY": 0.05, "part.Arm.rotationZ": 20, "part.Body.rotationY": 15 },
		animations: {
			"part.Tool.positionY": keyed([[0, 0], [1, 0.35], [1.3, -0.3], [3, 0]]),
			"part.Tool.positionX": keyed([[0, -0.2], [1.5, 0.35], [3, 0]]),
			"part.Arm.rotationX": keyed([[0, 0], [3, -30]]),
			"hold.Hand.strength": keyed([[2.4, 1], [2.8, 0]]),
		},
	};
	const after = turnedInto(model, clip);
	expect(after.params["hold.Hand.object"]).toBe("");
	expect(Object.keys(after.animations).filter((path) => path.startsWith("hold."))).toEqual([]);
	expect(after.animations["part.Tool.positionY"]).toBe(clip.animations!["part.Tool.positionY"]);
	expect(furthest(model, clip, after)).toBeLessThan(0.002);
	const counts = Object.entries(after.animations).filter(([path]) => /Arm|Fore/.test(path)).map(([, data]) => (data as { keys: unknown[] }).keys.length);
	expect(Math.max(...counts)).toBeLessThan(60);
});

test("a tool that stands still gives plain values, and one moved by the file's animation keyframes", () => {
	const still = worker();
	const clip: Clip = { duration, trimStart: ticks(0), params: { "hold.Hand.object": "Tool" } };
	const after = turnedInto(still, clip);
	expect(after.animations).toEqual({});
	expect(after.params["part.Arm.rotationX"]).not.toBe(0);
	expect(furthest(still, clip, after)).toBeLessThan(0.001);
	const swing = new AnimationClip("swing", 2, [new QuaternionKeyframeTrack("Body.quaternion", [0, 2], [0, 0, 0, 1, ...new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.6).toArray()])]);
	const model = worker([swing]);
	const trimmed: Clip = { ...clip, trimStart: ticks(0.5) };
	const moving = turnedInto(model, trimmed);
	expect(Object.keys(moving.animations).length).toBeGreaterThan(0);
	expect(furthest(model, trimmed, moving)).toBeLessThan(0.002);
});

test("angles go on past half a turn instead of jumping, and a hand that holds nothing gives nothing", () => {
	const model = worker();
	// Once around the shoulder.
	const around = Array.from({ length: 13 }, (_, index): [number, number, number] => [index / 4, 0.1 + 0.6 * Math.cos((index / 12) * 2 * Math.PI), 0.6 * Math.sin((index / 12) * 2 * Math.PI) - 0.4]);
	const clip: Clip = {
		duration, trimStart: ticks(0), params: { "hold.Hand.object": "Tool", "part.Tool.positionX": 0.25 },
		animations: { "part.Tool.positionY": keyed(around.map(([time, y]) => [time, y])), "part.Tool.positionZ": keyed(around.map(([time, , z]) => [time, z])) },
	};
	const after = turnedInto(model, clip);
	expect(furthest(model, clip, after)).toBeLessThan(0.004);
	expect(holdAsKeys({ model, element: { ...clip, params: {} }, hand: "Hand" })).toBeNull();
	expect(holdAsKeys({ model, element: { ...clip, params: { "hold.Arm.object": "Tool" } }, hand: "Arm" })).toBeNull();
});
