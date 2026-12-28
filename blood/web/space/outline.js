// The line around a cartoon: the back sides of a model drawn once more in one colour, each point pushed out on the
// picture along the way its surface faces. Only the rim is left in sight, as wide near as far.
//
// A model with hard edges can bring `smoothNormal`, one direction for all points of a corner: then the rim has no gaps
// there. What can be seen through, and a surface whose extras say `"outline": false`, gets none.

import * as THREE from "three";
import { put } from "./shading.js";

export class Outline {
	#uniforms = { halfSize: { value: new THREE.Vector2() }, lineWidth: { value: 0 } };
	#line = new THREE.MeshBasicMaterial({ side: THREE.BackSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, toneMapped: false });
	#none = new THREE.MeshBasicMaterial({ visible: false });

	constructor() {
		this.#line.onBeforeCompile = (shader) => {
			Object.assign(shader.uniforms, this.#uniforms);
			let source = put(shader.vertexShader, "#include <common>", "#include <common>\nattribute vec3 smoothNormal;\nuniform vec2 halfSize;\nuniform float lineWidth;");
			source = put(source, "#include <begin_vertex>", `#if ! defined( USE_ENVMAP ) && ! defined( USE_SKINNING )
		#include <beginnormal_vertex>
		#include <morphnormal_vertex>
	#endif
	#include <begin_vertex>`);
			// Where the point goes on the picture when it is moved along that way: the derivative of its projection.
			shader.vertexShader = put(source, "#include <project_vertex>", `#include <project_vertex>
	{
		vec3 way = dot( smoothNormal, smoothNormal ) > 0.0 ? smoothNormal : objectNormal;
		#ifdef USE_INSTANCING
			way = mat3( instanceMatrix ) * way;
		#endif
		way = normalMatrix * way;
		vec3 at = mvPosition.xyz;
		vec2 out2 = halfSize * vec2( projectionMatrix[ 0 ][ 0 ] * ( at.x * way.z - way.x * at.z ), projectionMatrix[ 1 ][ 1 ] * ( at.y * way.z - way.y * at.z ) );
		float far = length( out2 );
		if ( far > 1e-12 ) gl_Position.xy += out2 / far * lineWidth / halfSize * gl_Position.w;
	}`);
		};
		this.#line.customProgramCacheKey = () => "space-outline";
	}

	/** Draws the line around `root` over what was just drawn. `width` in pixels of the picture, `size` its sides. */
	draw(gl, scene, camera, root, { width, color, size }) {
		this.#line.color.set(color);
		this.#uniforms.halfSize.value.set(size[0] / 2, size[1] / 2);
		this.#uniforms.lineWidth.value = width;
		const of = (material) => (material.visible && !material.transparent && !(material.alphaTest > 0) && material.userData?.outline !== false ? this.#line : this.#none);
		const [had, hidden] = [new Map(), []];
		root.traverse((object) => {
			if (object.isMesh) {
				had.set(object, object.material);
				object.material = Array.isArray(object.material) ? object.material.map(of) : of(object.material);
			} else if (object.visible && (object.isLine || object.isPoints || object.isSprite)) {
				hidden.push(object);
				object.visible = false;
			}
		});
		const { autoClear } = gl;
		gl.autoClear = false;
		try {
			gl.render(scene, camera);
		} finally {
			gl.autoClear = autoClear;
			for (const [mesh, material] of had) mesh.material = material;
			for (const object of hidden) object.visible = true;
		}
	}

	close() {
		this.#line.dispose();
		this.#none.dispose();
	}
}
