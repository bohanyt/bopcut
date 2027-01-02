// Motion blur: one picture averaged from several that are drawn one after another.

import * as THREE from "three";

/** The last two sizes are kept: a compound clip in 3D beside another one does not make them anew in every frame. */
const KEPT = 2;
const EYE = new THREE.Camera();

/** Covers the picture with `map`, `weight` times: the colours are already as they are shown. */
function cover(map, isAdded) {
	const material = new THREE.ShaderMaterial({
		uniforms: { map: { value: map }, weight: { value: 1 } },
		vertexShader: "varying vec2 at; void main() { at = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }",
		fragmentShader: "uniform sampler2D map; uniform float weight; varying vec2 at; void main() { gl_FragColor = texture2D( map, at ) * weight; }",
		depthTest: false,
		depthWrite: false,
		toneMapped: false,
		...(isAdded ? { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, premultipliedAlpha: true } : { blending: THREE.NoBlending }),
	});
	const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
	mesh.frustumCulled = false;
	return mesh;
}

function letGo({ shown, sum, add, put }) {
	for (const mesh of [add, put]) {
		mesh.geometry.dispose();
		mesh.material.dispose();
	}
	shown.dispose();
	sum.dispose();
}

export class Average {
	/** How often its pictures of one size were let go of. */
	dropped = 0;
	#kept = new Map();

	#of(width, height) {
		const key = `${width}x${height}`;
		let one = this.#kept.get(key);
		this.#kept.delete(key);
		if (!one) {
			const shown = new THREE.FramebufferTexture(width, height);
			// Finer than the picture, so that many faint pictures add up to the right one.
			const sum = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
			one = { shown, sum, add: cover(shown, true), put: cover(sum.texture, false) };
		}
		this.#kept.set(key, one);
		for (const [oldest, unused] of this.#kept) {
			if (this.#kept.size <= KEPT) break;
			this.#kept.delete(oldest);
			this.dropped++;
			letGo(unused);
		}
		return one;
	}

	/**
	 * Has `draw(nth)` draw `count` pictures into the renderer's own canvas and leaves their average there. A card that
	 * cannot add them up finely enough gets the middle one.
	 */
	draw(gl, width, height, count, draw) {
		if (count < 2 || !(gl.extensions.has("EXT_color_buffer_float") || gl.extensions.has("EXT_color_buffer_half_float"))) return draw(Math.floor(count / 2));
		const { shown, sum, add, put } = this.#of(width, height);
		const { autoClear } = gl;
		try {
			for (let nth = 0; nth < count; nth++) {
				gl.setRenderTarget(null);
				gl.autoClear = autoClear;
				draw(nth);
				gl.setRenderTarget(null);
				gl.copyFramebufferToTexture(shown);
				gl.setRenderTarget(sum);
				gl.autoClear = nth === 0;
				add.material.uniforms.weight.value = 1 / count;
				gl.render(add, EYE);
			}
			gl.setRenderTarget(null);
			gl.autoClear = true;
			gl.render(put, EYE);
		} finally {
			gl.setRenderTarget(null);
			gl.autoClear = autoClear;
		}
	}

	close() {
		for (const one of this.#kept.values()) letGo(one);
		this.#kept.clear();
	}
}
