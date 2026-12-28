// Wet and polished floors of a 3D scene (SceneWet in space3d/lights.ts): the scene is drawn once more as it is seen
// in the floor, from a camera mirrored below it, and the floor's own material puts that picture where its gloss
// would show the surroundings, sharper the wetter it is. Each frame is drawn from nothing but its own moment.
import * as THREE from "three";
import type { SceneWet } from "@/space3d/lights";
import { type Tap, wetTaps } from "./wet";

/** What a wet material is told for a picture: where the mirror picture is, and how wet it is. */
export type WetUniforms = {
	wetMirror: { value: THREE.Texture | null };
	/** From where a point is before the camera to where it is in the mirror picture, and to where it is in the scene. */
	wetMatrix: { value: THREE.Matrix4 };
	wetWorld: { value: THREE.Matrix4 };
	/** How wet, how much of it in puddles, how large a puddle is (in the 3D code's units). */
	wetHow: { value: THREE.Vector4 };
	wetSize: { value: THREE.Vector2 };
	wetMask: { value: THREE.Texture | null };
	/** The middle of what the mask covers (x and z), and one over its width. */
	wetArea: { value: THREE.Vector4 };
};

export const wetUniforms = (): WetUniforms => ({
	wetMirror: { value: null }, wetMatrix: { value: new THREE.Matrix4() }, wetWorld: { value: new THREE.Matrix4() },
	wetHow: { value: new THREE.Vector4() }, wetSize: { value: new THREE.Vector2(1, 1) }, wetMask: { value: null }, wetArea: { value: new THREE.Vector4(0, 0, 1, 0) },
});

/** How much a surface that is all wet mirrors seen from straight above (dry: 0.04); seen flat, anything mirrors all. */
const WET_SHINE = 0.16;
/** How far the mirror picture of a rough floor is spread, in parts of the picture's height: up and down, and less to the sides, as on a real road. */
const WET_SPREAD = 0.22;
const WET_SIDEWAYS = 0.35;
const TAPS: readonly Tap[] = wetTaps(12);

const number = (value: number) => (Number.isInteger(value) ? `${value}.0` : String(value));

const PARS = `
uniform sampler2D wetMirror;
uniform mat4 wetMatrix;
uniform mat4 wetWorld;
uniform vec4 wetHow;
uniform vec2 wetSize;
#ifdef WET_MASK
	uniform sampler2D wetMask;
	uniform vec4 wetArea;
#endif
float wetEdge = 0.0;
float wetGloss = 0.0;
float wetHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * 0.1031 );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}
float wetNoise( vec2 p ) {
	vec2 i = floor( p ), f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( wetHash( i ), wetHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( wetHash( i + vec2( 0.0, 1.0 ) ), wetHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}`;

/**
 * How much of this point is under water (`wetEdge`): all of the surface, or its puddles, where it lies flat. At the edge
 * of the water the dry surface and the wet one are each lit whole and then mixed (`DRY`, `MIXED`), so nothing there is
 * lighter than both. A surface whose gloss went from dry to wet instead would be half rough along the edge, and a half
 * rough surface spreads a lamp's glint wide: a bright line around every puddle.
 */
const SURFACE = `
{
	vec3 wetAt = ( wetWorld * vec4( - vViewPosition, 1.0 ) ).xyz;
	float wetCover = 1.0;
	if ( wetHow.y > 0.0 ) {
		vec2 q = wetAt.xz / wetHow.z;
		float puddle = wetNoise( q ) * 0.6 + wetNoise( q * 2.3 + 7.1 ) * 0.3 + wetNoise( q * 5.1 + 3.7 ) * 0.1;
		wetCover = mix( 1.0, smoothstep( 0.5, 0.62, puddle ), wetHow.y );
	}
	#ifdef WET_MASK
		wetCover *= texture2D( wetMask, ( wetAt.xz - wetArea.xy ) * wetArea.z + 0.5 ).r;
	#endif
	vec3 wetUp = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
	wetCover *= smoothstep( 0.6, 0.9, dot( nonPerturbedNormal, wetUp ) );
	wetEdge = wetHow.x > 0.0 ? wetCover : 0.0;
}`;

const NO_LIGHT = "ReflectedLight( vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ) )";
/** What the lights add besides `reflectedLight`, on materials that have a coat or a sheen. */
const BESIDES = [["USE_CLEARCOAT", "clearcoatSpecularDirect"], ["USE_CLEARCOAT", "clearcoatSpecularIndirect"], ["USE_SHEEN", "sheenSpecularDirect"], ["USE_SHEEN", "sheenSpecularIndirect"]] as const;
const besides = (line: (name: string) => string) => BESIDES.map(([when, name]) => `#ifdef ${when}\n${line(name)}\n#endif`).join("\n");

/** At the edge of the water, the dry surface lit first (`lights` is the material's own lighting); then the surface as wet as the scene has it. */
const DRY = (lights: string) => `
bool wetBand = wetEdge > 0.0 && wetEdge < 1.0;
ReflectedLight wetDry = ${NO_LIGHT};
${besides((name) => `vec3 wetDry_${name} = vec3( 0.0 );`)}
if ( wetBand ) {
	ReflectedLight wetBefore = reflectedLight;
	{
${lights}
	}
	wetDry = reflectedLight;
	reflectedLight = wetBefore;
${besides((name) => `	wetDry_${name} = ${name};\n	${name} = vec3( 0.0 );`)}
}
if ( wetEdge > 0.0 ) {
	wetGloss = wetHow.x;
	roughnessFactor = mix( roughnessFactor, 0.03, wetGloss );
	diffuseColor.rgb *= mix( 1.0, 0.6, wetGloss );
	normal = normalize( mix( normal, nonPerturbedNormal, wetGloss ) );
}`;

const MIXED = `
if ( wetBand ) {
${["directDiffuse", "directSpecular", "indirectDiffuse", "indirectSpecular"].map((part) => `	reflectedLight.${part} = mix( wetDry.${part}, reflectedLight.${part}, wetEdge );`).join("\n")}
${besides((name) => `	${name} = mix( wetDry_${name}, ${name}, wetEdge );`)}
}`;

const SHINE = `
material.specularColor = mix( material.specularColor, vec3( ${number(WET_SHINE)} ), wetGloss );
material.specularColorBlended = mix( material.specularColor, diffuseColor.rgb, metalnessFactor );`;

/** The mirror picture in place of the surroundings, as far as it has something there; where it has nothing, the surroundings stay. */
const MIRRORED = `
if ( wetGloss > 0.0 ) {
	vec4 wetSeen = wetMatrix * vec4( - vViewPosition, 1.0 );
	vec2 wetUv = wetSeen.xy / wetSeen.w;
	float wetSpread = ${number(WET_SPREAD)} * material.roughness * material.roughness;
	float wetLod = log2( max( 1.0, wetSpread * wetSize.y * 0.5 ) );
	vec2 wetStep = wetSpread * vec2( ${number(WET_SIDEWAYS)} * wetSize.y / wetSize.x, 1.0 );
	vec4 mirrored = vec4( 0.0 );
${TAPS.map(([x, y]) => `	mirrored += textureLod( wetMirror, wetUv + vec2( ${number(x)}, ${number(y)} ) * wetStep, wetLod );`).join("\n")}
	mirrored /= ${number(TAPS.length)};
	radiance = radiance * ( 1.0 - mirrored.a * wetGloss ) + mirrored.rgb * wetGloss;
}`;

const FIRST = "#include <lights_physical_fragment>", LAST = "#include <lights_fragment_end>";
const CHANGES: readonly (readonly [after: string, add: string])[] = [
	["#include <common>", PARS], ["#include <normal_fragment_maps>", SURFACE], [FIRST, SHINE], ["#include <lights_fragment_maps>", MIRRORED], [LAST, MIXED],
];

/** Makes the shader of a standard material one of a wet surface, told how by `uniforms`. */
export function wetShader(shader: { fragmentShader: string; uniforms: Record<string, THREE.IUniform> }, uniforms: WetUniforms): void {
	for (const [after] of CHANGES) if (!shader.fragmentShader.includes(after)) throw new Error(`wet floor: three.js shader has no ${after}`);
	// The lighting as the material has it by now (a building's own light is in it), for the dry side of an edge.
	const from = shader.fragmentShader.indexOf(FIRST), lights = shader.fragmentShader.slice(from, shader.fragmentShader.indexOf(LAST, from) + LAST.length);
	for (const [after, add] of CHANGES) shader.fragmentShader = shader.fragmentShader.replace(after, () => `${after}\n${add}`);
	shader.fragmentShader = shader.fragmentShader.replace(FIRST, () => `${DRY(lights)}\n${FIRST}`);
	Object.assign(shader.uniforms, uniforms);
}

/** Sets how wet a material is; a size of a puddle in the 3D code's units. */
export function setWet(uniforms: WetUniforms, { amount, puddles, puddleSize }: SceneWet): void {
	uniforms.wetHow.value.set(amount, puddles, Math.max(1e-4, puddleSize), 0);
}

type Wet = { material: THREE.MeshStandardMaterial; uniforms: WetUniforms };
const copies = new WeakMap<object, WeakMap<THREE.Material, Wet>>();
const made = new Set<THREE.Material>();

/** Whether a material can be wet: one that the lights shine on, with gloss of its own. */
export const canBeWet = (material: THREE.Material): material is THREE.MeshStandardMaterial => material instanceof THREE.MeshStandardMaterial;

/**
 * The wet twin of a model's material for one wet part (`part`: two parts that share a material are each as wet as
 * they are, and mirror at their own height): as the material is at this moment, with what else changes its shader
 * (the light of a building, its own look) still in it.
 */
export function wetCopy(material: THREE.MeshStandardMaterial, part: object): Wet {
	let ofPart = copies.get(part);
	if (!ofPart) copies.set(part, ofPart = new WeakMap());
	let wet = ofPart.get(material);
	if (!wet) {
		const twin = material.clone(), uniforms = wetUniforms();
		twin.onBeforeCompile = (shader, gl) => {
			material.onBeforeCompile(shader, gl);
			wetShader(shader, uniforms);
		};
		twin.customProgramCacheKey = () => `${material.customProgramCacheKey()} bopcut-wet`;
		ofPart.set(material, wet = { material: twin, uniforms });
		made.add(twin);
		material.addEventListener("dispose", () => {
			twin.dispose();
			made.delete(twin);
		});
		return wet;
	}
	// What a clip changed since (a color, a texture, how see-through it is) is in the twin as well.
	wet.material.copy(material);
	made.add(wet.material);
	return wet;
}

const mirrored = new THREE.PerspectiveCamera();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * The camera that sees the scene as a flat floor at `height` mirrors it for `camera`, and (in `into`) where a point
 * before `camera` is in that picture. Nothing under the floor is in its picture. Null for a camera under the floor.
 */
export function mirrorCamera(camera: THREE.PerspectiveCamera, height: number, into: THREE.Matrix4): THREE.PerspectiveCamera | null {
	const on = new THREE.Vector3(0, height, 0);
	const from = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
	if (from.y <= height) return null;
	const turn = new THREE.Matrix4().extractRotation(camera.matrixWorld);
	const below = (point: THREE.Vector3) => new THREE.Vector3(point.x, 2 * height - point.y, point.z);
	const ahead = new THREE.Vector3(0, 0, -1).applyMatrix4(turn).add(from);
	mirrored.position.copy(below(from));
	mirrored.up.set(0, 1, 0).applyMatrix4(turn).reflect(UP);
	mirrored.lookAt(below(ahead));
	mirrored.near = camera.near;
	mirrored.far = camera.far;
	mirrored.updateMatrixWorld();
	mirrored.projectionMatrix.copy(camera.projectionMatrix);
	into.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(mirrored.projectionMatrix).multiply(mirrored.matrixWorldInverse).multiply(camera.matrixWorld);
	// The floor is the nearest it sees: what lies under it is cut off (an oblique near plane).
	const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(UP, on).applyMatrix4(mirrored.matrixWorldInverse);
	const cut = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
	const { elements } = mirrored.projectionMatrix;
	const corner = new THREE.Vector4((Math.sign(cut.x) + elements[8]) / elements[0], (Math.sign(cut.y) + elements[9]) / elements[5], -1, (1 + elements[10]) / elements[14]);
	cut.multiplyScalar(2 / cut.dot(corner));
	elements[2] = cut.x;
	elements[6] = cut.y;
	elements[10] = cut.z + 1 - 0.003;
	elements[14] = cut.w;
	mirrored.projectionMatrixInverse.copy(mirrored.projectionMatrix).invert();
	return mirrored;
}

/** Mirror pictures kept: a scene has at most `MOST_MIRRORS`, and the preview and an export take turns. */
export const MOST_MIRRORS = 2;
const KEPT = 4;
const targets = new Map<string, THREE.WebGLRenderTarget>();
let nothing: THREE.DataTexture | undefined;

/**
 * The `nth` mirror picture of a frame `width` by `height`: half as large, which the blur of all but a perfect mirror
 * hides, with light brighter than white kept (a lamp in a puddle glows as the lamp does).
 */
export function mirrorTarget(width: number, height: number, nth: number): THREE.WebGLRenderTarget {
	const [across, down] = [Math.max(1, Math.ceil(width / 2)), Math.max(1, Math.ceil(height / 2))];
	const key = `${across}x${down}:${nth}`;
	let target = targets.get(key);
	targets.delete(key);
	target ??= new THREE.WebGLRenderTarget(across, down, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true });
	targets.set(key, target);
	for (const [oldest, unused] of targets) {
		if (targets.size <= KEPT) break;
		targets.delete(oldest);
		unused.dispose();
	}
	return target;
}

/** A mirror picture with nothing in it: for a wet surface beyond the few floors that get one, which then shows the surroundings. */
export function noMirror(): THREE.Texture {
	if (!nothing) {
		nothing = new THREE.DataTexture(new Uint8Array(4), 1, 1);
		nothing.needsUpdate = true;
	}
	return nothing;
}

const masks = new Map<object, THREE.DataTexture>();

/** A picture of where a ground is wet (white is), as a texture; `rgba` is its pixels, kept as long as the picture is. */
export function maskTexture({ width, height, rgba }: { width: number; height: number; rgba: Uint8Array | Uint8ClampedArray }): THREE.Texture {
	let mask = masks.get(rgba);
	if (!mask) {
		mask = new THREE.DataTexture(new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.length), width, height, THREE.RGBAFormat, THREE.UnsignedByteType, THREE.UVMapping, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, THREE.LinearFilter, THREE.LinearFilter);
		mask.needsUpdate = true;
		masks.set(rgba, mask);
		for (const [oldest, unused] of masks) {
			if (masks.size <= KEPT) break;
			masks.delete(oldest);
			unused.dispose();
		}
	}
	return mask;
}

/** Lets go of the mirror pictures and the wet twins (for a closed project or new graphics). */
export function releaseMirror(): void {
	for (const target of targets.values()) target.dispose();
	targets.clear();
	for (const mask of masks.values()) mask.dispose();
	masks.clear();
	nothing?.dispose();
	nothing = undefined;
	for (const twin of made) twin.dispose();
	made.clear();
}

/** How many wet twins hold something on the graphics card. */
export const wetCopies = (): number => made.size;
