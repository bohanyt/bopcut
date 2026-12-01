// "Flat light" for 3D models: each face one color from a single light, worked out in sRGB as a flat
// motion-graphics look does it (no tone mapping, no physically based lighting):
//   lum = ambient + diffuse × max(0, n·l)
//   color = clamp(base × lum × gain + tint × (1 − lum) × tintAmount)
// n is the face's own normal (from screen-space derivatives, so every triangle is flat and no normals are
// needed), facing the camera; l points at the light (the model's light X/Y/Z). Turning the model relights it.
import * as THREE from "three";
import type { Model3dState } from "./state";

type FlatUniforms = {
	flatLightDir: { value: THREE.Vector3 };
	flatAmbient: { value: number };
	flatDiffuse: { value: number };
	flatGain: { value: number };
	flatTint: { value: THREE.Vector3 };
	flatTintAmount: { value: number };
};

/** The color flat light gives a face (sRGB 0..1 in and out), as the shader computes it. */
export function flatShade(base: readonly [number, number, number], normal: readonly [number, number, number], light: readonly [number, number, number], flat: Model3dState["flat"]): [number, number, number] {
	const n = new THREE.Vector3(...normal).normalize();
	const l = new THREE.Vector3(...light).normalize();
	const lum = flat.ambient + flat.diffuse * Math.max(0, n.dot(l));
	const tint = srgbOf(flat.tint);
	return base.map((c, i) => Math.min(1, Math.max(0, c * lum * flat.gain + tint[i] * (1 - lum) * flat.tintAmount))) as [number, number, number];
}

/** A hex color's sRGB values (0..1), without conversion to linear. */
function srgbOf(hex: string): [number, number, number] {
	const value = Number.parseInt(hex.slice(1), 16);
	return [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((c) => c / 255) as [number, number, number];
}

/** Injects flat light into a basic (unlit) material's shaders. Exported for the shader-source test. */
export function patchFlatShader(shader: { vertexShader: string; fragmentShader: string; uniforms: Record<string, unknown> }, uniforms: FlatUniforms): void {
	Object.assign(shader.uniforms, uniforms);
	const need = (source: string, chunk: string) => {
		if (!source.includes(chunk)) throw new Error(`flat light: three.js shader has no ${chunk}`);
	};
	need(shader.vertexShader, "#include <common>");
	need(shader.vertexShader, "#include <project_vertex>");
	need(shader.fragmentShader, "#include <common>");
	need(shader.fragmentShader, "#include <color_fragment>");
	shader.vertexShader = shader.vertexShader
		.replace("#include <common>", "#include <common>\nvarying vec3 vFlatWorld;")
		.replace("#include <project_vertex>", `#include <project_vertex>
	#ifdef USE_INSTANCING
		vFlatWorld = ( modelMatrix * instanceMatrix * vec4( transformed, 1.0 ) ).xyz;
	#else
		vFlatWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
	#endif`);
	shader.fragmentShader = shader.fragmentShader
		.replace("#include <common>", `#include <common>
varying vec3 vFlatWorld;
uniform vec3 flatLightDir;
uniform float flatAmbient;
uniform float flatDiffuse;
uniform float flatGain;
uniform vec3 flatTint;
uniform float flatTintAmount;`)
		.replace("#include <color_fragment>", `#include <color_fragment>
	{
		vec3 flatNormal = normalize( cross( dFdx( vFlatWorld ), dFdy( vFlatWorld ) ) );
		if ( dot( flatNormal, cameraPosition - vFlatWorld ) < 0.0 ) flatNormal = -flatNormal;
		float flatLum = flatAmbient + flatDiffuse * max( 0.0, dot( flatNormal, flatLightDir ) );
		vec3 flatBase = sRGBTransferOETF( vec4( diffuseColor.rgb, 1.0 ) ).rgb;
		vec3 flatColor = clamp( flatBase * flatLum * flatGain + flatTint * ( 1.0 - flatLum ) * flatTintAmount, 0.0, 1.0 );
		diffuseColor.rgb = sRGBTransferEOTF( vec4( flatColor, 1.0 ) ).rgb;
	}`);
}

type FlatMaterials = { uniforms: FlatUniforms; byMaterial: Map<THREE.Material, THREE.MeshBasicMaterial>; original: Map<THREE.Mesh, THREE.Material | THREE.Material[]> };
const prepared = new WeakMap<THREE.Object3D, FlatMaterials>();

/** An unlit copy of a material, keeping its color, texture, vertex colors, transparency and sides. */
function flatCopy(source: THREE.Material, uniforms: FlatUniforms): THREE.MeshBasicMaterial {
	const from = source as THREE.Material & { color?: THREE.Color; map?: THREE.Texture | null; vertexColors?: boolean };
	const material = new THREE.MeshBasicMaterial({
		color: from.color?.clone() ?? new THREE.Color(0xffffff),
		map: from.map ?? null,
		vertexColors: from.vertexColors ?? false,
		transparent: source.transparent,
		opacity: source.opacity,
		side: source.side,
		alphaTest: source.alphaTest,
		depthWrite: source.depthWrite,
		depthTest: source.depthTest,
	});
	material.toneMapped = false;
	material.onBeforeCompile = (shader) => patchFlatShader(shader, uniforms);
	material.customProgramCacheKey = () => "bopcut-flat-light";
	return material;
}

/** Puts the model's meshes on flat light, or back on their own materials, for `state`. */
export function applyShading(root: THREE.Object3D, state: Model3dState): void {
	let flat = prepared.get(root);
	if (state.shading !== "flat") {
		if (!flat) return;
		for (const [mesh, material] of flat.original) mesh.material = material;
		return;
	}
	if (!flat) {
		flat = {
			uniforms: {
				flatLightDir: { value: new THREE.Vector3() }, flatAmbient: { value: 0 }, flatDiffuse: { value: 0 }, flatGain: { value: 0 },
				flatTint: { value: new THREE.Vector3() }, flatTintAmount: { value: 0 },
			},
			byMaterial: new Map(),
			original: new Map(),
		};
		prepared.set(root, flat);
	}
	const { uniforms } = flat;
	uniforms.flatLightDir.value.set(...state.light).normalize();
	uniforms.flatAmbient.value = state.flat.ambient;
	uniforms.flatDiffuse.value = state.flat.diffuse;
	uniforms.flatGain.value = state.flat.gain;
	// The tint is an sRGB value used as it is (the shader works in sRGB).
	uniforms.flatTint.value.set(...srgbOf(state.flat.tint));
	uniforms.flatTintAmount.value = state.flat.tintAmount;
	const copy = (material: THREE.Material): THREE.Material => {
		// A material whose glTF extras say `"flatLight": false` keeps its own (already shaded) colors.
		if (material.userData?.flatLight === false) return material;
		let made = flat!.byMaterial.get(material);
		if (!made) flat!.byMaterial.set(material, made = flatCopy(material, uniforms));
		return made;
	};
	root.traverse((object) => {
		if (!(object instanceof THREE.Mesh)) return;
		const own = flat!.original.get(object) ?? object.material;
		if (!flat!.original.has(object)) flat!.original.set(object, own);
		object.material = Array.isArray(own) ? own.map(copy) : copy(own);
	});
}

/** Puts a model's own materials back and answers the flat-light copies made for it, to dispose with it. */
export function releaseShading(root: THREE.Object3D): THREE.Material[] {
	const flat = prepared.get(root);
	if (!flat) return [];
	for (const [mesh, material] of flat.original) mesh.material = material;
	prepared.delete(root);
	return [...flat.byMaterial.values()];
}
