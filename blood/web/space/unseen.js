// Gets what a drawing of three.js needs ready without showing it: its programs, compiled beside the page; its textures, one
// at a time; and then the drawing itself, as a small picture, which makes what is left.

import { Vector4 } from "three";

/** The small picture is so many times smaller to each side: all of it is there, and costs next to nothing. */
const SMALLER = 16;

/** How each renderer draws, while `compiled` has it do something else. */
const real = new WeakMap();

/** Runs `draw` while `gl` compiles what it is asked to draw, and draws nothing. Answers the materials. */
export function compiled(gl, draw) {
	const { render, copyFramebufferToTexture } = gl;
	const materials = new Set();
	real.set(gl, render);
	gl.render = (scene, camera) => {
		// Shadows are drawn with materials of their own, and the view they are drawn for shows nothing.
		if (gl.shadowMap.needsUpdate) gl.shadowMap.needsUpdate = false;
		else for (const material of gl.compile(scene, camera)) materials.add(material);
	};
	gl.copyFramebufferToTexture = () => {};
	try {
		draw();
	} finally {
		Object.assign(gl, { render, copyFramebufferToTexture });
		real.delete(gl);
	}
	return materials;
}

/** Whether `gl` only compiles now. */
export const isCompiling = (gl) => real.has(gl);

/** Has something drawn that is kept, also while the rest is only compiled. */
export function forReal(gl, work) {
	const render = real.get(gl);
	if (!render) return work();
	const now = gl.render;
	gl.render = render;
	try {
		return work();
	} finally {
		gl.render = now;
	}
}

/** Whether the programs of these materials can be used without waiting for them. */
export function areReady(gl, materials) {
	for (const material of materials) for (const program of gl.properties.get(material).programs?.values() ?? []) if (!program.isReady()) return false;
	return true;
}

/** Sends one texture of these models to the card that is not there. False when there is none. */
export function sendTexture(gl, models, sent) {
	let next = null;
	const look = (texture) => {
		if (next || !texture?.isTexture || texture.isRenderTargetTexture || sent.has(texture)) return;
		const { image } = texture;
		if (!image || image.complete === false || !(texture.version > 0) || gl.properties.get(texture).__version === texture.version) return;
		next = texture;
	};
	for (const { root } of models)
		root.traverse(({ material }) => {
			if (!next && material) for (const one of [material].flat()) Object.values(one).forEach(look);
		});
	if (!next) return false;
	sent.add(next);
	gl.initTexture(next);
	return true;
}

/** Draws as it is, but small, in a corner of the canvas. */
export function glance(gl, draw) {
	const { x, y, z, w } = gl.getViewport(new Vector4());
	const { copyFramebufferToTexture } = gl;
	// three.js copies into the place for textures that was used last, which need not be that of this texture.
	gl.copyFramebufferToTexture = (...given) => {
		gl.state.activeTexture(gl.getContext().TEXTURE0);
		copyFramebufferToTexture.apply(gl, given);
	};
	gl.setViewport(x, y, Math.ceil(z / SMALLER), Math.ceil(w / SMALLER));
	try {
		return draw();
	} finally {
		gl.setViewport(x, y, z, w);
		gl.copyFramebufferToTexture = copyFramebufferToTexture;
	}
}
