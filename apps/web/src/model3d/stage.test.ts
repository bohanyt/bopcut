import { describe, expect, test } from "bun:test";
import type { ParamValues } from "@/params";
import { AnimationClip, BoxGeometry, DirectionalLight, Group, Mesh, MeshBasicMaterial, Scene, Sphere, Vector3, VectorKeyframeTrack } from "three";
import { groundHeight, poseModel, prepareModel } from "./render";
import { addStageLight, ambientLight, fillBackground, lightDirection, releaseStage, removeStage, restShape, skyUniforms, standingBox } from "./stage";
import { model3dState } from "./state";

/** A box 1 wide and 2 tall standing on y = 0, under a node turned and moved as a file stores it. */
function standingModel() {
	const root = new Group();
	const node = new Group();
	node.name = "Body";
	node.position.set(5, 0, 0);
	const box = new Mesh(new BoxGeometry(1, 2, 1), new MeshBasicMaterial());
	box.name = "Box";
	box.position.y = 1;
	node.add(box);
	root.add(node);
	return { root, node, box };
}

describe("shadow and background settings", () => {
	test("default to none, as before them", () => {
		const state = model3dState({});
		expect(state.shadow).toEqual({ mode: "off", opacity: 0.45, softness: 2, color: "#000000", ground: 0 });
		expect(state.background).toEqual({ mode: "none", color: "#8ec5ff", bottom: "#f2f6fb", clouds: 0.3, haze: 0 });
	});

	test("are kept in range", () => {
		const state = model3dState({
			modelShadow: "all", modelShadowOpacity: 3, modelShadowSoftness: -1, modelShadowColor: "red", modelGround: -0.5,
			modelBackground: "sky", skyClouds: 2, skyHaze: -1,
		});
		expect(state.shadow).toEqual({ mode: "all", opacity: 1, softness: 0, color: "#000000", ground: -0.5 });
		expect(state.background.mode).toBe("sky");
		expect([state.background.clouds, state.background.haze]).toEqual([1, 0]);
		expect(model3dState({ modelShadow: "sun", modelBackground: "stars" })).toMatchObject({ shadow: { mode: "off" }, background: { mode: "none" } });
	});
});

describe("the ground", () => {
	test("is under the model's lowest point as stored, whatever its animation does", () => {
		const { root, node, box } = standingModel();
		const rest = restShape(root, node);
		expect(rest.box.min.toArray()).toEqual([-0.5, 0, -0.5]);
		expect(rest.box.max.toArray()).toEqual([0.5, 2, 0.5]);
		expect(rest.points.length).toBe(24 * 3);
		// The box jumps in the file's animation: the ground stays where it stood.
		const jump = new AnimationClip("jump", 1, [new VectorKeyframeTrack("Box.position", [0, 1], [0, 1, 0, 0, 3, 0])]);
		const model = prepareModel(root, [jump]);
		const scene = new Scene();
		const posed = poseModel(model, model3dState({ modelPlacement: "file" }), 1);
		scene.add(posed);
		expect(box.position.y).toBe(3);
		const standing = standingBox(model.rest, model.fileNode.node);
		expect(standing.min.y).toBeCloseTo(0);
		expect(standing.min.x).toBeCloseTo(4.5);
	});

	test("has a height a 3D scene can take over: that of the clip's own ground", () => {
		const { root } = standingModel();
		const model = prepareModel(root);
		expect(groundHeight(model, { modelPlacement: "file" })).toBeCloseTo(0);
		expect(groundHeight(model, { modelPlacement: "file", modelScale: 2, rotationZ: 90, modelGround: 0.25 })).toBeCloseTo(-0.75);
		// Fitted to the frame it is 2 units tall, around its middle.
		expect(groundHeight(model, { modelScale: 1.5 })).toBeCloseTo(-1.5);
	});

	test("follows the model's own turn and scale", () => {
		const { root, node } = standingModel();
		const model = prepareModel(root);
		const scene = new Scene();
		// Doubled and laid on its side (turned 90° about z), the 2-unit box is 4 long and 2 tall.
		scene.add(poseModel(model, model3dState({ modelPlacement: "file", modelScale: 2, rotationZ: 90 })));
		const standing = standingBox(model.rest, model.fileNode.node);
		expect(standing.max.y - standing.min.y).toBeCloseTo(2);
		expect(standing.max.x - standing.min.x).toBeCloseTo(4);
		expect(model.fileNode.node).toBe(node);
	});

	test("is under the lowest point of a tilted model, not a corner of its box", () => {
		// A T: a wide bar on a narrow leg. Tilted 30°, the leg's foot is lowest, well above the box's corner.
		const root = new Group();
		const node = new Group();
		const bar = new Mesh(new BoxGeometry(2, 0.2, 0.2), new MeshBasicMaterial());
		bar.position.y = 1.9;
		const leg = new Mesh(new BoxGeometry(0.2, 1.8, 0.2), new MeshBasicMaterial());
		leg.position.y = 0.9;
		node.add(bar, leg);
		root.add(node);
		const model = prepareModel(root);
		new Scene().add(poseModel(model, model3dState({ modelPlacement: "file", rotationZ: 30 })));
		const standing = standingBox(model.rest, model.fileNode.node);
		const foot = new Vector3(-0.1, 0, 0).applyAxisAngle(new Vector3(0, 0, 1), Math.PI / 6);
		expect(standing.min.y).toBeCloseTo(foot.y, 5);
		expect(model.rest.box.clone().applyMatrix4(node.matrixWorld).min.y).toBeLessThan(-0.4);
	});

	test("leaves out what is hidden", () => {
		const { root, node } = standingModel();
		const hidden = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial());
		hidden.position.y = -5;
		hidden.visible = false;
		node.add(hidden);
		expect(restShape(root, node).box.min.y).toBe(0);
	});
});

describe("the stage light", () => {
	test("without shadows shines from the params' point as before, and nothing casts", () => {
		const { root, box } = standingModel();
		box.castShadow = true;
		const scene = new Scene();
		const ground = addStageLight({ scene, root, state: model3dState({ lightIntensity: 1.5 }), box: restShape(root, root).box });
		const light = scene.children.find((child) => child.type === "DirectionalLight") as DirectionalLight;
		expect(ground).toBeNull();
		expect(light.castShadow).toBe(false);
		expect(light.intensity).toBe(1.5);
		expect(light.position.toArray()).toEqual([3, 4, 5]);
		expect(light.target.position.toArray()).toEqual([0, 0, 0]);
		expect(box.castShadow).toBe(false);
		removeStage(scene);
		expect(scene.children).toHaveLength(0);
		releaseStage();
	});

	test("with shadows puts a ground under the model and keeps the light's direction", () => {
		const { root, box } = standingModel();
		const scene = new Scene();
		const state = model3dState({ modelShadow: "ground", modelGround: 0.25, modelShadowOpacity: 0.7, modelShadowSoftness: 4, modelShadowColor: "#336699" });
		root.updateMatrixWorld(true);
		const stood = restShape(root, root).box;
		const ground = addStageLight({ scene, root, state, box: stood })!;
		const light = scene.children.find((child) => child.type === "DirectionalLight") as DirectionalLight;
		expect(ground.position.y).toBeCloseTo(0.25);
		expect(scene.children).toContain(ground);
		expect(light.castShadow).toBe(true);
		expect(light.shadow.intensity).toBe(0.7);
		expect(light.shadow.radius).toBe(4);
		expect((ground.material as MeshBasicMaterial).color.getHexString()).toBe("336699");
		const shining = light.position.clone().sub(light.target.position).normalize();
		expect(shining.distanceTo(new Vector3(3, 4, 5).normalize())).toBeLessThan(1e-9);
		// The shadow camera holds the whole model, and reaches the ground the shadow falls on.
		const camera = light.shadow.camera;
		const radius = stood.getBoundingSphere(new Sphere()).radius;
		expect(camera.right).toBeGreaterThanOrEqual(radius);
		expect(camera.far).toBeGreaterThan(light.position.distanceTo(light.target.position) + radius);
		expect(box.castShadow).toBe(true);
		expect(box.receiveShadow).toBe(false);
		addStageLight({ scene, root, state: model3dState({ modelShadow: "all" }), box: stood });
		expect(box.receiveShadow).toBe(true);
		// See-through materials cast none; cut-outs do.
		const glass = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ transparent: true, opacity: 0.4 }));
		const leaves = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ transparent: true, alphaTest: 0.5 }));
		root.add(glass, leaves);
		addStageLight({ scene, root, state, box: stood });
		expect([glass.castShadow, leaves.castShadow]).toEqual([false, true]);
		releaseStage();
	});

	test("takes the clip's colors, and goes back to white for the next clip", () => {
		const { root } = standingModel();
		const shine = (params: ParamValues) => {
			const scene = new Scene();
			const state = model3dState(params);
			addStageLight({ scene, root, state, box: restShape(root, root).box });
			const light = scene.children.find((child) => child.type === "DirectionalLight") as DirectionalLight;
			const ambient = ambientLight(state);
			const seen = [light.color.getHexString(), ambient.color.getHexString(), ambient.intensity];
			removeStage(scene);
			return seen;
		};
		expect(shine({ lightColor: "#ff8a3d", ambientColor: "#3350a0", ambientIntensity: 0.8 })).toEqual(["ff8a3d", "3350a0", 0.8]);
		expect(shine({})).toEqual(["ffffff", "ffffff", 0.5]);
		releaseStage();
	});

	test("a light at the origin shines from above", () => {
		expect(lightDirection(model3dState({ lightX: 0, lightY: 0, lightZ: 0 })).toArray()).toEqual([0, 1, 0]);
	});
});

describe("the background", () => {
	test("puts the sky's sun where the light comes from", () => {
		const sky = skyUniforms(model3dState({ modelBackground: "sky", lightX: 0, lightY: 3, lightZ: 4, skyClouds: 0.5 }));
		expect(sky.sunPosition.toArray().map((v) => Number(v.toFixed(6)))).toEqual([0, 0.6, 0.8]);
		expect(sky.cloudCoverage).toBe(0.5);
		const hazy = skyUniforms(model3dState({ modelBackground: "sky", skyHaze: 1 }));
		expect(hazy.turbidity).toBeGreaterThan(sky.turbidity);
	});

	test("fills a color or a gradient, and nothing without one", () => {
		const calls: string[] = [];
		const ctx = {
			set fillStyle(value: unknown) { calls.push(`fill ${typeof value === "string" ? value : "gradient"}`); },
			fillRect: (x: number, y: number, w: number, h: number) => calls.push(`rect ${x} ${y} ${w} ${h}`),
			createLinearGradient: (x0: number, y0: number, x1: number, y1: number) => {
				calls.push(`gradient ${x0} ${y0} ${x1} ${y1}`);
				return { addColorStop: (at: number, color: string) => calls.push(`stop ${at} ${color}`) };
			},
		} as unknown as OffscreenCanvasRenderingContext2D;
		fillBackground(ctx, model3dState({}), 10, 20);
		fillBackground(ctx, model3dState({ modelBackground: "sky" }), 10, 20);
		expect(calls).toEqual([]);
		fillBackground(ctx, model3dState({ modelBackground: "color", modelBackgroundColor: "#112233" }), 10, 20);
		fillBackground(ctx, model3dState({ modelBackground: "gradient", modelBackgroundColor: "#000000", modelBackgroundBottom: "#ffffff" }), 10, 20);
		expect(calls).toEqual([
			"fill #112233", "rect 0 0 10 20",
			"gradient 0 0 0 20", "stop 0 #000000", "stop 1 #ffffff", "fill gradient", "rect 0 0 10 20",
		]);
	});
});
