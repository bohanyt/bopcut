// Wet and polished floors of a space. The space is drawn once more as it is seen in the floor, by a camera mirrored below
// it, and the floor's own material puts that picture where its gloss would show the surroundings: sharper the wetter it
// is. Each picture depends on its own moment only.

import * as THREE from "three";

/** How much a surface that is all wet mirrors seen from straight above (dry: 0.04). Seen flat, anything mirrors all. */
const SHINE_ABOVE = 0.16;
/** How far the mirror picture of a rough floor is spread, in parts of its height: up and down, and less to the sides, as on a real road. */
const SPREAD = 0.22;
const SIDEWAYS = 0.35;

/** `count` places spread evenly over a disc, the same ones every time: a frame looks the same whenever it is drawn. */
const placesIn = (count) =>
	Array.from({ length: count }, (_, i) => {
		const [far, angle] = [Math.sqrt((i + 0.5) / count), i * 2.399963229728653];
		return [Math.round(far * Math.cos(angle) * 1e4) / 1e4, Math.round(far * Math.sin(angle) * 1e4) / 1e4];
	});
const TAPS = placesIn(12);

const number = (value) => (Number.isInteger(value) ? `${value}.0` : String(value));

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
 * of the water the dry surface and the wet one are each lit whole and then mixed (`dry`, `MIXED`), so nothing there is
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
const BESIDES = [
	["USE_CLEARCOAT", "clearcoatSpecularDirect"],
	["USE_CLEARCOAT", "clearcoatSpecularIndirect"],
	["USE_SHEEN", "sheenSpecularDirect"],
	["USE_SHEEN", "sheenSpecularIndirect"],
];
const besides = (line) => BESIDES.map(([when, name]) => `#ifdef ${when}\n${line(name)}\n#endif`).join("\n");

/** At the edge of the water, the dry surface lit first (`lights` is the material's own lighting); then the surface as wet as it is said to be. */
const dry = (lights) => `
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
material.specularColor = mix( material.specularColor, vec3( ${number(SHINE_ABOVE)} ), wetGloss );
material.specularColorBlended = mix( material.specularColor, diffuseColor.rgb, metalnessFactor );`;

/** The mirror picture in place of the surroundings, as far as it has something there; where it has nothing, the surroundings stay. */
const MIRRORED = `
if ( wetGloss > 0.0 ) {
	vec4 wetSeen = wetMatrix * vec4( - vViewPosition, 1.0 );
	vec2 wetUv = wetSeen.xy / wetSeen.w;
	float wetSpread = ${number(SPREAD)} * material.roughness * material.roughness;
	float wetLod = log2( max( 1.0, wetSpread * wetSize.y * 0.5 ) );
	vec2 wetStep = wetSpread * vec2( ${number(SIDEWAYS)} * wetSize.y / wetSize.x, 1.0 );
	vec4 mirrored = vec4( 0.0 );
${TAPS.map(([x, y]) => `	mirrored += textureLod( wetMirror, wetUv + vec2( ${number(x)}, ${number(y)} ) * wetStep, wetLod );`).join("\n")}
	mirrored /= ${number(TAPS.length)};
	radiance = radiance * ( 1.0 - mirrored.a * wetGloss ) + mirrored.rgb * wetGloss;
}`;

const FIRST = "#include <lights_physical_fragment>";
const LAST = "#include <lights_fragment_end>";
const CHANGES = [
	["#include <common>", PARS],
	["#include <normal_fragment_maps>", SURFACE],
	[FIRST, SHINE],
	["#include <lights_fragment_maps>", MIRRORED],
	[LAST, MIXED],
];

/** What a wet material is told: its mirror picture, from where a point is before the camera to where it is in that and in the space; how wet it is, and where. */
export const wetUniforms = () => ({
	wetMirror: { value: null },
	wetMatrix: { value: new THREE.Matrix4() },
	wetWorld: { value: new THREE.Matrix4() },
	/** How wet, how much of it in puddles, and how large one is, in units. */
	wetHow: { value: new THREE.Vector4() },
	wetSize: { value: new THREE.Vector2(1, 1) },
	wetMask: { value: null },
	/** The middle of what the mask covers (x and z), and one over its width. */
	wetArea: { value: new THREE.Vector4(0, 0, 1, 0) },
});

/** Makes the shader of a standard material one of a wet surface, told how by `uniforms`. */
export function wetShader(shader, uniforms) {
	for (const [after] of CHANGES) if (!shader.fragmentShader.includes(after)) throw Error(`three.js has no ${after} any more`);
	// The lighting as the material has it by now (a building's own light is in it), for the dry side of an edge.
	const from = shader.fragmentShader.indexOf(FIRST);
	const lights = shader.fragmentShader.slice(from, shader.fragmentShader.indexOf(LAST, from) + LAST.length);
	for (const [after, add] of CHANGES) shader.fragmentShader = shader.fragmentShader.replace(after, () => `${after}\n${add}`);
	shader.fragmentShader = shader.fragmentShader.replace(FIRST, () => `${dry(lights)}\n${FIRST}`);
	Object.assign(shader.uniforms, uniforms);
}

const UP = new THREE.Vector3(0, 1, 0);

/**
 * The camera that sees the space as a flat floor at `height` mirrors it for `camera`, and (in `into`) where a point
 * before `camera` is in that picture. Nothing under the floor is in it. Null for a camera under the floor.
 */
function mirroredCamera(camera, height, into) {
	const from = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
	if (from.y <= height) return null;
	const turn = new THREE.Matrix4().extractRotation(camera.matrixWorld);
	const below = ({ x, y, z }) => new THREE.Vector3(x, 2 * height - y, z);
	const ahead = new THREE.Vector3(0, 0, -1).applyMatrix4(turn).add(from);
	const mirrored = new THREE.PerspectiveCamera();
	mirrored.position.copy(below(from));
	mirrored.up.set(0, 1, 0).applyMatrix4(turn).reflect(UP);
	mirrored.lookAt(below(ahead));
	[mirrored.near, mirrored.far] = [camera.near, camera.far];
	mirrored.updateMatrixWorld();
	mirrored.projectionMatrix.copy(camera.projectionMatrix);
	into.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(mirrored.projectionMatrix).multiply(mirrored.matrixWorldInverse).multiply(camera.matrixWorld);
	// The floor is the nearest it sees: what lies under it is cut off by a slanted near plane, as in three.js's Reflector.
	const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(UP, new THREE.Vector3(0, height, 0)).applyMatrix4(mirrored.matrixWorldInverse);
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

/** Mirror pictures of one moment. A wet surface beyond them shows the surroundings alone. */
const MOST = 2;
/** Surfaces this close in height, in units, share a mirror. */
const LEVEL = 0.005;
/** Mirror pictures and masks that are kept: those of the frame, and of another size. */
const KEEP = 4;

/** The oldest of a map go, down to `KEEP`. */
function thin(map) {
	for (const [key, value] of map) {
		if (map.size <= KEEP) break;
		map.delete(key);
		value.dispose();
	}
}

export class Wet {
	#targets = new Map();
	#masks = new Map();
	#twins = new WeakMap();
	#made = new Set();
	#nothing = null;

	/** A material the lights shine on, with a gloss of its own. The others, such as flat faces and cartoons, stay dry. */
	static canBe = (material) => material.isMeshStandardMaterial === true;

	/**
	 * The wet twin of a model's material for one wet part: two parts that share a material are each as wet as they are.
	 * It is as the material is at this moment, with what else changes its shader still in it.
	 */
	twin(material, part) {
		let ofPart = this.#twins.get(part);
		if (!ofPart) this.#twins.set(part, (ofPart = new WeakMap()));
		let twin = ofPart.get(material);
		if (twin) {
			// What a clip changed since, such as a texture, is in the twin as well.
			twin.material.copy(material);
			return twin;
		}
		twin = { material: material.clone(), uniforms: wetUniforms() };
		twin.material.onBeforeCompile = (shader, gl) => {
			material.onBeforeCompile(shader, gl);
			wetShader(shader, twin.uniforms);
		};
		twin.material.customProgramCacheKey = () => `${material.customProgramCacheKey()} space-wet`;
		ofPart.set(material, twin);
		this.#made.add(twin.material);
		material.addEventListener("dispose", () => {
			twin.material.dispose();
			this.#made.delete(twin.material);
		});
		return twin;
	}

	/**
	 * The mirror pictures for `surfaces`, each with its `height`, `amount`, `puddles`, `puddleSize`, `mask` and `area`, and
	 * the `uniforms` that are told of them. `draw(camera, own)` draws the space into the picture that is set, as light;
	 * `own` are the surfaces that show it, which are not in it.
	 */
	mirror(gl, camera, surfaces, { width, height }, draw) {
		const levels = [];
		for (const surface of surfaces) {
			const level = levels.find((one) => Math.abs(one.height - surface.height) <= LEVEL);
			if (level) level.own.push(surface);
			else if (levels.length < MOST) levels.push({ height: surface.height, own: [surface] });
		}
		const mirrors = levels.map(({ height: level, own }, nth) => ({ own, ...this.#mirror(gl, camera, level, nth, width, height, (seen) => draw(seen, own)) }));
		for (const surface of surfaces) {
			const mirror = mirrors.find(({ own }) => own.includes(surface));
			const { wetMirror, wetMatrix, wetWorld, wetHow, wetSize, wetMask, wetArea } = surface.uniforms;
			wetMirror.value = mirror?.target?.texture ?? this.#none();
			if (mirror) wetMatrix.value.copy(mirror.matrix);
			else wetMatrix.value.identity();
			wetWorld.value.copy(camera.matrixWorld);
			wetHow.value.set(surface.amount, surface.puddles, Math.max(1e-4, surface.puddleSize), 0);
			wetSize.value.set(mirror?.target?.width ?? 1, mirror?.target?.height ?? 1);
			wetMask.value = surface.mask ? this.#mask(surface.mask) : null;
			if (surface.area) wetArea.value.set(...surface.area, 0);
		}
	}

	/** Half as large as the frame, which the blur of all but a perfect mirror hides, with light brighter than white kept. */
	#mirror(gl, camera, height, nth, wide, high, draw) {
		const matrix = new THREE.Matrix4();
		const seen = mirroredCamera(camera, height, matrix);
		if (!seen) return { matrix, target: null };
		const [across, down] = [wide, high].map((side) => Math.max(1, Math.ceil(side / 2)));
		const key = `${across}x${down}:${nth}`;
		const target = this.#targets.get(key) ?? new THREE.WebGLRenderTarget(across, down, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
		this.#targets.delete(key);
		this.#targets.set(key, target);
		thin(this.#targets);
		gl.setRenderTarget(target);
		try {
			draw(seen);
		} finally {
			gl.setRenderTarget(null);
		}
		return { matrix, target };
	}

	#none() {
		if (!this.#nothing) {
			this.#nothing = new THREE.DataTexture(new Uint8Array(4), 1, 1);
			this.#nothing.needsUpdate = true;
		}
		return this.#nothing;
	}

	/** A picture of where it is wet (white is) as a texture. `picture`: `{ data, width, height }`, kept as long as it is the same one. */
	#mask(picture) {
		let mask = this.#masks.get(picture);
		this.#masks.delete(picture);
		if (!mask) {
			mask = new THREE.DataTexture(new Uint8Array(picture.data.buffer, picture.data.byteOffset, picture.data.length), picture.width, picture.height);
			mask.minFilter = mask.magFilter = THREE.LinearFilter;
			mask.needsUpdate = true;
		}
		this.#masks.set(picture, mask);
		thin(this.#masks);
		return mask;
	}

	close() {
		for (const each of [...this.#targets.values(), ...this.#masks.values(), ...this.#made]) each.dispose();
		this.#nothing?.dispose();
	}
}
