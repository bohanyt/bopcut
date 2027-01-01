// Gets what a drawing of three.js needs ready without showing it: its programs, compiled beside the page; its textures, one
// at a time; and then the drawing itself through a window of one point, which makes what is left.

/** How each renderer draws, while `compiled` has it do something else. */
const real = new WeakMap();

/** Runs `draw` while `gl` compiles what it is asked to draw, and draws nothing. Answers the materials. */
export function compiled(gl, draw) {
	const { render } = gl;
	const materials = new Set();
	real.set(gl, render);
	gl.render = (scene, camera) => {
		// Shadows are drawn with materials of their own, and the view they are drawn for shows nothing.
		if (gl.shadowMap.needsUpdate) gl.shadowMap.needsUpdate = false;
		else for (const material of gl.compile(scene, camera)) materials.add(material);
	};
	try {
		draw();
	} finally {
		gl.render = render;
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

/** Draws as it is, but of what the canvas shows only one point. */
export function glance(gl, draw) {
	gl.setScissor(0, 0, 1, 1);
	gl.setScissorTest(true);
	try {
		return draw();
	} finally {
		gl.setScissorTest(false);
	}
}
