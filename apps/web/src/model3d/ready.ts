// Gets a 3D scene's first picture ready while something else plays. Drawn for the first time, a scene waits
// for the graphics card to put its shaders together, and for every texture and shape to get there: up to a
// second in which playback stands still. Here that is done before its cut, a little in each frame.
import * as THREE from "three";
import { checkModelContext, isModelLoaded, modelRenderer } from "./render";
import { compileSpace, compileSpaceModel, drawSpaceOnce, type SpaceScene } from "./space";
import { texturesOf } from "./pixel-textures";

/**
 * Does one short piece of the work each time it is asked for the next, and ends when the scene is ready. It
 * answers true while there is nothing to do but wait for the graphics card.
 */
export function* readySpace3d(scene: SpaceScene): Generator<boolean, void> {
	const models = scene.objects.flatMap((object) => (object.kind === "model" ? [object.model] : []));
	/** False once its project closed, or the graphics were started again. */
	const isThere = () => models.every(isModelLoaded);
	if (!models.length || !isThere()) return;
	const gl = modelRenderer();
	for (let nth = 0; nth < new Set(models).size; nth++) {
		if (!isThere()) return;
		checkModelContext(gl);
		compileSpaceModel(gl, scene, nth);
		yield false;
	}
	if (!isThere()) return;
	// The graphics card puts the shaders together on its own while the rest goes on.
	let compiled = false;
	void compileSpace(gl, scene).then(() => { compiled = true; }, () => { compiled = true; });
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
	drawSpaceOnce(gl, scene);
}
