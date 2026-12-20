import { describe, expect, test } from "bun:test";
import { AnimationClip, Bone, BoxGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, type Scene, Skeleton, SkinnedMesh, Uint16BufferAttribute, VectorKeyframeTrack, type WebGLRenderer } from "three";
import { START_CAMERA } from "@/space3d/camera";
import { lightsOf, sceneGround, sceneLight } from "@/space3d/lights";
import type { ParamValues } from "@/params";
import { modelCopy, poseModel, prepareModel } from "./render";
import { compileSpace, spaceKey, type SpaceModelObject, type SpaceObject, type SpaceScene } from "./space";
import { model3dState } from "./state";
import { releaseTextModels, textModel } from "./text-model";

/** A file with a body, a named arm, and an unnamed skinned mesh that its animation moves. */
function figure() {
	const root = new Group();
	const material = new MeshStandardMaterial();
	const arm = new Mesh(new BoxGeometry(), material);
	arm.name = "arm";
	const shape = new BoxGeometry();
	const corners = shape.getAttribute("position").count;
	shape.setAttribute("skinIndex", new Uint16BufferAttribute(new Uint16Array(corners * 4), 4));
	shape.setAttribute("skinWeight", new Float32BufferAttribute(Array.from({ length: corners }, () => [1, 0, 0, 0]).flat(), 4));
	const skin = new SkinnedMesh(shape, material);
	const bone = new Bone();
	bone.name = "bone";
	skin.add(bone);
	skin.bind(new Skeleton([bone]));
	root.add(arm, skin);
	const lift = new AnimationClip("lift", 2, [new VectorKeyframeTrack(`${skin.uuid}.position`, [0, 2], [0, 0, 0, 0, 4, 0])]);
	return { model: prepareModel(root, [lift], (node) => node.name === "arm"), arm, skin, material };
}
const posed = (model: ReturnType<typeof modelCopy>) => {
	const meshes: Mesh[] = [];
	model.root.traverse((node) => { if (node instanceof Mesh) meshes.push(node); });
	return { arm: meshes.find((mesh) => mesh.name === "arm")!, skin: meshes.find((mesh): mesh is SkinnedMesh => mesh instanceof SkinnedMesh)! };
};

describe("one model shown by several clips of a 3D scene", () => {
	test("each clip has a pose and a moment of the animation of its own", () => {
		const { model, arm, skin } = figure();
		const second = modelCopy(model, 1);
		const turned = model3dState({ "part.arm.rotationY": 90 });
		poseModel(model, turned, 0.5);
		poseModel(second, model3dState({}), 1.5);
		const copy = posed(second);
		expect(copy.arm).not.toBe(arm);
		expect(arm.quaternion.y).toBeGreaterThan(0.5);
		expect(copy.arm.quaternion.y).toBeCloseTo(0, 9);
		expect(skin.position.y).toBeCloseTo(1, 5);
		// The animation finds the unnamed mesh in the copy as well.
		expect(copy.skin.position.y).toBeCloseTo(3, 5);
	});

	test("a copy has its own bones, and shares the shapes and materials", () => {
		const { model, arm, skin, material } = figure();
		const copy = posed(modelCopy(model, 1));
		expect(copy.skin.skeleton.bones[0]).not.toBe(skin.skeleton.bones[0]);
		expect(copy.arm.geometry).toBe(arm.geometry);
		expect(copy.arm.material).toBe(material);
	});

	test("a copy is made as the file has it, not as the last clip posed it, and once", () => {
		const { model } = figure();
		poseModel(model, model3dState({ "part.arm.rotationY": 90 }), 1);
		const second = modelCopy(model, 1);
		expect(posed(second).arm.quaternion.y).toBeCloseTo(0, 9);
		expect(modelCopy(model, 0)).toBe(model);
		expect(modelCopy(model, 1)).toBe(second);
		expect(modelCopy(model, 2)).not.toBe(second);
	});
});

describe("when a 3D scene is drawn again", () => {
	const place = { x: 0, y: 0, z: 0, rotate: 0, rotateX: 0, rotateY: 0, faceCamera: false };
	const canvas = {} as OffscreenCanvas;
	const card = (more: object = {}): SpaceObject => ({ kind: "card", place, opacity: 1, blend: "normal", casts: false, receives: true, picture: { id: "a", version: "1", canvas }, rect: { x: 0, y: 0, width: 10, height: 10 }, ...more });
	const scene = (objects: SpaceObject[], more: Partial<SpaceScene> = {}): SpaceScene => ({ objects, camera: START_CAMERA, lights: lightsOf([], null), ground: null, canvas: { width: 100, height: 100 }, width: 100, height: 100, ...more });
	const light = (params: ParamValues) => lightsOf([sceneLight(params, { x: 0, y: 0, z: 0 }, 1)], null);

	test("only when something in it, its camera, its light, its ground or its size changed", () => {
		const key = spaceKey(scene([card()]));
		expect(spaceKey(scene([card()]))).toBe(key);
		for (const other of [
			scene([card({ place: { ...place, z: 5 } })]), scene([card({ opacity: 0.5 })]), scene([card({ picture: { id: "a", version: "2", canvas } })]),
			scene([card({ casts: true })]), scene([card({ receives: false })]),
			scene([card()], { lights: light({}) }), scene([card()], { ground: sceneGround({}, { x: 0, y: 0, z: 0 }, 1) }),
			scene([card()], { camera: { ...START_CAMERA, orbit: 1 } }), scene([card()], { width: 50, height: 50 }), scene([card(), card()]),
		]) expect(spaceKey(other)).not.toBe(key);
		expect(spaceKey(scene([card()], { lights: light({ lightColor: "#ff0000" }) }))).not.toBe(spaceKey(scene([card()], { lights: light({}) })));
	});

	test("a model's moment counts while its animation plays, and not where it has none", () => {
		const { model } = figure();
		const still = prepareModel(new Group().add(new Mesh(new BoxGeometry())));
		const at = (shown: typeof model, seconds: number, params = {}) =>
			spaceKey(scene([{ kind: "model", id: "m", place, opacity: 1, blend: "normal", casts: true, receives: true, model: shown, state: model3dState(params), seconds, scale: { x: 1, y: 1 } } as SpaceModelObject]));
		expect(at(model, 1)).not.toBe(at(model, 2));
		expect(at(still, 1)).toBe(at(still, 2));
		expect(at(model, 1)).not.toBe(at(still, 1));
		expect(at(still, 1, { "part.arm.rotationY": 10 })).not.toBe(at(still, 1));
	});

	test("in the scene of three.js it was drawn in before, with nothing left of it there", async () => {
		// Text has no file to be read first.
		const model = textModel("kept-scene");
		const seen: { scene: Scene; children: number }[] = [];
		const gl = {
			capabilities: { getMaxAnisotropy: () => 1 }, shadowMap: {}, setRenderTarget: () => undefined,
			compileAsync: async (drawn: Scene) => { seen.push({ scene: drawn, children: drawn.children.length }); },
		} as unknown as WebGLRenderer;
		const object = { kind: "model", id: "m", place, opacity: 1, blend: "normal", casts: true, receives: true, model, state: model3dState({}), seconds: 0, scale: { x: 1, y: 1 } } as SpaceModelObject;
		await compileSpace(gl, scene([object]));
		await compileSpace(gl, scene([object], { lights: light({ lightColor: "#ff0000" }) }));
		// In another one three.js would work out every material again.
		expect(seen[1].scene).toBe(seen[0].scene);
		expect(seen[0].children).toBeGreaterThan(1);
		expect(seen[1].children).toBe(seen[0].children);
		expect(seen[0].scene.children).toEqual([]);
		releaseTextModels();
	});
});
