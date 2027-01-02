// Gets what a drawing of three.js needs ready without showing it: its programs, compiled beside the page; its textures, one
// at a time; and then the drawing itself, as a small picture, which makes what is left. All of it a few objects at a time:
// the drawing is gone through as it is, and only so many of the objects in it count.

import { Vector4 } from "three";

/** The small picture is so many times smaller to each side: all of it is there, and costs next to nothing. */
const SMALLER = 16;
/** How each renderer draws, while it does something else here. */
const real = new WeakMap();

/** Whether `gl` only compiles now. */
export const isCompiling = (gl) => real.get(gl)?.compiles ?? false;

const isDrawn = (object) => object.isMesh || object.isLine || object.isPoints || object.isSprite;

/** Runs `draw` while `gl` does `instead(render, scene, camera)` in place of drawing. */
function unseen(gl, compiles, draw, instead, copy) {
	const { render, copyFramebufferToTexture } = gl;
	real.set(gl, { render, compiles });
	gl.render = (scene, camera) => instead(render, scene, camera);
	gl.copyFramebufferToTexture = (...given) => copy(copyFramebufferToTexture, given);
	try {
		draw();
	} finally {
		Object.assign(gl, { render, copyFramebufferToTexture });
		real.delete(gl);
	}
}

/**
 * Runs `draw` while `gl` compiles what it is asked to draw, and draws nothing: of the objects those from number `from` on,
 * `count` of them. Their materials go into `materials`. Answers how many objects there are.
 */
export function compiled(gl, draw, { from = 0, count = Infinity, materials }) {
	let nth = 0;
	/** What was met, with its material, on the canvas and in a picture of its own: there three.js writes other colours, by another program. */
	const met = [new Map(), new Map()];
	const isNew = (object) => {
		const where = met[gl.getRenderTarget() ? 1 : 0];
		if (where.get(object)?.includes(object.material)) return false;
		where.set(object, [...(where.get(object) ?? []), object.material]);
		return true;
	};
	const instead = (render, scene, camera) => {
		// Shadows are drawn with materials of their own, and the view they are drawn for shows nothing.
		if (gl.shadowMap.needsUpdate) return void (gl.shadowMap.needsUpdate = false);
		const others = [];
		let isWanted = false;
		scene.traverse((object) => {
			if (!isDrawn(object)) return;
			// What this pass leaves out, or one before it drew the same way, needs no program for it.
			const at = object.layers.test(camera.layers) && isNew(object) ? nth++ : -1;
			if (at >= from && at < from + count) isWanted = true;
			else others.push([object, object.material]);
		});
		if (!isWanted) return;
		try {
			for (const [object] of others) object.material = null;
			for (const material of gl.compile(scene, camera)) materials.add(material);
		} finally {
			for (const [object, material] of others) object.material = material;
		}
	};
	unseen(gl, true, draw, instead, () => {});
	return nth;
}

/** Has something drawn that is kept, also while the rest is only compiled. */
export function forReal(gl, work) {
	const render = real.get(gl)?.render;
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

/** Draws as it is, but small, in a corner of the canvas: of the objects those from number `from` on, `count` of them. Answers how many there are. */
export function glance(gl, draw, { from = 0, count = Infinity } = {}) {
	const { x, y, z, w } = gl.getViewport(new Vector4());
	let nth = 0;
	const instead = (render, scene, camera) => {
		const others = [];
		let isWanted = false;
		scene.traverseVisible((object) => {
			if (!isDrawn(object) || !object.layers.test(camera.layers)) return;
			const at = nth++;
			if (at >= from && at < from + count) isWanted = true;
			else others.push([object, object.layers.mask]);
		});
		if (!isWanted) return void (gl.shadowMap.needsUpdate = false);
		try {
			for (const [object] of others) object.layers.mask = 0;
			render.call(gl, scene, camera);
		} finally {
			for (const [object, mask] of others) object.layers.mask = mask;
		}
	};
	// three.js copies into the place for textures that was used last, which need not be that of this texture.
	const copy = (way, given) => {
		gl.state.activeTexture(gl.getContext().TEXTURE0);
		way.apply(gl, given);
	};
	gl.setViewport(x, y, Math.ceil(z / SMALLER), Math.ceil(w / SMALLER));
	try {
		unseen(gl, false, draw, instead, copy);
	} finally {
		gl.setViewport(x, y, z, w);
	}
	return nth;
}
