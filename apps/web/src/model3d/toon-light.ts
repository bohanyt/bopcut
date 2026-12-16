// "Toon light" (cel shading) for 3D models: the light cut into a few bands, worked out in sRGB like flat
// light. With d = max(0, n·l) for the smooth normal n and the direction l to the light (lightX/Y/Z):
//   level = Σ smoothstep(k/steps ± soft/2, d) for k = 1 … steps − 1, lit = level / (steps − 1)
//   color = base × mix(shade, light color, lit) + highlight × spot × light color
// so the darkest band is the base color times `shade` and the brightest, in white light, the base color itself. `spot` is a
// hard-edged reflection of the light toward the camera. The outline is drawn separately (see outline).
import * as THREE from "three";
import type { ShadingLight } from "@/space3d/lights";
import type { Model3dState } from "./state";

export type ToonUniforms = {
	toonLightDir: { value: THREE.Vector3 };
	toonSteps: { value: number };
	toonHalfSoft: { value: number };
	toonShade: { value: THREE.Vector3 };
	toonHighlight: { value: number };
	toonLightColor: { value: THREE.Vector3 };
};

export function toonUniforms(): ToonUniforms {
	return {
		toonLightDir: { value: new THREE.Vector3() }, toonSteps: { value: 3 }, toonHalfSoft: { value: 0 },
		toonShade: { value: new THREE.Vector3(1, 1, 1) }, toonHighlight: { value: 0 },
		toonLightColor: { value: new THREE.Vector3(1, 1, 1) },
	};
}

/** Half the width of the soft edge between two bands, in n·l (never 0, so smoothstep stays defined). */
const halfSoft = (toon: Model3dState["toon"]) => Math.max(1e-4, (toon.softness * 0.5) / toon.steps);

export function setToonUniforms(uniforms: ToonUniforms, state: Model3dState, scene?: Pick<ShadingLight, "strength" | "ambient">): void {
	uniforms.toonLightDir.value.set(...state.light).normalize();
	uniforms.toonSteps.value = state.toon.steps;
	uniforms.toonHalfSoft.value = halfSoft(state.toon);
	uniforms.toonShade.value.set(...srgbOf(state.toon.shade));
	uniforms.toonHighlight.value = state.toon.highlight;
	uniforms.toonLightColor.value.set(...srgbOf(state.lightColor));
	if (!scene) return;
	// The dark side is as bright as the ambient light; a light weaker than the starting one leaves the lit side nearer to it.
	const { strength, ambient } = scene;
	const shade = uniforms.toonShade.value.multiply(new THREE.Vector3(...ambient));
	const lit = uniforms.toonLightColor.value.multiplyScalar(Math.max(1, strength));
	lit.copy(shade.clone().lerp(lit, Math.min(1, strength)));
	uniforms.toonHighlight.value *= Math.min(1, strength);
}

const smoothstep = (edge0: number, edge1: number, x: number) => {
	const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
	return t * t * (3 - 2 * t);
};

/**
 * The color toon light gives a point (sRGB 0..1 in and out), as the shader computes it: `normal` and
 * `light` point out of the surface and toward the light, `view` toward the camera.
 */
export function toonShade(
	base: readonly [number, number, number],
	normal: readonly [number, number, number],
	light: readonly [number, number, number],
	view: readonly [number, number, number],
	toon: Model3dState["toon"],
	lightColor = "#ffffff",
): [number, number, number] {
	const n = new THREE.Vector3(...normal).normalize();
	const l = new THREE.Vector3(...light).normalize();
	const d = Math.max(0, n.dot(l));
	const soft = halfSoft(toon);
	let level = 0;
	for (let k = 1; k < toon.steps; k++) level += smoothstep(k / toon.steps - soft, k / toon.steps + soft, d);
	const lit = level / Math.max(1, toon.steps - 1);
	const h = l.clone().add(new THREE.Vector3(...view).normalize()).normalize();
	const spot = smoothstep(0.5 - soft, 0.5 + soft, Math.max(0, n.dot(h)) ** 32);
	const shade = srgbOf(toon.shade);
	const bright = srgbOf(lightColor);
	return base.map((c, i) => Math.min(1, Math.max(0, c * (shade[i] + (bright[i] - shade[i]) * lit) + spot * toon.highlight * bright[i]))) as [number, number, number];
}

/** A hex color's sRGB values (0..1), without conversion to linear. */
function srgbOf(hex: string): [number, number, number] {
	const value = Number.parseInt(hex.slice(1), 16);
	return [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((c) => c / 255) as [number, number, number];
}

/** Injects toon light into a basic (unlit) material's shaders. Exported for the shader-source test. */
export function patchToonShader(shader: { vertexShader: string; fragmentShader: string; uniforms: Record<string, unknown> }, uniforms: ToonUniforms): void {
	Object.assign(shader.uniforms, uniforms);
	const need = (source: string, chunk: string) => {
		if (!source.includes(chunk)) throw new Error(`toon light: three.js shader has no ${chunk}`);
	};
	need(shader.vertexShader, "#include <common>");
	need(shader.vertexShader, "#include <begin_vertex>");
	need(shader.vertexShader, "#include <project_vertex>");
	need(shader.fragmentShader, "#include <common>");
	need(shader.fragmentShader, "#include <color_fragment>");
	// The basic material works out normals only for an environment map or skinning: the rest is added here.
	shader.vertexShader = shader.vertexShader
		.replace("#include <common>", "#include <common>\nvarying vec3 vToonNormal;\nvarying vec3 vToonView;")
		.replace("#include <begin_vertex>", `#if ! defined( USE_ENVMAP ) && ! defined( USE_SKINNING )
		#include <beginnormal_vertex>
		#include <morphnormal_vertex>
		#include <defaultnormal_vertex>
	#endif
	vToonNormal = transformedNormal;
	#include <begin_vertex>`)
		.replace("#include <project_vertex>", "#include <project_vertex>\n\tvToonView = - mvPosition.xyz;");
	shader.fragmentShader = shader.fragmentShader
		.replace("#include <common>", `#include <common>
varying vec3 vToonNormal;
varying vec3 vToonView;
uniform vec3 toonLightDir;
uniform float toonSteps;
uniform float toonHalfSoft;
uniform vec3 toonShade;
uniform float toonHighlight;
uniform vec3 toonLightColor;`)
		.replace("#include <color_fragment>", `#include <color_fragment>
	{
		vec3 toonN = normalize( vToonNormal );
		#ifdef DOUBLE_SIDED
			toonN *= gl_FrontFacing ? 1.0 : - 1.0;
		#endif
		vec3 toonL = normalize( ( viewMatrix * vec4( toonLightDir, 0.0 ) ).xyz );
		float toonD = max( 0.0, dot( toonN, toonL ) );
		float toonLevel = 0.0;
		for ( int k = 1; k < 5; k ++ ) {
			if ( float( k ) >= toonSteps ) break;
			float toonEdge = float( k ) / toonSteps;
			toonLevel += smoothstep( toonEdge - toonHalfSoft, toonEdge + toonHalfSoft, toonD );
		}
		float toonLit = toonLevel / max( 1.0, toonSteps - 1.0 );
		vec3 toonH = normalize( toonL + normalize( vToonView ) );
		float toonSpot = smoothstep( 0.5 - toonHalfSoft, 0.5 + toonHalfSoft, pow( max( 0.0, dot( toonN, toonH ) ), 32.0 ) );
		vec3 toonBase = sRGBTransferOETF( vec4( diffuseColor.rgb, 1.0 ) ).rgb;
		vec3 toonColor = clamp( toonBase * mix( toonShade, toonLightColor, toonLit ) + toonSpot * toonHighlight * toonLightColor, 0.0, 1.0 );
		diffuseColor.rgb = sRGBTransferEOTF( vec4( toonColor, 1.0 ) ).rgb;
	}`);
}

/**
 * An unlit copy of a material for toon light, keeping its color, texture, vertex colors, transparency and
 * sides. A mesh without normals gets them worked out first, as toon light follows the surface.
 */
export function toonCopy(source: THREE.Material, uniforms: ToonUniforms): THREE.MeshBasicMaterial {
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
	material.onBeforeCompile = (shader) => patchToonShader(shader, uniforms);
	material.customProgramCacheKey = () => "bopcut-toon-light";
	return material;
}
