// Toon outlines: after the model is drawn, its meshes' back faces are drawn again in one color, pushed out
// along their normals by the outline's width in pixels on screen and a little behind in depth. Only the
// rim beyond the model's silhouette (and its folds) stays in sight, the same width at any distance.
// A mesh with sharp edges can bring a `smoothNormal` for this, one direction for all points at a corner, so
// the rim has no gaps there.
// Transparent or cut-out materials (a fake shadow, glass, leaves) and those whose glTF extras say
// `"outline": false` get none.
import * as THREE from "three";

export type OutlineUniforms = {
	/** Half the picture's size in pixels (NDC to pixels). */
	outlineHalfSize: { value: THREE.Vector2 };
	/** The outline's width in rendered pixels. */
	outlineWidth: { value: number };
};

/** Injects the outline's push into a basic material's vertex shader. Exported for the shader-source test. */
export function patchOutlineShader(shader: { vertexShader: string; uniforms: Record<string, unknown> }, uniforms: OutlineUniforms): void {
	Object.assign(shader.uniforms, uniforms);
	for (const chunk of ["#include <common>", "#include <begin_vertex>", "#include <project_vertex>"]) {
		if (!shader.vertexShader.includes(chunk)) throw new Error(`outline: three.js shader has no ${chunk}`);
	}
	shader.vertexShader = shader.vertexShader
		.replace("#include <common>", "#include <common>\nattribute vec3 smoothNormal;\nuniform vec2 outlineHalfSize;\nuniform float outlineWidth;")
		// The basic material works out normals only for an environment map or skinning: the rest is added here.
		.replace("#include <begin_vertex>", `#if ! defined( USE_ENVMAP ) && ! defined( USE_SKINNING )
		#include <beginnormal_vertex>
		#include <morphnormal_vertex>
	#endif
	#include <begin_vertex>`)
		// Which way the normal points on screen: the change of the projected point along it (perspective).
		.replace("#include <project_vertex>", `#include <project_vertex>
	{
		// A mesh without it has zeros here.
		vec3 outlineNormal = dot( smoothNormal, smoothNormal ) > 0.0 ? smoothNormal : objectNormal;
		#ifdef USE_INSTANCING
			outlineNormal = mat3( instanceMatrix ) * outlineNormal;
		#endif
		outlineNormal = normalMatrix * outlineNormal;
		vec3 outlineAt = mvPosition.xyz;
		vec2 outlineDir = vec2(
			projectionMatrix[ 0 ][ 0 ] * ( outlineAt.x * outlineNormal.z - outlineNormal.x * outlineAt.z ),
			projectionMatrix[ 1 ][ 1 ] * ( outlineAt.y * outlineNormal.z - outlineNormal.y * outlineAt.z )
		) * outlineHalfSize;
		float outlineLength = length( outlineDir );
		if ( outlineLength > 1e-12 ) gl_Position.xy += outlineDir / outlineLength * outlineWidth / outlineHalfSize * gl_Position.w;
	}`);
}

const uniforms: OutlineUniforms = { outlineHalfSize: { value: new THREE.Vector2(1, 1) }, outlineWidth: { value: 0 } };
let material: THREE.MeshBasicMaterial | undefined;
let hidden: THREE.MeshBasicMaterial | undefined;

function outlineMaterial(): THREE.MeshBasicMaterial {
	if (material) return material;
	material = new THREE.MeshBasicMaterial({ side: THREE.BackSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
	material.toneMapped = false;
	material.onBeforeCompile = (shader) => patchOutlineShader(shader, uniforms);
	material.customProgramCacheKey = () => "bopcut-outline";
	return material;
}

/** Whether a material gets an outline: not transparent, not cut out, and not turned off in its glTF extras. */
export function outlined(material: THREE.Material): boolean {
	return !material.transparent && !(material.alphaTest > 0) && material.userData?.outline !== false && material.visible;
}

/**
 * Draws the outlines of `root`'s meshes over what the renderer just drew of `scene`: `width` in rendered
 * pixels, `color` a hex sRGB color, for a picture `size` pixels across and high.
 */
export function drawOutlines({ renderer, scene, camera, root, width, color, size }: {
	renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.Camera; root: THREE.Object3D;
	width: number; color: string; size: readonly [number, number];
}): void {
	if (!(width > 0)) return;
	const line = outlineMaterial();
	line.color.set(color);
	hidden ??= new THREE.MeshBasicMaterial({ visible: false });
	uniforms.outlineHalfSize.value.set(size[0] / 2, size[1] / 2);
	uniforms.outlineWidth.value = width;
	const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
	// Lines, points and sprites are not drawn a second time.
	const shown: THREE.Object3D[] = [];
	root.traverse((object) => {
		if ((object instanceof THREE.Line || object instanceof THREE.Points || object instanceof THREE.Sprite) && object.visible) {
			shown.push(object);
			object.visible = false;
		}
		if (!(object instanceof THREE.Mesh)) return;
		const own = object.material as THREE.Material | THREE.Material[];
		swapped.push([object, own]);
		object.material = Array.isArray(own) ? own.map((m) => (outlined(m) ? line : hidden!)) : outlined(own) ? line : hidden!;
	});
	const autoClear = renderer.autoClear;
	renderer.autoClear = false;
	try {
		renderer.render(scene, camera);
	} finally {
		renderer.autoClear = autoClear;
		for (const [mesh, own] of swapped) mesh.material = own;
		for (const object of shown) object.visible = true;
	}
}
