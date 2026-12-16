// Motion blur in 3D: one picture averaged from several the 3D renderer draws one after another.
import * as THREE from "three";

type Average = { shown: THREE.FramebufferTexture; sum: THREE.WebGLRenderTarget; add: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>; put: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> };
let average: (Average & { width: number; height: number }) | undefined;
const eye = new THREE.Camera();

/** Covers the picture with `map` as it is, `weight` times: the renderer's colors are already as they are shown. */
function cover(map: THREE.Texture, adds: boolean): Average["add"] {
	const material = new THREE.ShaderMaterial({
		uniforms: { map: { value: map }, weight: { value: 1 } },
		vertexShader: "varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
		fragmentShader: "uniform sampler2D map; uniform float weight; varying vec2 at; void main() { gl_FragColor = texture2D(map, at) * weight; }",
		depthTest: false, depthWrite: false, toneMapped: false,
		...(adds
			? { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, premultipliedAlpha: true }
			: { blending: THREE.NoBlending }),
	});
	const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
	mesh.frustumCulled = false;
	return mesh;
}

function theAverage(width: number, height: number): Average {
	if (average?.width === width && average.height === height) return average;
	releaseAverage();
	const shown = new THREE.FramebufferTexture(width, height);
	// Finer than the picture: up to some ten thousand steps, so many faint pictures add up to the right one.
	const sum = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
	average = { width, height, shown, sum, add: cover(shown, true), put: cover(sum.texture, false) };
	return average;
}

/** Whether the graphics device can add pictures up finely enough. */
export const canAverage = (gl: THREE.WebGLRenderer): boolean => gl.extensions.has("EXT_color_buffer_float") || gl.extensions.has("EXT_color_buffer_half_float");

/**
 * Has `draw` draw `count` pictures into the renderer's own canvas (`width` by `height`), and leaves their
 * average there. Where the device cannot add them up, the middle one.
 */
export function drawAverage({ gl, width, height, count, draw }: { gl: THREE.WebGLRenderer; width: number; height: number; count: number; draw: (index: number) => void }): void {
	if (count < 2 || !canAverage(gl)) {
		draw(Math.floor(count / 2));
		return;
	}
	const { shown, sum, add, put } = theAverage(width, height);
	const autoClear = gl.autoClear;
	try {
		for (let index = 0; index < count; index++) {
			// Drawn into the canvas, not into the sum of those before.
			gl.setRenderTarget(null);
			gl.autoClear = autoClear;
			draw(index);
			gl.setRenderTarget(null);
			gl.copyFramebufferToTexture(shown);
			gl.setRenderTarget(sum);
			gl.autoClear = index === 0;
			add.material.uniforms.weight.value = 1 / count;
			gl.render(add, eye);
		}
		gl.setRenderTarget(null);
		gl.autoClear = true;
		gl.render(put, eye);
	} finally {
		gl.setRenderTarget(null);
		gl.autoClear = autoClear;
	}
}

/** Lets go of the pictures kept for the next average (for a closed project or new graphics). */
export function releaseAverage(): void {
	if (!average) return;
	for (const mesh of [average.add, average.put]) {
		mesh.geometry.dispose();
		mesh.material.dispose();
	}
	average.shown.dispose();
	average.sum.dispose();
	average = undefined;
}
