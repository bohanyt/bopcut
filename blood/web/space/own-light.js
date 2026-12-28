// Light that a file brings along. A building can have its light worked out once for all its blocks: what of the even
// light reaches each corner (`_around`), what its lamps give (`_lamps`), what the main light gives back (`_key`). What
// moves in such a place takes the light of the air where it is, from `bakedAir` in the extras of the file. And the lamps
// of files: ten files saved from one scene bring the same sun ten times, and it lights the space once.

import * as THREE from "three";
import { put } from "./shading.js";

const HEAD = "#include <lights_fragment_begin>";
const EVEN = "vec3 irradiance = getAmbientLightIrradiance( ambientLightColor );";
const KEY = `
	#if NUM_DIR_LIGHTS > 0
		vec3 keyLight = directionalLights[ 0 ].color;
	#else
		vec3 keyLight = vec3( 0.0 );
	#endif`;
/** three.js's own lights with another even light while `on` says so. */
const lit = (on, irradiance) => put(THREE.ShaderChunk.lights_fragment_begin, EVEN, `${KEY}\n\tvec3 irradiance = ${on} > 0.5 ? ${irradiance} : getAmbientLightIrradiance( ambientLightColor );`);

function patch(material, name, change) {
	const before = material.onBeforeCompile;
	const key = material.customProgramCacheKey.bind(material);
	material.onBeforeCompile = (shader, gl) => {
		before.call(material, shader, gl);
		change(shader);
	};
	material.customProgramCacheKey = () => `${key()} ${name}`;
	material.needsUpdate = true;
}

/** 1 while a space with such a place is drawn: its files stand in others too. */
const inPlace = { value: 0 };
/** What stands in the place, as balls that keep the light from the floor under them: a place and how large. */
const MOST_BALLS = 40;
const balls = { value: Array.from({ length: MOST_BALLS }, () => new THREE.Vector4()) };
const ballCount = { value: 0 };
const OPEN = `
uniform float inPlace;
uniform vec4 nearBalls[ ${MOST_BALLS} ];
uniform int nearCount;
varying vec3 vStands;
float openAt( const in vec3 n ) {
	float open = 1.0;
	for ( int i = 0; i < nearCount; i ++ ) {
		vec3 way = nearBalls[ i ].xyz - vStands;
		float far = max( length( way ), nearBalls[ i ].w );
		float part = nearBalls[ i ].w / far;
		open *= 1.0 - clamp( dot( n, way ) / far * 0.75 + 0.25, 0.0, 1.0 ) * part * part;
	}
	return open;
}`;

const placed = new WeakSet();
/** Has a material of the place take the light its corners bring. */
function takePlace(material) {
	if (placed.has(material)) return;
	placed.add(material);
	patch(material, "placed", (shader) => {
		Object.assign(shader.uniforms, { inPlace, nearBalls: balls, nearCount: ballCount });
		shader.vertexShader = put(shader.vertexShader, "#include <common>", "#include <common>\nattribute vec4 _around;\nattribute vec4 _lamps;\nattribute vec4 _key;\nvarying vec3 vAround;\nvarying vec3 vLamps;\nvarying vec3 vKey;\nvarying vec3 vStands;");
		shader.vertexShader = put(shader.vertexShader, "#include <begin_vertex>", "#include <begin_vertex>\n\tvAround = _around.rgb * _around.rgb;\n\tvLamps = _lamps.rgb * _lamps.rgb * 12.0;\n\tvKey = _key.rgb * _key.rgb;\n\tvStands = ( modelMatrix * vec4( position, 1.0 ) ).xyz;");
		shader.fragmentShader = put(shader.fragmentShader, "#include <common>", `#include <common>\nvarying vec3 vAround;\nvarying vec3 vLamps;\nvarying vec3 vKey;${OPEN}`);
		shader.fragmentShader = put(shader.fragmentShader, HEAD, `float openHere = openAt( inverseTransformDirection( normal, viewMatrix ) );\n${lit("inPlace", "openHere * ( ambientLightColor * vAround + vLamps + keyLight * vKey )")}`);
	});
}

/** How a material was compiled before it took the light of the air. */
const plain = new WeakMap();
const twins = new WeakMap();
/** Another one of a material, for the `nth` other model with it: a material has one light, and they stand apart. */
function twinOf(material, nth) {
	if (!twins.has(material)) twins.set(material, []);
	const all = twins.get(material);
	// As the material is by now.
	if (all[nth]) return all[nth].copy(material);
	const twin = (all[nth] = material.clone());
	const { onBeforeCompile, customProgramCacheKey } = plain.get(material) ?? material;
	Object.assign(twin, { onBeforeCompile, customProgramCacheKey });
	material.addEventListener("dispose", () => twin.dispose());
	return twin;
}

const airs = new WeakMap();
/** Has a material take the light of the air: `sides` has what comes from around, from lamps and from the main light, for six ways each. */
function takeAir(material, sides) {
	let uniforms = airs.get(material);
	if (!uniforms) {
		uniforms = { inAir: { value: 1 }, airAround: { value: sides[0] }, airLamps: { value: sides[1] }, airKey: { value: sides[2] } };
		airs.set(material, uniforms);
		plain.set(material, { onBeforeCompile: material.onBeforeCompile, customProgramCacheKey: material.customProgramCacheKey.bind(material) });
		const own = uniforms;
		patch(material, "air", (shader) => {
			Object.assign(shader.uniforms, own);
			shader.fragmentShader = put(
				shader.fragmentShader,
				"#include <common>",
				`#include <common>
uniform float inAir;
uniform vec3 airAround[ 6 ];
uniform vec3 airLamps[ 6 ];
uniform vec3 airKey[ 6 ];
vec3 fromAir( const in vec3 air[ 6 ], const in vec3 n ) {
	vec3 much = n * n;
	return much.x * ( n.x > 0.0 ? air[ 0 ] : air[ 1 ] ) + much.y * ( n.y > 0.0 ? air[ 2 ] : air[ 3 ] ) + much.z * ( n.z > 0.0 ? air[ 4 ] : air[ 5 ] );
}`,
			);
			shader.fragmentShader = put(shader.fragmentShader, HEAD, `vec3 airWay = inverseTransformDirection( normal, viewMatrix );\n${lit("inAir", "ambientLightColor * fromAir( airAround, airWay ) + fromAir( airLamps, airWay ) + keyLight * fromAir( airKey, airWay )")}`);
		});
	}
	uniforms.inAir.value = 1;
	[uniforms.airAround.value, uniforms.airLamps.value, uniforms.airKey.value] = sides;
	return uniforms.inAir;
}

/** The light of the air at a place, from its six sides: between those of the eight places around it that are free. */
function airAt({ from, many, light }, place) {
	const at = [place.x, place.y, place.z].map((each, i) => Math.min(many[i] - 1.001, Math.max(0, each - from[i])));
	const low = at.map(Math.floor);
	const sum = new Array(54).fill(0);
	let whole = 0;
	for (let i = 0; i < 8; i++) {
		const part = [i & 1, (i >> 1) & 1, i >> 2];
		const found = light[((low[1] + part[1]) * many[2] + low[2] + part[2]) * many[0] + low[0] + part[0]];
		if (!found) continue;
		const much = part.reduce((all, one, c) => all * (one ? at[c] - low[c] : 1 - at[c] + low[c]), 1) + 1e-4;
		whole += much;
		for (let k = 0; k < 54; k++) sum[k] += found[k] * much;
	}
	return whole ? [0, 1, 2].map((what) => [0, 1, 2, 3, 4, 5].map((side) => new THREE.Vector3(...[0, 1, 2].map((c) => sum[side * 9 + what * 3 + c] / whole)))) : null;
}

/** Balls about as large as what stands there: along its bones, and along each part that has none. */
function shadesOf(meshes, high) {
	const found = [];
	const add = (at, size) => {
		if (found.every(([x, y, z, other]) => Math.hypot(at.x - x, at.y - y, at.z - z) > Math.max(size, other))) found.push([at.x, at.y, at.z, size]);
	};
	for (const mesh of meshes) {
		if (!mesh.isMesh) continue;
		if (mesh.isSkinnedMesh) {
			for (const bone of mesh.skeleton.bones) add(new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld), high * 0.085);
			continue;
		}
		const box = mesh.geometry.boundingBox;
		if (!box || box.isEmpty()) continue;
		const size = box.getSize(new THREE.Vector3());
		const middle = box.getCenter(new THREE.Vector3());
		const scale = mesh.matrixWorld.getMaxScaleOnAxis();
		const [thin, , long] = [size.x, size.y, size.z].sort((a, b) => a - b);
		if (thin * scale < high * 0.05) continue;
		const axis = ["x", "y", "z"].find((each) => size[each] === long);
		const many = Math.min(4, Math.max(1, Math.round(long / thin)));
		for (let i = 0; i < many; i++) {
			const at = middle.clone();
			at[axis] += long * ((i + 0.5) / many - 0.5);
			add(at.applyMatrix4(mesh.matrixWorld), (thin * scale) / 2);
		}
	}
	return found;
}

const isPlace = (mesh) => mesh.isMesh && mesh.geometry.hasAttribute("_around");
const materialsOf = ({ material }) => [material].flat().filter((each) => each?.isMeshStandardMaterial);

/**
 * Lights a space by the light that a building in it brings. `models` are the meshes of each model, matrices up to date;
 * `ballsOf(mesh)` says what one is within. Answers what puts them back, or null when no building brings light: then its
 * lamps have to be lit, which else are in that light.
 */
export function lightByPlace(models, ballsOf) {
	let air = null;
	for (const mesh of models.flat()) {
		if (!isPlace(mesh)) continue;
		for (const material of materialsOf(mesh)) takePlace(material);
		for (let part = mesh; part && !air; part = part.parent) if (part.userData.bakedAir) air = { light: part.userData.bakedAir, stands: part.parent };
	}
	if (!air) return null;
	const on = [inPlace];
	const back = [];
	const shades = [];
	const used = new Map();
	inPlace.value = 1;
	for (const meshes of models) {
		if (meshes.some(isPlace)) continue;
		const all = meshes.flatMap(ballsOf).map(({ center }) => center);
		if (!all.length) continue;
		const box = new THREE.Box3().setFromPoints(all);
		// The sky is no thing in the room.
		if (box.getSize(new THREE.Vector3()).length() > 8) continue;
		const at = all.reduce((sum, each) => sum.add(each), new THREE.Vector3()).divideScalar(all.length);
		shades.push(...shadesOf(meshes, box.max.y - box.min.y));
		const sides = airAt(air.light, air.stands.worldToLocal(at));
		if (!sides) continue;
		// The same model in two clips: the later one gets materials of its own for this picture.
		const nth = new Map();
		for (const mesh of meshes) {
			for (const material of materialsOf(mesh))
				if (!nth.has(material)) {
					nth.set(material, used.get(material) ?? 0);
					used.set(material, nth.get(material) + 1);
				}
			const own = mesh.material;
			const asIs = (material) => (nth.get(material) ? twinOf(material, nth.get(material) - 1) : material);
			mesh.material = Array.isArray(own) ? own.map(asIs) : asIs(own);
			back.push(() => (mesh.material = own));
			for (const material of materialsOf(mesh)) on.push(takeAir(material, sides));
		}
	}
	// Of too many, some of each: nobody stands without a shade.
	const step = Math.max(1, shades.length / MOST_BALLS);
	ballCount.value = 0;
	for (let i = 0; i < shades.length && ballCount.value < MOST_BALLS; i += step) balls.value[ballCount.value++].set(...shades[Math.floor(i)]);
	return () => {
		for (const each of on) each.value = 0;
		for (const each of back) each();
	};
}

/** Strengths, cones and places, in units, this near are the same: files round them. */
const NEAR = 0.01;
const SAME_WAY = Math.cos(THREE.MathUtils.degToRad(1));
const near = (a, b) => Math.abs(a - b) <= NEAR * Math.max(1, Math.abs(a), Math.abs(b));
const sameWay = (a, b) => (a && b ? a.dot(b) >= SAME_WAY : a === b);

function lampOf({ light, clip, node }) {
	const at = new THREE.Vector3().setFromMatrixPosition(light.matrixWorld);
	if (!light.isDirectionalLight && !light.isSpotLight) return { light, clip, at, shines: null, inFile: null };
	const shines = new THREE.Vector3().setFromMatrixPosition(light.target.matrixWorld).sub(at).normalize();
	// Where the clip stands and its own turn are above the file's node or on it: taken off again.
	const turned = node.object.getWorldQuaternion(new THREE.Quaternion()).invert();
	return { light, clip, at, shines, inFile: shines.clone().applyQuaternion(turned).applyQuaternion(node.quaternion) };
}

/** Whether the lamps of two files are one: a sun by the way it shines, however its clip is turned; another by its place. */
function isSame(a, b) {
	const [one, two] = [a.light, b.light];
	if (one.type !== two.type || !near(one.intensity, two.intensity)) return false;
	if (["r", "g", "b"].some((part) => !near(one.color[part], two.color[part]))) return false;
	if (one.isAmbientLight) return true;
	if (one.isDirectionalLight) return sameWay(a.inFile, b.inFile) || sameWay(a.shines, b.shines);
	if (a.at.distanceTo(b.at) > NEAR) return false;
	if (one.isPointLight) return near(one.distance, two.distance);
	return one.isSpotLight === true && sameWay(a.shines, b.shines) && near(one.distance, two.distance) && near(one.angle, two.angle) && near(one.penumbra, two.penumbra);
}

/** How far a clip has turned its lamp away from the way it shines in the file. */
const straightness = ({ shines, inFile }) => (shines && inFile ? shines.dot(inFile) : 1);

/**
 * Has the lamps of files light the space: `{ light, clip, node }`, matrices up to date. Of one that several clips bring
 * the one that is turned least counts; two equal lamps in one file are two. Answers what puts them back.
 */
export function lightWithFiles(lamps) {
	const groups = [];
	for (const lamp of lamps.map(lampOf)) {
		const group = groups.find((each) => isSame(each[0], lamp) && each.every(({ clip }) => clip !== lamp.clip));
		if (group) group.push(lamp);
		else groups.push([lamp]);
	}
	for (const group of groups) {
		const counts = group.reduce((best, lamp) => (straightness(lamp) > straightness(best) + 1e-6 ? lamp : best));
		// Every drawing of the picture has all the lights, whatever part of the space it draws.
		for (const lamp of group) {
			if (lamp === counts) lamp.light.layers.enableAll();
			else lamp.light.layers.disableAll();
		}
	}
	return () => {
		for (const { light } of lamps) light.layers.set(0);
	};
}
