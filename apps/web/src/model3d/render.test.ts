import { describe, expect, spyOn, test } from "bun:test";
import { AnimationClip, Bone, Box3, BoxGeometry, Euler, Group, Light, Mesh, MeshBasicMaterial, PointLight, Quaternion, QuaternionKeyframeTrack, type Scene, Texture, Vector3, VectorKeyframeTrack, type WebGLRenderer } from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { cachedModel, compileModel, fileRenderSize, frameKey, ModelGraphicsError, modelCamera, modelDrawnParts, modelGraphics, modelPartNames, openModel, poseModel, prepareModel, releaseModels, renderModel3d, retryModelGraphics } from "./render";
import { model3dState } from "./state";

test("a render outside preview exposes Retry and retires cached model resources", async () => {
	const scene = new Group();
	const geometry = new BoxGeometry();
	const texture = new Texture();
	const material = new MeshBasicMaterial({ map: texture });
	scene.add(new Mesh(geometry, material));
	const geometryDispose = spyOn(geometry, "dispose");
	const materialDispose = spyOn(material, "dispose");
	const textureDispose = spyOn(texture, "dispose");
	const parse = spyOn(GLTFLoader.prototype, "parseAsync").mockResolvedValue({ scene } as GLTF);
	const states: boolean[] = [];
	const unsubscribe = modelGraphics.subscribe(() => states.push(modelGraphics.getSnapshot()));
	try {
		const file = new File(["model"], "model.glb");
		await expect(renderModel3d({ id: "retry-test", file, params: {}, width: 16, height: 16 })).rejects.toBeInstanceOf(ModelGraphicsError);
		expect(modelGraphics.getSnapshot()).toBe(true);
		retryModelGraphics();
		await Promise.resolve();
		expect(states).toEqual([true, false]);
		expect(geometryDispose).toHaveBeenCalledTimes(1);
		expect(materialDispose).toHaveBeenCalledTimes(1);
		expect(textureDispose).toHaveBeenCalledTimes(1);
	} finally {
		unsubscribe();
		retryModelGraphics();
		parse.mockRestore();
	}
});

test("a model whose file changed is disposed when the new file is asked for", async () => {
	const parsed = () => {
		const scene = new Group();
		const geometry = new BoxGeometry();
		const texture = new Texture();
		const arm = new Mesh(geometry, new MeshBasicMaterial({ map: texture }));
		arm.name = "arm";
		scene.add(arm);
		return { scene, geometry, texture };
	};
	const first = parsed();
	const second = parsed();
	const firstDispose = spyOn(first.geometry, "dispose");
	const firstTexture = spyOn(first.texture, "dispose");
	const secondDispose = spyOn(second.geometry, "dispose");
	const parse = spyOn(GLTFLoader.prototype, "parseAsync")
		.mockResolvedValueOnce({ scene: first.scene } as GLTF)
		.mockResolvedValueOnce({ scene: second.scene } as GLTF);
	const before = new File(["model"], "model.glb");
	// Removed and brought back by Undo: the same id, a new File.
	const after = new File(["model"], "model.glb");
	try {
		await modelPartNames("replaced-test", before);
		await modelPartNames("replaced-test", after);
		expect(firstDispose).toHaveBeenCalledTimes(1);
		expect(firstTexture).toHaveBeenCalledTimes(1);
		expect(secondDispose).not.toHaveBeenCalled();
		expect(cachedModel("replaced-test", before)).toBeUndefined();
		expect(cachedModel("replaced-test", after)).toBeDefined();
	} finally {
		releaseModels();
		parse.mockRestore();
	}
});

test("a render waiting for a model whose file changes meanwhile does not draw it", async () => {
	const held = Promise.withResolvers<GLTF>();
	const scene = () => {
		const group = new Group();
		group.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
		return group;
	};
	const parse = spyOn(GLTFLoader.prototype, "parseAsync")
		.mockReturnValueOnce(held.promise)
		.mockResolvedValueOnce({ scene: scene() } as GLTF);
	try {
		const drawing = renderModel3d({ id: "swap-test", file: new File(["model"], "model.glb"), params: {}, width: 16, height: 16 });
		await modelPartNames("swap-test", new File(["model"], "model.glb"));
		held.resolve({ scene: scene() } as GLTF);
		await expect(drawing).rejects.toThrow("The 3D model changed during rendering");
	} finally {
		// A render that got further would have marked 3D graphics as lost; the next tests start clean.
		retryModelGraphics();
		releaseModels();
		parse.mockRestore();
	}
});

test("a model open outside a clip is let go when the last one that has it open closes it, unless a clip shows it", async () => {
	const parsed = () => {
		const scene = new Group();
		const geometry = new BoxGeometry();
		scene.add(new Mesh(geometry, new MeshBasicMaterial()));
		const waves = [1, 2].map((seconds) => new AnimationClip("wave", seconds));
		return { gltf: { scene, animations: waves } as unknown as GLTF, dispose: spyOn(geometry, "dispose") };
	};
	const [looked, shown, broken] = [parsed(), parsed(), Promise.reject(new Error("damaged"))];
	broken.catch(() => {});
	const parse = spyOn(GLTFLoader.prototype, "parseAsync").mockResolvedValueOnce(looked.gltf).mockResolvedValueOnce(shown.gltf).mockReturnValueOnce(broken);
	const [a, b, c] = ["a", "b", "c"].map((name) => new File(["model"], `${name}.glb`));
	try {
		const [view, picture] = await Promise.all([openModel({ id: "looked", file: a }), openModel({ id: "looked", file: a })]);
		expect(view.animations).toEqual([{ name: "wave", seconds: 1 }]);
		picture.close();
		picture.close();
		expect(cachedModel("looked", a)).toBeDefined();
		view.close();
		expect(cachedModel("looked", a)).toBeUndefined();
		expect(looked.dispose).toHaveBeenCalledTimes(1);
		expect(() => view.draw({ canvas: { width: 16, height: 16 } } as OffscreenCanvasRenderingContext2D, { params: {} })).toThrow("The 3D model changed");

		const other = await openModel({ id: "shown", file: b });
		await modelPartNames("shown", b);
		other.close();
		expect(cachedModel("shown", b)).toBeDefined();
		expect(shown.dispose).not.toHaveBeenCalled();

		await expect(openModel({ id: "broken", file: c })).rejects.toThrow("damaged");
		expect(cachedModel("broken", c)).toBeUndefined();
	} finally {
		releaseModels();
		parse.mockRestore();
	}
});

test("the parts with something to hide: a shape, a lamp or what holds one, not an empty bone", async () => {
	const body = new Group(), arm = new Mesh(new BoxGeometry(), new MeshBasicMaterial()), bone = new Bone(), hand = new Bone(), lamp = new PointLight();
	[body.name, arm.name, bone.name, hand.name, lamp.name] = ["Body", "Arm", "Spine", "Hand", "Lamp"];
	bone.add(hand);
	const parse = spyOn(GLTFLoader.prototype, "parseAsync").mockResolvedValue({ scene: new Group().add(body.add(arm), bone, lamp) as Group } as GLTF);
	const file = new File(["model"], "model.glb");
	try {
		expect(await modelPartNames("drawn-test", file)).toEqual(["Body", "Arm", "Spine", "Hand", "Lamp"]);
		expect([...await modelDrawnParts("drawn-test", file)]).toEqual(["Body", "Arm", "Lamp"]);
	} finally {
		releaseModels();
		parse.mockRestore();
	}
});

test("closing a project lets go of its parsed models: they are disposed and parsed again when next used", async () => {
	const scene = new Group();
	const geometry = new BoxGeometry();
	const texture = new Texture();
	const arm = new Mesh(geometry, new MeshBasicMaterial({ map: texture }));
	arm.name = "arm";
	scene.add(arm);
	const geometryDispose = spyOn(geometry, "dispose");
	const textureDispose = spyOn(texture, "dispose");
	const parse = spyOn(GLTFLoader.prototype, "parseAsync").mockResolvedValue({ scene } as GLTF);
	const file = new File(["model"], "model.glb");
	try {
		expect(await modelPartNames("release-test", file)).toEqual(["arm"]);
		expect(cachedModel("release-test", file)).toBeDefined();
		releaseModels();
		expect(cachedModel("release-test", file)).toBeUndefined();
		expect(geometryDispose).toHaveBeenCalledTimes(1);
		expect(textureDispose).toHaveBeenCalledTimes(1);
		expect(await modelPartNames("release-test", file)).toEqual(["arm"]);
		expect(parse).toHaveBeenCalledTimes(2);
	} finally {
		releaseModels();
		parse.mockRestore();
	}
});

test("a model still loading at Retry cannot draw into the replacement renderer", async () => {
	const pending = Promise.withResolvers<GLTF>();
	const scene = new Group();
	const geometry = new BoxGeometry();
	scene.add(new Mesh(geometry, new MeshBasicMaterial()));
	const dispose = spyOn(geometry, "dispose");
	const loadStarted = Promise.withResolvers<void>();
	const parse = spyOn(GLTFLoader.prototype, "parseAsync")
		.mockImplementationOnce(() => {
			loadStarted.resolve();
			return pending.promise;
		})
		.mockResolvedValue({ scene: scene.clone() } as GLTF);
	const file = new File(["model"], "model.glb");
	const loading = renderModel3d({ id: "late-model", file, params: {}, width: 16, height: 16 });
	try {
		await loadStarted.promise;
		await expect(renderModel3d({ id: "other-model", file, params: {}, width: 16, height: 16 })).rejects.toBeInstanceOf(ModelGraphicsError);
		retryModelGraphics();
		dispose.mockClear();
		pending.resolve({ scene } as GLTF);
		await expect(loading).rejects.toThrow("3D graphics changed during rendering");
		expect(modelGraphics.getSnapshot()).toBe(false);
		expect(dispose).toHaveBeenCalledTimes(1);
	} finally {
		pending.resolve({ scene } as GLTF);
		await loading.catch(() => {});
		retryModelGraphics();
		parse.mockRestore();
	}
});

describe("where a model sits", () => {
	const turned = (degrees: Partial<Record<"rotationX" | "rotationY" | "rotationZ", number>>, extra: Record<string, unknown> = {}) => model3dState({ ...degrees, ...extra });
	/** A scene as an exporter writes one object: a top node at its place in the scene, its origin at the object's own pivot. */
	function objectScene() {
		const root = new Group();
		const node = new Group();
		node.position.set(5, 1, 0);
		node.scale.setScalar(2);
		const mesh = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial());
		mesh.position.set(0, 0.5, 0);
		node.add(mesh);
		root.add(node);
		return { root, node };
	}

	test("fit: centred on its box and scaled to 2 units, turned around its middle", () => {
		const { root, node } = objectScene();
		const model = prepareModel(root);
		const posed = poseModel(model, turned({ rotationY: 90 }, { modelScale: 1.5 }));
		expect(posed).toBe(model.fit);
		expect(root.parent).toBe(model.fitInner);
		const box = new Box3().setFromObject(posed);
		const center = box.getCenter(new Vector3());
		expect(center.length()).toBeLessThan(1e-9);
		expect(box.getSize(new Vector3()).y).toBeCloseTo(3, 6);
		// The file's own node is untouched.
		expect(node.position.toArray()).toEqual([5, 1, 0]);
	});

	test("as in the file: its own place and size; the params turn and scale the top node around its own origin", () => {
		const { root, node } = objectScene();
		const model = prepareModel(root);
		const posed = poseModel(model, turned({ rotationY: 90 }, { modelPlacement: "file", modelScale: 1.5 }));
		expect(posed).toBe(model.asFile);
		expect(root.parent).toBe(model.asFile);
		expect(node.position.toArray()).toEqual([5, 1, 0]);
		expect(node.scale.x).toBeCloseTo(3, 9);
		const expected = new Quaternion().setFromEuler(new Euler(0, Math.PI / 2, 0));
		expect(node.quaternion.angleTo(expected)).toBeLessThan(1e-9);
		// Back to fit: the node is as stored again.
		poseModel(model, turned({}));
		expect(node.scale.x).toBe(2);
		expect(node.quaternion.angleTo(new Quaternion())).toBeLessThan(1e-9);
	});

	test("a scene of several top nodes turns around the scene's origin; a file renders at the canvas's shape", () => {
		const root = new Group();
		for (const x of [-1, 1]) {
			const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
			mesh.position.x = x;
			root.add(mesh);
		}
		const model = prepareModel(root);
		poseModel(model, turned({ rotationZ: 90 }, { modelPlacement: "file" }));
		expect(model.fileNode.node).toBe(root);
		expect(root.position.toArray()).toEqual([0, 0, 0]);
		expect(fileRenderSize(1080, 1920, 2048)).toEqual({ width: 1080, height: 1920 });
		expect(fileRenderSize(3840, 2160, 2048)).toEqual({ width: 2048, height: 1152 });
		expect(() => prepareModel(new Group())).toThrow("no visible geometry");
	});
});

describe("the camera", () => {
	const camera = (params: Record<string, unknown>) => modelCamera(model3dState({ cameraDistance: 4, ...params }), 1);
	const seen = (params: Record<string, unknown>, point: [number, number, number]) => new Vector3(...point).project(camera(params));
	const near = (a: number[], b: number[]) => a.forEach((value, i) => expect(value).toBeCloseTo(b[i], 6));

	test("all 0: on +z, looking at the origin, as before the camera could move", () => {
		near(camera({}).position.toArray(), [0, 0, 4]);
		expect(camera({}).quaternion.angleTo(new Quaternion())).toBeLessThan(1e-9);
	});

	test("orbit goes around the point it looks at, elevation above it, and the look-at point moves both", () => {
		near(camera({ cameraOrbit: 90 }).position.toArray(), [4, 0, 0]);
		near(camera({ cameraOrbit: 180 }).position.toArray(), [0, 0, -4]);
		// From the right side (+x), the scene's back (-z) is on the right of the picture; the origin stays in the middle.
		expect(seen({ cameraOrbit: 90 }, [0, 0, -1]).x).toBeGreaterThan(0.1);
		near(seen({ cameraOrbit: 90 }, [0, 0, 0]).toArray().slice(0, 2), [0, 0]);
		near(camera({ cameraElevation: 30 }).position.toArray(), [0, 2, 4 * Math.cos(Math.PI / 6)]);
		// Looking down from above: what lies on the ground in front of the target shows below the middle.
		expect(seen({ cameraElevation: 30 }, [0, 0, 1]).y).toBeLessThan(-0.1);
		near(camera({ cameraTargetX: 1, cameraTargetY: 2 }).position.toArray(), [1, 2, 4]);
		near(seen({ cameraTargetX: 1, cameraTargetY: 2, cameraOrbit: 40, cameraElevation: 25 }, [1, 2, 0]).toArray().slice(0, 2), [0, 0]);
		// Elevation stops short of straight up or down, where the view would have no up.
		near(camera({ cameraElevation: 120 }).position.toArray(), [0, 4 * Math.sin(Math.PI * 89 / 180), 4 * Math.cos(Math.PI * 89 / 180)]);
	});

	test("a positive roll turns the picture clockwise", () => {
		const right = seen({ cameraRoll: 90 }, [1, 0, 0]);
		expect(right.y).toBeLessThan(-0.1);
		expect(Math.abs(right.x)).toBeLessThan(1e-6);
	});
});

describe("a model's own animation", () => {
	function animatedScene() {
		const root = new Group();
		const node = new Group();
		node.name = "moving";
		node.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
		root.add(node);
		const slide = new VectorKeyframeTrack("moving.position", [0, 1], [0, 0, 0, 2, 0, 0]);
		const spin = new QuaternionKeyframeTrack("moving.quaternion", [0, 1], [
			...new Quaternion().toArray(), ...new Quaternion().setFromEuler(new Euler(0, Math.PI / 2, 0)).toArray(),
		]);
		return { root, node, clip: new AnimationClip("move", 1, [slide, spin]) };
	}

	test("plays with the clip's time and holds its last frame; the first frame when still", () => {
		const { root, node, clip } = animatedScene();
		const model = prepareModel(root, [clip]);
		poseModel(model, model3dState({ modelPlacement: "file" }), 0.5);
		expect(node.position.x).toBeCloseTo(1, 6);
		poseModel(model, model3dState({ modelPlacement: "file" }), 3);
		expect(node.position.x).toBeCloseTo(2, 6);
		poseModel(model, model3dState({ modelPlacement: "file", modelAnimation: "still" }), 0.8);
		expect(node.position.x).toBeCloseTo(0, 6);
	});

	test("the params turn the animated object on top of its own movement", () => {
		const { root, node, clip } = animatedScene();
		const model = prepareModel(root, [clip]);
		poseModel(model, model3dState({ modelPlacement: "file", rotationX: 90 }), 1);
		const expected = new Quaternion().setFromEuler(new Euler(0, Math.PI / 2, 0)).multiply(new Quaternion().setFromEuler(new Euler(Math.PI / 2, 0, 0)));
		// Within a hundredth of a degree: the clip's last frame is interpolated.
		expect(node.quaternion.angleTo(expected)).toBeLessThan(1e-3);
		// A model without animations has no mixer.
		expect(prepareModel(objectRoot()).mixer).toBeNull();
	});

	const objectRoot = () => {
		const root = new Group();
		root.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
		return root;
	};
});

test("a model's parts are its own nodes: a mesh with two materials is one part, not Body, Body_1 and Body_2", async () => {
	const { modelPartNames } = await import("./render");
	// One triangle, shared by every primitive.
	const bin = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
	const json = {
		asset: { version: "2.0" },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [{ name: "Body", mesh: 0, children: [1] }, { name: "Head", mesh: 1, translation: [0, 1, 0] }],
		meshes: [
			{ name: "Body", primitives: [{ attributes: { POSITION: 0 }, material: 0 }, { attributes: { POSITION: 0 }, material: 1 }] },
			{ name: "Head", primitives: [{ attributes: { POSITION: 0 }, material: 0 }, { attributes: { POSITION: 0 }, material: 1 }] },
		],
		materials: [{ name: "Skin" }, { name: "Outer layer" }],
		accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] }],
		bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.byteLength }],
		buffers: [{ byteLength: bin.byteLength }],
	};
	let jsonBytes = new TextEncoder().encode(JSON.stringify(json));
	const padded = new Uint8Array(Math.ceil(jsonBytes.length / 4) * 4).fill(0x20);
	padded.set(jsonBytes);
	jsonBytes = padded;
	const glb = new Uint8Array(12 + 8 + jsonBytes.length + 8 + bin.byteLength);
	const view = new DataView(glb.buffer);
	view.setUint32(0, 0x46546c67, true);
	view.setUint32(4, 2, true);
	view.setUint32(8, glb.length, true);
	view.setUint32(12, jsonBytes.length, true);
	view.setUint32(16, 0x4e4f534a, true);
	glb.set(jsonBytes, 20);
	view.setUint32(20 + jsonBytes.length, bin.byteLength, true);
	view.setUint32(24 + jsonBytes.length, 0x004e4942, true);
	glb.set(new Uint8Array(bin.buffer), 28 + jsonBytes.length);
	expect(await modelPartNames("two-primitives", new File([glb], "character.glb"))).toEqual(["Body", "Head"]);
});

describe("a model's picture is drawn again only when something that shapes it changes", () => {
	const box = () => {
		const root = new Group();
		const node = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
		node.name = "arm";
		root.add(node);
		return root;
	};
	const key = (model: ReturnType<typeof prepareModel>, params: Record<string, number | string>, time: number, size = 1024) =>
		frameKey({ id: "m", model, state: model3dState(params), width: size, height: size, time, pixelScale: 1 });

	test("a still model is the same picture at every time; a param, a part's move or the size makes a new one", () => {
		const still = prepareModel(box());
		expect(key(still, { rotationY: 30 }, 0)).toBe(key(still, { rotationY: 30 }, 5.5));
		expect(key(still, { rotationY: 31 }, 0)).not.toBe(key(still, { rotationY: 30 }, 0));
		// Moved parts are a Map in the state: they still count.
		expect(key(still, { "part.arm.rotationX": 20 }, 0)).not.toBe(key(still, { "part.arm.rotationX": 25 }, 0));
		expect(key(still, {}, 0, 512)).not.toBe(key(still, {}, 0, 1024));
	});

	test("an animated model is a new picture while its animation plays, and the same once it holds its last frame or is held still", () => {
		const root = box();
		const clip = new AnimationClip("move", 1.5, [new VectorKeyframeTrack("arm.position", [0, 1.5], [0, 0, 0, 1, 0, 0])]);
		const animated = prepareModel(root, [clip]);
		expect(animated.animationEnd).toBe(1.5);
		expect(key(animated, {}, 0.5)).not.toBe(key(animated, {}, 1));
		expect(key(animated, {}, 1.5)).toBe(key(animated, {}, 4));
		expect(key(animated, { modelAnimation: "still" }, 0.5)).toBe(key(animated, { modelAnimation: "still" }, 1));
	});
});

test("a model is drawn in the same scene each time, with what it shows then in it", async () => {
	const seen: { scene: Scene; lights: number[]; shown: boolean }[] = [];
	const model = () => {
		const root = new Group();
		root.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
		return prepareModel(root);
	};
	const [robot, car] = [model(), model()];
	const gl = { compileAsync: async (scene: Scene) => {
		seen.push({ scene, lights: scene.children.flatMap((child) => (child instanceof Light ? [child.intensity] : [])), shown: scene.getObjectById(robot.root.id) !== undefined });
	} } as unknown as WebGLRenderer;
	const draw = (drawn: typeof robot, params = {}) => compileModel(gl, { model: drawn, state: model3dState(params), time: 0, width: 16, height: 16, pixelScale: 1 });
	await draw(robot, { ambientIntensity: 1, lightIntensity: 3 });
	await draw(robot, { ambientIntensity: 2, lightIntensity: 4, modelShadow: "all" });
	await draw(car);
	// In another scene three.js would work out every material again.
	expect(seen[1].scene).toBe(seen[0].scene);
	expect(seen[2].scene).not.toBe(seen[0].scene);
	expect(seen.map(({ shown }) => shown)).toEqual([true, true, false]);
	// Nothing of the last picture is left in it.
	expect(seen[0].lights).toEqual([1, 3]);
	expect(seen[1].lights).toEqual([2, 4]);
	expect(seen[0].scene.children).toEqual([]);
});
