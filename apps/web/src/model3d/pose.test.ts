import { beforeAll, describe, expect, test } from "bun:test";
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Quaternion } from "three";
import { canvasToNdc, ndcToCanvas, poseGesturePatch, type PoseSession } from "@/preview/pose-gesture";
import { partPivot, pickPart, screenTurn, turnedPartRotation } from "./pose";
import { modelCamera, poseModel, prepareModel } from "./render";
import { model3dState } from "./state";
import { loadModelTools } from "./graphics";
import { mediaTime } from "@/wasm";
import type { ParamValues } from "@/params";

// In the editor a pose session starts only once the model code is loaded (with the model).
beforeAll(() => loadModelTools());

/** A body (1 × 2) with an arm hanging right from a shoulder at (0.5, 0.8): the arm mesh starts at its node's origin. */
function robot() {
	const body = new Mesh(new BoxGeometry(1, 2, 0.5), new MeshBasicMaterial());
	body.name = "Body";
	const arm = new Group();
	arm.name = "ArmL";
	arm.position.set(0.5, 0.8, 0);
	const armMesh = new Mesh(new BoxGeometry(1.2, 0.2, 0.2).translate(0.6, 0, 0), new MeshBasicMaterial());
	arm.add(armMesh);
	body.add(arm);
	return prepareModel(new Group().add(body));
}
const close = (a: number[], b: number[], digits = 3) => a.forEach((value, i) => expect(value).toBeCloseTo(b[i], digits));

describe("posing parts", () => {
	test("a point on the arm picks the arm (its named node, not the unnamed mesh); on the body, the body; beside it, nothing", () => {
		const model = robot();
		const state = model3dState({});
		const shoulder = partPivot({ model, state, time: 0, part: "ArmL", aspect: 1 })!;
		// A little right of the shoulder lies on the arm.
		expect(pickPart({ model, state, time: 0, ndc: { x: shoulder.x + 0.08, y: shoulder.y }, aspect: 1 })).toBe("ArmL");
		expect(pickPart({ model, state, time: 0, ndc: { x: -0.1, y: -0.3 }, aspect: 1 })).toBe("Body");
		expect(pickPart({ model, state, time: 0, ndc: { x: -0.9, y: 0.9 }, aspect: 1 })).toBeNull();
		expect(shoulder.y).toBeGreaterThan(0);
	});

	test("a hidden part is not picked: a press there finds what is drawn behind it", () => {
		const model = robot();
		const pick = (x: number, y: number, params: ParamValues) => pickPart({ model, state: model3dState(params), time: 0, ndc: { x, y }, aspect: 1 });
		const shoulder = partPivot({ model, state: model3dState({}), time: 0, part: "ArmL", aspect: 1 })!;
		expect(pick(shoulder.x + 0.08, shoulder.y, { "part.ArmL.visible": false })).toBeNull();
		expect(pick(-0.1, -0.3, { "part.ArmL.visible": false })).toBe("Body");
		expect(pick(shoulder.x + 0.08, shoulder.y, { "part.Body.visible": false })).toBeNull();
	});

	test("a turn on screen becomes the part's own rotation channels, also when the whole model is turned", () => {
		for (const params of [{}, { rotationY: 70, rotationX: 20 }, { "part.ArmL.rotationX": 30 }] as ParamValues[]) {
			const model = robot();
			const state = model3dState(params);
			const turn = screenTurn(Math.PI / 3);
			poseModel(model, state, 0).updateMatrixWorld(true);
			const before = model.parts.get("ArmL")!.node.getWorldQuaternion(new Quaternion());
			const channels = turnedPartRotation({ model, state, time: 0, part: "ArmL", turn })!;
			const next = model3dState({ ...params, "part.ArmL.rotationX": channels[0], "part.ArmL.rotationY": channels[1], "part.ArmL.rotationZ": channels[2] });
			poseModel(model, next, 0).updateMatrixWorld(true);
			const after = model.parts.get("ArmL")!.node.getWorldQuaternion(new Quaternion());
			const expected = turn.clone().multiply(before);
			// Same rotation (q and -q are the same turn).
			expect(Math.abs(after.dot(expected))).toBeCloseTo(1, 4);
		}
		// Unturned, a counterclockwise screen turn is the arm's own Z.
		close(turnedPartRotation({ model: robot(), state: model3dState({}), time: 0, part: "ArmL", turn: screenTurn(Math.PI / 2) })!, [0, 0, 90], 1);
	});

	test("with the camera moved, a turn on screen is still a turn in the picture", () => {
		const params: ParamValues = { cameraOrbit: 90, cameraElevation: 20, cameraRoll: 10 };
		const model = robot();
		const state = model3dState(params);
		const turn = screenTurn(Math.PI / 3);
		poseModel(model, state, 0).updateMatrixWorld(true);
		const before = model.parts.get("ArmL")!.node.getWorldQuaternion(new Quaternion());
		const channels = turnedPartRotation({ model, state, time: 0, part: "ArmL", turn })!;
		poseModel(model, model3dState({ ...params, "part.ArmL.rotationX": channels[0], "part.ArmL.rotationY": channels[1], "part.ArmL.rotationZ": channels[2] }), 0).updateMatrixWorld(true);
		const after = model.parts.get("ArmL")!.node.getWorldQuaternion(new Quaternion());
		// The camera's turn C carries the screen's turn into the scene: C × turn × C⁻¹.
		const view = modelCamera(state, 1).quaternion;
		const expected = view.clone().multiply(turn).multiply(view.clone().invert()).multiply(before);
		expect(Math.abs(after.dot(expected))).toBeCloseTo(1, 4);
		// Seen from the right side, a counterclockwise screen turn is about the scene's x axis: the arm's own X.
		close(turnedPartRotation({ model: robot(), state: model3dState({ cameraOrbit: 90 }), time: 0, part: "ArmL", turn: screenTurn(Math.PI / 2) })!, [90, 0, 0], 1);
	});

	test("canvas and picture points map both ways, through the clip's rotation", () => {
		const bounds = { cx: 500, cy: 400, width: 300, height: 200, rotation: 30 };
		const point = { x: 560, y: 350 };
		const ndc = canvasToNdc(point, bounds);
		close(Object.values(ndcToCanvas(ndc, bounds)), [560, 350], 6);
		expect(canvasToNdc({ x: 500, y: 400 }, bounds)).toEqual({ x: 0, y: -0 });
	});

	test("a clock-hand drag around the pivot turns the part; on a keyframed channel it sets a key at the playhead", () => {
		const model = robot();
		const state = model3dState({});
		const session = (animations?: PoseSession["animations"]): PoseSession => ({
			trackId: "t", elementId: "e", part: "ArmL", origin: { x: 600, y: 300 }, pivot: { x: 500, y: 300 },
			bounds: { cx: 500, cy: 300, width: 400, height: 400, rotation: 0 }, model, state, seconds: 0,
			localTime: mediaTime({ ticks: 0 }), isWithinRange: true, animations, baseline: { "part.ArmL.rotationX": 0, "part.ArmL.rotationY": 0, "part.ArmL.rotationZ": 0 },
		});
		// From right of the pivot to above it (canvas y is down): a quarter turn counterclockwise.
		const patch = poseGesturePatch(session(), { x: 500, y: 200 }, { trackball: false });
		expect(patch.params?.["part.ArmL.rotationZ"]).toBeCloseTo(90, 1);
		expect(patch.params).not.toHaveProperty("part.ArmL.rotationX");
		const keyed = poseGesturePatch(session({ "part.ArmL.rotationZ": { type: "number", keys: [{ id: "k", time: mediaTime({ ticks: 0 }), value: 0 }] } } as never), { x: 500, y: 200 }, { trackball: false });
		expect(keyed.params).toEqual({});
		expect(keyed.animations).toBeDefined();
	});
});
