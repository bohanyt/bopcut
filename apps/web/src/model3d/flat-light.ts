// "Flat light" for 3D models: each face one color from a single light, worked out in sRGB as a flat
// motion-graphics look does it (no tone mapping, no physically based lighting):
//   lit = diffuse × max(0, n·l), lum = ambient + lit
//   color = clamp(base × (ambient × ambient color + lit × light color) × gain + tint × (1 − lum) × tintAmount)
// n is the face's own normal (from screen-space derivatives, so every triangle is flat and no normals are
// needed), facing the camera; l points at the light (the model's light X/Y/Z). Turning the model relights it.
import * as THREE from "three";
import type { ShadingLight } from "@/space3d/lights";
import type { Model3dState } from "./state";
import { setToonUniforms, toonCopy, toonUniforms, type ToonUniforms } from "./toon-light";

type FlatUniforms = {
	flatLightDir: { value: THREE.Vector3 };
	flatAmbient: { value: number };
	flatDiffuse: { value: number };
	flatGain: { value: number };
	flatTint: { value: THREE.Vector3 };
	flatTintAmount: { value: number };
	flatLightColor: { value: THREE.Vector3 };
	flatAmbientColor: { value: THREE.Vector3 };
};

/** The color flat light gives a face (sRGB 0..1 in and out), as the shader computes it. */
export function flatShade(
	base: readonly [number, number, number],
	normal: readonly [number, number, number],
	light: readonly [number, number, number],
	flat: Model3dState["flat"],
	colors: { light: string; ambient: string } = { light: "#ffffff", ambient: "#ffffff" },
): [number, number, number] {
	const n = new THREE.Vector3(...normal).normalize();
	const l = new THREE.Vector3(...light).normalize();
	const lit = flat.diffuse * Math.max(0, n.dot(l));
	const lum = flat.ambient + lit;
	const tint = srgbOf(flat.tint);
	const [lightColor, ambientColor] = [srgbOf(colors.light), srgbOf(colors.ambient)];
	return base.map((c, i) => Math.min(1, Math.max(0, c * (flat.ambient * ambientColor[i] + lit * lightColor[i]) * flat.gain + tint[i] * (1 - lum) * flat.tintAmount))) as [number, number, number];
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
uniform float flatTintAmount;
uniform vec3 flatLightColor;
uniform vec3 flatAmbientColor;`)
		.replace("#include <color_fragment>", `#include <color_fragment>
	{
		vec3 flatNormal = normalize( cross( dFdx( vFlatWorld ), dFdy( vFlatWorld ) ) );
		if ( dot( flatNormal, cameraPosition - vFlatWorld ) < 0.0 ) flatNormal = -flatNormal;
		float flatLit = flatDiffuse * max( 0.0, dot( flatNormal, flatLightDir ) );
		float flatLum = flatAmbient + flatLit;
		vec3 flatBase = sRGBTransferOETF( vec4( diffuseColor.rgb, 1.0 ) ).rgb;
		vec3 flatColor = clamp( flatBase * ( flatAmbient * flatAmbientColor + flatLit * flatLightColor ) * flatGain + flatTint * ( 1.0 - flatLum ) * flatTintAmount, 0.0, 1.0 );
		diffuseColor.rgb = sRGBTransferEOTF( vec4( flatColor, 1.0 ) ).rgb;
	}`);
}

/** A model's shading copies: its meshes' own materials, and the copies made for flat and toon light. */
type Prepared = {
	original: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
	flat?: { uniforms: FlatUniforms; byMaterial: Map<THREE.Material, THREE.MeshBasicMaterial> };
	toon?: { uniforms: ToonUniforms; byMaterial: Map<THREE.Material, THREE.MeshBasicMaterial> };
};
const prepared = new WeakMap<THREE.Object3D, Prepared>();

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

/** Puts a model's own materials back on its meshes, keeping the copies made for flat and toon light. */
export function ownMaterials(root: THREE.Object3D): void {
	for (const [mesh, material] of prepared.get(root)?.original ?? []) mesh.material = material;
}

/**
 * Puts the model's meshes on flat or toon light, or back on their own materials, for `state`. In a 3D scene
 * the light and the ambient light count as strongly as `scene` says.
 */
export function applyShading(root: THREE.Object3D, state: Model3dState, scene?: Pick<ShadingLight, "strength" | "ambient">): void {
	if (state.shading === "file") return ownMaterials(root);
	let made = prepared.get(root);
	if (!made) prepared.set(root, made = { original: new Map() });
	let copies: Map<THREE.Material, THREE.MeshBasicMaterial>;
	let copyOf: (material: THREE.Material) => THREE.MeshBasicMaterial;
	if (state.shading === "toon") {
		const toon = made.toon ??= { uniforms: toonUniforms(), byMaterial: new Map() };
		setToonUniforms(toon.uniforms, state, scene);
		copies = toon.byMaterial;
		copyOf = (material) => toonCopy(material, toon.uniforms);
	} else {
		const flat = made.flat ??= {
			uniforms: {
				flatLightDir: { value: new THREE.Vector3() }, flatAmbient: { value: 0 }, flatDiffuse: { value: 0 }, flatGain: { value: 0 },
				flatTint: { value: new THREE.Vector3() }, flatTintAmount: { value: 0 },
				flatLightColor: { value: new THREE.Vector3() }, flatAmbientColor: { value: new THREE.Vector3() },
			},
			byMaterial: new Map(),
		};
		const { uniforms } = flat;
		uniforms.flatLightDir.value.set(...state.light).normalize();
		uniforms.flatAmbient.value = state.flat.ambient;
		uniforms.flatDiffuse.value = state.flat.diffuse;
		uniforms.flatGain.value = state.flat.gain;
		// The tint and the lights' colors are sRGB values used as they are (the shader works in sRGB).
		uniforms.flatTint.value.set(...srgbOf(state.flat.tint));
		uniforms.flatTintAmount.value = state.flat.tintAmount;
		uniforms.flatLightColor.value.set(...srgbOf(state.lightColor)).multiplyScalar(scene?.strength ?? 1);
		uniforms.flatAmbientColor.value.set(...(scene?.ambient ?? srgbOf(state.ambient.color)));
		copies = flat.byMaterial;
		copyOf = (material) => flatCopy(material, uniforms);
	}
	const copy = (material: THREE.Material): THREE.Material => {
		// A material whose glTF extras say `"flatLight": false` keeps its own (already shaded) colors.
		if (material.userData?.flatLight === false) return material;
		let made = copies.get(material);
		if (!made) copies.set(material, made = copyOf(material));
		// A color that changes (of text in 3D) reaches the copy.
		else if ("color" in material) made.color.copy(material.color as THREE.Color);
		return made;
	};
	root.traverse((object) => {
		if (!(object instanceof THREE.Mesh)) return;
		const own = made!.original.get(object) ?? object.material;
		if (!made!.original.has(object)) made!.original.set(object, own);
		// Toon light follows the surface: a mesh stored without normals gets them.
		if (state.shading === "toon" && !object.geometry.getAttribute("normal")) object.geometry.computeVertexNormals();
		object.material = Array.isArray(own) ? own.map(copy) : copy(own);
	});
}

/** Puts a model's own materials back and answers the flat- and toon-light copies made for it, to dispose with it. */
export function releaseShading(root: THREE.Object3D): THREE.Material[] {
	const made = prepared.get(root);
	if (!made) return [];
	ownMaterials(root);
	prepared.delete(root);
	return [...(made.flat?.byMaterial.values() ?? []), ...(made.toon?.byMaterial.values() ?? [])];
}
