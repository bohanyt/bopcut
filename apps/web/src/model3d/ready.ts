// Gets the first picture of a 3D scene, or of a model on its own, ready while something else plays. Drawn for
// the first time, it waits for the graphics card to put its shaders together, and for every texture and shape
// to get there: up to a second in which playback stands still. Here that is done before its cut, a little in
// each frame.
import * as THREE from "three";
import { checkModelContext, compileModel, drawModelOnce, isModelLoaded, modelRenderer, type ModelPicture, type PreparedModel } from "./render";
import { compileSpace, compileSpaceModel, drawSpaceOnce, type SpaceScene } from "./space";
import { texturesOf } from "./pixel-textures";

/**
 * The steps that get a scene ready: each does one short piece of the work. One answers true while there is
 * nothing to do but wait for the graphics card.
 */
export function readySpace3d(scene: SpaceScene): Generator<boolean, void> {
	const models = scene.objects.flatMap((object) => (object.kind === "model" ? [object.model] : []));
	return ready(models, {
		compileEach: (gl, nth) => compileSpaceModel(gl, scene, nth),
		compile: (gl) => compileSpace(gl, scene),
		draw: (gl) => drawSpaceOnce(gl, scene),
	});
}

/** The same for a model on its own. */
export function readyModel3d(picture: ModelPicture): Generator<boolean, void> {
	return ready([picture.model], { compile: (gl) => compileModel(gl, picture), draw: () => drawModelOnce(picture) });
}

function* ready(models: readonly PreparedModel[], { compileEach, compile, draw }: {
	/** Asks for the shaders of one of the models, where asking for all at once takes long. */
	compileEach?: (gl: THREE.WebGLRenderer, nth: number) => void;
	compile: (gl: THREE.WebGLRenderer) => Promise<void>;
	draw: (gl: THREE.WebGLRenderer) => void;
}): Generator<boolean, void> {
	/** False once its project closed, or the graphics were started again. */
	const isThere = () => models.every(isModelLoaded);
	if (!models.length || !isThere()) return;
	const gl = modelRenderer();
	for (let nth = 0; compileEach && nth < new Set(models).size; nth++) {
		if (!isThere()) return;
		checkModelContext(gl);
		compileEach(gl, nth);
		yield false;
	}
	if (!isThere()) return;
	// The graphics card puts the shaders together on its own while the rest goes on.
	let compiled = false;
	void compile(gl).then(() => { compiled = true; }, () => { compiled = true; });
	yield false;
	for (const model of new Set(models)) {
		for (const texture of texturesOf(model.root)) {
			if (!isThere()) return;
			checkModelContext(gl);
			gl.initTexture(texture);
			yield false;
		}
		const rigged: THREE.SkinnedMesh[] = [];
		for (const { root } of [model, ...model.copies]) root.traverse((part) => { if (part instanceof THREE.SkinnedMesh && part.boundingSphere === null) rigged.push(part); });
		for (const mesh of rigged) {
			// three.js measures it for its first picture, point by point.
			mesh.computeBoundingSphere();
			yield false;
		}
	}
	while (!compiled) yield true;
	if (!isThere()) return;
	checkModelContext(gl);
	draw(gl);
}
