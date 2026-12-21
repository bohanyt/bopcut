import { beforeAll, describe, expect, test } from "bun:test";
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Quaternion } from "three";
import { canvasToNdc, ndcToCanvas, poseGesturePatch, type PoseSession } from "@/preview/pose-gesture";
import { partPivot, pickPart, screenTurn, type Stand, turnedPartRotation } from "./pose";
import { modelCamera, poseModel, prepareModel } from "./render";
import { model3dState } from "./state";
import { loadModelTools } from "./graphics";
import { mediaTime } from "@/wasm";
import type { ParamValues } from "@/params";

// In the editor a pose session starts only once the model code is loaded (with the model).
beforeAll(() => loadModelTools());

/** A body (1 × 2) with an arm hanging right from a shoulder at (0.5, 0.8): the arm mesh starts at its node's origin, and its hand is where it ends. */
function robot({ mirrored = false } = {}) {
	const body = new Mesh(new BoxGeometry(1, 2, 0.5), new MeshBasicMaterial());
	body.name = "Body";
	const arm = new Group();
	arm.name = "ArmL";
	arm.position.set(0.5, 0.8, 0);
	const armMesh = new Mesh(new BoxGeometry(1.2, 0.2, 0.2).translate(0.6, 0, 0), new MeshBasicMaterial());
	const hand = new Group();
	hand.name = "HandL";
	hand.position.set(1.2, 0, 0);
	arm.add(armMesh, hand);
	body.add(arm);
	if (mirrored) body.scale.x = -1;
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

	describe("where the model stands in a 3D scene", () => {
		const canvas = { width: 1920, height: 1080 };
		const bounds = { cx: 960, cy: 540, width: 1920, height: 1080, rotation: 0 };
		const place = { x: 300, y: -120, z: 80, rotate: 0, rotateX: 0, rotateY: 0, faceCamera: false };
		// From far away with a long lens: a turn in the picture is then as wide wherever in it the arm is.
		const camera = { orbit: 0.5, elevation: 0.3, roll: 0.2, target: { x: 100, y: 0, z: 0 }, distance: 300, fov: 1.2 };
		const at = (model: ReturnType<typeof robot>, part: string, params: ParamValues, stand?: Stand) =>
			ndcToCanvas(partPivot({ model, state: model3dState(params), time: 0, part, aspect: 1, stand })!, bounds);
		const wayTo = (from: { x: number; y: number }, to: { x: number; y: number }) => Math.atan2(to.y - from.y, to.x - from.x);

		test("a point is on the part that the scene's camera shows there", () => {
			const model = robot();
			const stand: Stand = { place, scale: { x: 0.5, y: 0.5 }, canvas, camera };
			const [shoulder, hand] = [at(model, "ArmL", {}, stand), at(model, "HandL", {}, stand)];
			const pick = (point: { x: number; y: number }) => pickPart({ model, state: model3dState({}), time: 0, ndc: canvasToNdc(point, bounds), aspect: 1, stand });
			expect(pick({ x: (shoulder.x + hand.x) / 2, y: (shoulder.y + hand.y) / 2 })).toBe("ArmL");
			expect(pick({ x: 20, y: 20 })).toBeNull();
			// The model is out of the scene again: its next picture alone is not of it standing there.
			expect(poseModel(model, model3dState({}), 0).parent).toBeNull();
		});

		test("the arm follows a drag around its shoulder, however the clip is turned, mirrored or facing", () => {
			const stands: Partial<Stand>[] = [{}, { place: { ...place, rotate: 40, rotateX: 15, rotateY: 30 } }, { place: { ...place, faceCamera: true } }, { scale: { x: -0.5, y: 0.5 } }, { scale: { x: 0.5, y: -0.5 }, place: { ...place, rotateY: 30 } }];
			for (const params of [{}, { rotationY: 25, "part.ArmL.rotationZ": 20 }] as ParamValues[]) {
				for (const change of stands) {
					const model = robot();
					const stand: Stand = { place, scale: { x: 0.5, y: 0.5 }, canvas, camera, ...change };
					const pivot = at(model, "ArmL", params, stand);
					const origin = at(model, "HandL", params, stand);
					const turn = Math.PI / 3;
					const [dx, dy] = [origin.x - pivot.x, origin.y - pivot.y];
					const to = { x: pivot.x + dx * Math.cos(turn) - dy * Math.sin(turn), y: pivot.y + dx * Math.sin(turn) + dy * Math.cos(turn) };
					const { params: turned } = poseGesturePatch({
						trackId: "t", elementId: "e", part: "ArmL", origin, pivot, bounds, stand, model, state: model3dState(params), seconds: 0,
						localTime: mediaTime({ ticks: 0 }), isWithinRange: true, animations: undefined,
						baseline: Object.fromEntries(["X", "Y", "Z"].map((axis) => [`part.ArmL.rotation${axis}`, Number(params[`part.ArmL.rotation${axis}`] ?? 0)])),
					}, to, { trackball: false });
					expect(wayTo(pivot, at(model, "HandL", { ...params, ...turned }, stand))).toBeCloseTo(wayTo(pivot, to), 2);
				}
			}
		});
	});

	test("a part of a mirrored one in the file turns the way it is dragged too", () => {
		const model = robot({ mirrored: true });
		const channels = turnedPartRotation({ model, state: model3dState({}), time: 0, part: "ArmL", turn: screenTurn(Math.PI / 2) })!;
		const [shoulder, hand] = ["ArmL", "HandL"].map((part) => partPivot({ model, state: model3dState({ "part.ArmL.rotationX": channels[0], "part.ArmL.rotationY": channels[1], "part.ArmL.rotationZ": channels[2] }), time: 0, part, aspect: 1 })!);
		// Its arm goes left: a quarter turn counterclockwise has it hang down.
		expect(hand.y).toBeLessThan(shoulder.y - 0.1);
		expect(hand.x).toBeCloseTo(shoulder.x, 3);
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
