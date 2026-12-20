import { describe, expect, mock, test } from "bun:test";
import { AnimationClip, BoxGeometry, type BufferGeometry, Group, Mesh, MeshBasicMaterial, type Object3D, Quaternion, QuaternionKeyframeTrack, Vector3 } from "three";
import { getElementParam } from "@/params/registry";
import type { ParamValues } from "@/params";
import type { TimelineElement } from "@/timeline";
import { limitsOf } from "@/animation/limits";
import { isModelAnimationPath } from "./animatable";
import { heldParts, modelHolds, parseHoldKey } from "./hold";
import { modelParamsAt } from "./params-at-time";
import { gripPoint, handOutOfReach, holdChoices } from "./pose";
import { frameKey, poseModel, prepareModel, type PreparedModel } from "./render";
import { model3dState } from "./state";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));

const box = (name: string, geometry: BufferGeometry, x = 0, y = 0, z = 0) => {
	const mesh = new Mesh(geometry, new MeshBasicMaterial());
	mesh.name = name;
	mesh.position.set(x, y, z);
	return mesh;
};
/** A worker facing +z: two arms of 0.35 + 0.35 hanging from shoulders 1.4 up and 0.2 to each side, and a 1.4 long shaft in front. */
function worker({ elbow = 0, animations = [] as AnimationClip[] } = {}) {
	const figure = new Group();
	figure.name = "Worker";
	const body = box("Body", new BoxGeometry(0.3, 0.6, 0.2), 0, 1.15, 0);
	for (const [side, x] of [["L", 0.2], ["R", -0.2]] as const) {
		const limb = () => new BoxGeometry(0.08, 0.35, 0.08).translate(0, -0.175, 0);
		const upper = box(`Arm${side}`, limb(), x, 0.25, 0);
		const lower = box(`Fore${side}`, limb(), 0, -0.35, 0);
		lower.rotation.x = -elbow;
		lower.add(box(`Hand${side}`, new BoxGeometry(0.08, 0.1, 0.08), 0, -0.35, 0));
		upper.add(lower);
		body.add(upper);
	}
	const tool = box("Shovel", new BoxGeometry(0.04, 1.4, 0.04), 0, 1.1, 0.35);
	figure.add(body, tool);
	return prepareModel(new Group().add(figure), animations);
}
const place = (model: PreparedModel, name: string, point: [number, number, number] = [0, 0, 0]) => {
	const { node } = model.parts.get(name)!;
	node.updateWorldMatrix(true, false);
	return new Vector3(...point).applyMatrix4(node.matrixWorld);
};
/** How far apart two places are, in the file's own units. */
const apart = (model: PreparedModel, a: Vector3, b: Vector3) => a.distanceTo(b) / (model.root.matrixWorld.getMaxScaleOnAxis() || 1);
const both: ParamValues = {
	"hold.HandL.object": "Shovel", "hold.HandL.positionY": 0.25,
	"hold.HandR.object": "Shovel", "hold.HandR.positionY": -0.15,
};
const pose = (model: PreparedModel, params: ParamValues, time = 0): Object3D => {
	const object = poseModel(model, model3dState(params), time);
	object.updateMatrixWorld(true);
	return object;
};

describe("hands that hold a part", () => {
	test("keys name a hand and a channel, and a hold needs a part and some strength", () => {
		expect(parseHoldKey("hold.Hand_R_1.positionY")).toEqual({ hand: "Hand_R_1", channel: "positionY" });
		expect(parseHoldKey("hold.HandR.finger")).toBeNull();
		expect(modelHolds({ "hold.HandR.strength": 1, "part.ArmR.rotationX": 3 })).toBeUndefined();
		expect(modelHolds({ "hold.HandR.object": "Shovel", "hold.HandR.strength": 0 })).toBeUndefined();
		expect(modelHolds({ "hold.HandR.object": "Shovel", "hold.HandR.elbow": 90 })).toEqual([
			{ hand: "HandR", object: "Shovel", forearm: "", upperArm: "", point: [0, 0, 0], elbow: Math.PI / 2, strength: 1 },
		]);
		const held = heldParts({ "hold.HandR.object": "Shovel", "hold.HandR.upperArm": "ArmR", "hold.HandL.object": "", "hold.HandL.forearm": "ForeL" });
		expect([[...held.hands], [...held.all]]).toEqual([["HandR"], ["HandR", "Shovel", "ArmR"]]);
	});

	test("a clip's settings take them, the numbers with keyframes", () => {
		const image = { type: "image", params: {} } as unknown as TimelineElement;
		expect(getElementParam({ element: image, key: "hold.HandR.object" })?.keyframable).toBe(false);
		expect(getElementParam({ element: image, key: "hold.HandR.strength" })?.default).toBe(1);
		expect(getElementParam({ element: { type: "text", params: {} } as unknown as TimelineElement, key: "hold.HandR.strength" })).toBeNull();
		expect([isModelAnimationPath("hold.HandR.strength"), isModelAnimationPath("hold.HandR.object")]).toEqual([true, false]);
		expect(limitsOf("hold.HandR.strength")).toEqual({ min: 0, max: 1 });
		const at = modelParamsAt({ params: { "hold.HandR.object": "Shovel" }, localTime: 0, definitions: [] });
		expect(at).toEqual({ "hold.HandR.object": "Shovel" });
	});

	test("both hands stay on a tool that swings, in every frame, with nothing but the tool moving", () => {
		for (const elbow of [0, 0.5]) {
			for (const placement of ["fit", "file"]) {
				const model = worker({ elbow });
				let last: Quaternion[] | undefined;
				for (let frame = 0; frame <= 90; frame++) {
					const swing = Math.sin((frame / 90) * Math.PI * 2);
					pose(model, { ...both, modelPlacement: placement, rotationY: 35, "part.Shovel.rotationZ": swing * 45, "part.Shovel.rotationX": swing * 25, "part.Shovel.positionY": swing * 0.1 });
					expect(apart(model, place(model, "HandL"), place(model, "Shovel", [0, 0.25, 0]))).toBeLessThan(1e-4);
					expect(apart(model, place(model, "HandR"), place(model, "Shovel", [0, -0.15, 0]))).toBeLessThan(1e-4);
					// The bones keep their length, and the arm never jumps between two frames.
					expect(apart(model, place(model, "ArmL"), place(model, "ForeL"))).toBeCloseTo(0.35, 5);
					const now = ["ArmL", "ForeL", "ArmR", "ForeR"].map((name) => model.parts.get(name)!.node.quaternion.clone());
					now.forEach((turn, index) => last && expect(turn.angleTo(last[index])).toBeLessThan(0.35));
					last = now;
				}
			}
		}
	});

	test("a straight arm bends its elbow down and back, and the elbow can be turned to another side", () => {
		const model = worker();
		const elbowAt = (params: ParamValues) => {
			pose(model, { ...both, modelPlacement: "file", ...params });
			const middle = place(model, "ArmR").add(place(model, "HandR")).multiplyScalar(0.5);
			return place(model, "ForeR").sub(middle);
		};
		expect(elbowAt({}).y).toBeLessThan(-0.03);
		expect(elbowAt({ "hold.HandR.elbow": 180 }).y).toBeGreaterThan(0.03);
		expect(apart(model, place(model, "HandR"), place(model, "Shovel", [0, -0.15, 0]))).toBeLessThan(1e-4);
	});

	test("an elbow posed to a side keeps it, and a hand that is on the part already changes nothing", () => {
		const model = worker({ elbow: 0.8 });
		const params = { "part.ArmR.rotationZ": -25, "part.ArmR.rotationX": -50, modelPlacement: "file" };
		pose(model, params);
		const before = ["ArmR", "ForeR"].map((name) => model.parts.get(name)!.node.quaternion.clone());
		const spot = model.parts.get("Shovel")!.node.worldToLocal(place(model, "HandR"));
		pose(model, { ...params, "hold.HandR.object": "Shovel", "hold.HandR.positionX": spot.x, "hold.HandR.positionY": spot.y, "hold.HandR.positionZ": spot.z });
		["ArmR", "ForeR"].forEach((name, index) => expect(model.parts.get(name)!.node.quaternion.angleTo(before[index])).toBeLessThan(1e-3));
	});

	test("an arm that straightens the other way turns its elbow evenly to where a straight one goes", () => {
		const model = worker();
		let last: Vector3 | undefined;
		for (let flex = 24; flex >= 0; flex -= 0.5) {
			// Elbow to the front, a little to the side.
			pose(model, { ...both, modelPlacement: "file", "part.ArmR.rotationY": 12, "part.ForeR.rotationX": flex });
			const shoulder = place(model, "ArmR"), line = place(model, "HandR").sub(shoulder).normalize();
			const elbow = place(model, "ForeR").sub(shoulder);
			const side = elbow.addScaledVector(line, -elbow.dot(line)).normalize();
			if (last) expect(side.angleTo(last)).toBeLessThan(0.25);
			last = side;
		}
		expect(last!.y).toBeLessThan(-0.5);
	});

	test("an arm named for another file is the two parts above the hand, for the panel too", () => {
		const model = worker();
		const wrong = { "hold.HandR.forearm": "ForeL", "hold.HandR.upperArm": "ArmL" };
		pose(model, { ...both, ...wrong });
		expect(apart(model, place(model, "HandR"), place(model, "Shovel", [0, -0.15, 0]))).toBeLessThan(1e-4);
		expect(holdChoices(model, { hand: "HandR", forearm: "ForeL", upperArm: "ArmL" })).toMatchObject({ forearm: "ForeR", upperArm: "ArmR" });
	});

	test("strength goes from the arm's own pose to the part, and letting go puts the arm back as stored", () => {
		const model = worker();
		pose(model, {});
		const rest = place(model, "HandR");
		const distances = [0, 0.25, 0.5, 0.75, 1].map((strength) => {
			pose(model, { ...both, "hold.HandR.strength": strength });
			return apart(model, place(model, "HandR"), place(model, "Shovel", [0, -0.15, 0]));
		});
		expect(distances.every((distance, index) => !index || distance < distances[index - 1])).toBe(true);
		expect(distances[4]).toBeLessThan(1e-4);
		pose(model, {});
		expect(apart(model, place(model, "HandR"), rest)).toBeLessThan(1e-9);
	});

	test("out of reach the arm is straight and points at the part", () => {
		const model = worker({ elbow: 0.6 });
		const far = { ...both, "part.Shovel.positionZ": 2 };
		pose(model, far);
		const shoulder = place(model, "ArmR"), hand = place(model, "HandR");
		expect(apart(model, shoulder, hand)).toBeCloseTo(0.7, 4);
		expect(hand.sub(shoulder).normalize().dot(place(model, "Shovel", [0, -0.15, 0]).sub(shoulder).normalize())).toBeCloseTo(1, 5);
		expect(handOutOfReach({ model, state: model3dState(far), time: 0, hand: "HandR" })).toBe(true);
		expect(handOutOfReach({ model, state: model3dState(both), time: 0, hand: "HandR" })).toBe(false);
		expect(handOutOfReach({ model, state: model3dState({}), time: 0, hand: "HandR" })).toBe(false);
	});

	test("it works on top of the file's animation, and in a model stretched or mirrored by its own nodes", () => {
		const turned = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.8);
		const swing = new AnimationClip("swing", 1, [new QuaternionKeyframeTrack("Shovel.quaternion", [0, 1], [0, 0, 0, 1, ...turned.toArray()])]);
		const model = worker({ animations: [swing] });
		for (const time of [0, 0.3, 0.9]) {
			pose(model, both, time);
			expect(apart(model, place(model, "HandL"), place(model, "Shovel", [0, 0.25, 0]))).toBeLessThan(1e-4);
		}
		for (const scale of [new Vector3(-1, 1, 1), new Vector3(1.3, 1, 0.8)]) {
			const other = worker();
			other.parts.get("Body")!.node.scale.copy(scale);
			pose(other, { ...both, "part.Shovel.rotationZ": 30 });
			expect(apart(other, place(other, "HandL"), place(other, "Shovel", [0, 0.25, 0]))).toBeLessThan(1e-3);
		}
	});

	test("a hand can hold what the other hand carries; one that cannot hold does nothing", () => {
		const model = worker({ elbow: 0.4 });
		// The shovel is in the right hand: the left one follows it wherever the right arm goes.
		model.parts.get("HandR")!.node.add(model.parts.get("Shovel")!.node);
		model.parts.get("Shovel")!.position.set(0, 0, 0);
		const carried = { "hold.HandL.object": "Shovel", "hold.HandL.positionY": 0.2, "part.ArmR.rotationX": -60, "part.ArmR.rotationY": 20, "part.Shovel.rotationZ": -70 };
		pose(model, carried);
		expect(apart(model, place(model, "HandL"), place(model, "Shovel", [0, 0.2, 0]))).toBeLessThan(1e-4);
		// The right hand onto the body, with the left one still on the shovel it carries.
		pose(model, { ...carried, "hold.HandR.object": "Body", "hold.HandR.positionZ": 0.3 });
		expect(apart(model, place(model, "HandR"), place(model, "Body", [0, 0, 0.3]))).toBeLessThan(1e-4);
		expect(apart(model, place(model, "HandL"), place(model, "Shovel", [0, 0.2, 0]))).toBeLessThan(1e-4);
		const free = worker();
		const still = place(free, "HandR");
		const useless: ParamValues[] = [{ "hold.HandR.object": "Gone" }, { "hold.Gone.object": "Shovel" }, { "hold.HandR.object": "ForeR" }, { "hold.Body.object": "Shovel" }];
		for (const params of useless) {
			pose(free, { modelPlacement: "fit", ...params });
			expect(apart(free, place(free, "HandR"), still)).toBeLessThan(1e-9);
		}
	});

	test("the panel's choices: the arm above a hand, what it can hold, and where it takes hold", () => {
		const model = worker();
		expect(holdChoices(model, { hand: "HandR", forearm: "", upperArm: "" })).toEqual({
			above: ["ForeR", "ArmR", "Body"], forearm: "ForeR", upperArm: "ArmR", objects: ["Body", "ArmL", "ForeL", "HandL", "Shovel"],
		});
		expect(holdChoices(model, { hand: "HandR", forearm: "ForeR", upperArm: "Body" })?.objects).toEqual(["Shovel"]);
		expect(holdChoices(model, { hand: "ArmR", forearm: "", upperArm: "" })).toBeNull();
		const hold = { hand: "HandR", forearm: "", upperArm: "", object: "Shovel" };
		// Away from the tool, with the arm bent: the spot nearest to the hand.
		const bent = model3dState({ "part.ForeR.rotationX": -90 });
		const [across, up, front] = gripPoint({ model, state: bent, time: 0, hold });
		poseModel(model, bent).updateMatrixWorld(true);
		expect(across).toBeCloseTo(-0.02, 5);
		expect(front).toBeCloseTo(0, 5);
		expect(up).toBeCloseTo(model.parts.get("Shovel")!.node.worldToLocal(place(model, "HandR")).y, 4);
		// Posed by the tool: right where it is, so nothing moves.
		const raised = model3dState({ "part.ArmR.rotationX": -42, "part.ArmR.rotationZ": 12 });
		const near = gripPoint({ model, state: raised, time: 0, hold });
		poseModel(model, raised).updateMatrixWorld(true);
		expect(apart(model, place(model, "HandR"), place(model, "Shovel", near))).toBeLessThan(1e-5);
		// The end nearest to the hand is past its reach: the lowest spot the arm gets to.
		const [x, y, z] = gripPoint({ model, state: model3dState({}), time: 0, hold });
		poseModel(model, model3dState({})).updateMatrixWorld(true);
		const reached = apart(model, place(model, "ArmR"), place(model, "Shovel", [x, y, z]));
		expect(reached).toBeLessThan(0.7);
		expect(reached).toBeGreaterThan(0.6);
		expect(y).toBeLessThan(0);
		// Nothing of it in reach: the spot nearest to the shoulder.
		expect(gripPoint({ model, state: model3dState({ "part.Shovel.positionZ": 2 }), time: 0, hold })[1]).toBeCloseTo(0.3, 5);
		// A part scaled to nothing is held at its origin.
		expect(gripPoint({ model, state: model3dState({ "part.Shovel.scale": 0 }), time: 0, hold }).every(Number.isFinite)).toBe(true);
	});

	test("a clip without a hold draws from the same saved picture as before", () => {
		const model = worker();
		const key = (params: ParamValues) => frameKey({ id: "m", model, state: model3dState(params), width: 8, height: 8, time: 0, pixelScale: 1 });
		expect(key({})).not.toContain("holds");
		expect(key(both)).not.toBe(key({}));
	});
});
