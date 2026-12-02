import { describe, expect, spyOn, test } from "bun:test";
import { AnimationClip, Box3, BoxGeometry, Euler, Group, Mesh, MeshBasicMaterial, Quaternion, QuaternionKeyframeTrack, Texture, Vector3, VectorKeyframeTrack } from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { fileRenderSize, ModelGraphicsError, modelGraphics, poseModel, prepareModel, renderModel3d, retryModelGraphics } from "./render";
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
