import { expect, spyOn, test } from "bun:test";
import { BoxGeometry, Group, Mesh, MeshBasicMaterial } from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { cachedModel, releaseModels } from "@/model3d/render";
import type { CanvasRenderer } from "./canvas-renderer";
import { Model3dNode } from "./nodes/model3d-node";
import { readyScene } from "./ready-scene";

const renderer = { width: 1080, height: 1920, outputWidth: 540, outputHeight: 960, renderScale: 0.5 } as CanvasRenderer;
const node = (file: File) => new Model3dNode({ mediaId: "ready-test", file, params: { modelPlacement: "file" }, timeOffset: 0, duration: 120000, trimStart: 0, trimEnd: 0, transform: { scaleX: 1, scaleY: 1, position: { x: 0, y: 0 }, rotate: 0 }, opacity: 1 });
const parsed = () => {
	const scene = new Group();
	scene.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
	return { scene } as GLTF;
};

test("a model on its own is read before its clip, and its steps end once its project closed", async () => {
	const parse = spyOn(GLTFLoader.prototype, "parseAsync").mockResolvedValue(parsed());
	const file = new File(["model"], "model.glb");
	try {
		const steps = await readyScene({ scene: node(file), renderer, time: 0, signal: new AbortController().signal });
		expect(cachedModel("ready-test", file)).toBeDefined();
		releaseModels();
		// Nothing is started for it, as a renderer would be (there is none here).
		expect(steps!.next()).toEqual({ done: true, value: undefined });
	} finally {
		releaseModels();
		parse.mockRestore();
	}
});

test("a model that is no longer wanted is not got ready", async () => {
	const held = Promise.withResolvers<GLTF>();
	const parse = spyOn(GLTFLoader.prototype, "parseAsync").mockReturnValue(held.promise);
	const file = new File(["model"], "model.glb");
	try {
		const early = AbortSignal.abort();
		await expect(readyScene({ scene: node(file), renderer, time: 0, signal: early })).rejects.toThrow();
		expect(parse).not.toHaveBeenCalled();
		const abort = new AbortController();
		const waiting = readyScene({ scene: node(file), renderer, time: 0, signal: abort.signal });
		abort.abort();
		held.resolve(parsed());
		await expect(waiting).rejects.toThrow();
	} finally {
		releaseModels();
		parse.mockRestore();
	}
});
