// Light that a building brings along, worked out once for all its blocks (minecraft/bake.ts): what of the even light
// around reaches each corner, what its lamps give, and what the key light gives back. Things that move in such a place
// take the light of the air where they are.
import * as THREE from "three";

type Air = { from: number[]; many: number[]; light: (number[] | null)[] };
const HEAD = "#include <lights_fragment_begin>", EVEN = "vec3 irradiance = getAmbientLightIrradiance( ambientLightColor );";
const KEY = `
	#if NUM_DIR_LIGHTS > 0
		vec3 keyLight = directionalLights[ 0 ].color;
	#else
		vec3 keyLight = vec3( 0.0 );
	#endif`;

function patch(material: THREE.Material, name: string, change: (shader: THREE.WebGLProgramParametersWithUniforms) => void): void {
	const before = material.onBeforeCompile, key = material.customProgramCacheKey.bind(material);
	material.onBeforeCompile = (shader, gl) => { before.call(material, shader, gl); change(shader); };
	material.customProgramCacheKey = () => `${key()} ${name}`;
	material.needsUpdate = true;
}
/** 1 while a scene with such a place is drawn. A model keeps its material, and stands in other scenes too. */
const inPlace = { value: 0 };
const lit = (on: string, irradiance: string) => {
	if (!THREE.ShaderChunk.lights_fragment_begin.includes(EVEN)) throw new Error("baked light: three.js shader has no even light");
	return THREE.ShaderChunk.lights_fragment_begin.replace(EVEN, `${KEY}\n\tvec3 irradiance = ${on} > 0.5 ? ${irradiance} : getAmbientLightIrradiance( ambientLightColor );`);
};

/** What stands in the building as balls, which keep the light around from the floor under them: a place, and how large. */
const MOST_BALLS = 40;
const balls = { value: Array.from({ length: MOST_BALLS }, () => new THREE.Vector4()) }, ballCount = { value: 0 };
const NEARBY = `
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
const done = new WeakSet<THREE.Material>();
function takeBaked(material: THREE.Material): void {
	if (done.has(material)) return;
	done.add(material);
	patch(material, "baked", (shader) => {
		Object.assign(shader.uniforms, { inPlace, nearBalls: balls, nearCount: ballCount });
		shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nattribute vec4 _around;\nattribute vec4 _lamps;\nattribute vec4 _key;\nvarying vec3 vAround;\nvarying vec3 vLamps;\nvarying vec3 vKey;\nvarying vec3 vStands;")
			.replace("#include <begin_vertex>", "#include <begin_vertex>\n\tvAround = _around.rgb * _around.rgb;\n\tvLamps = _lamps.rgb * _lamps.rgb * 12.0;\n\tvKey = _key.rgb * _key.rgb;\n\tvStands = ( modelMatrix * vec4( position, 1.0 ) ).xyz;");
		shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>\nvarying vec3 vAround;\nvarying vec3 vLamps;\nvarying vec3 vKey;${NEARBY}`).replace(HEAD, `float openHere = openAt( inverseTransformDirection( normal, viewMatrix ) );\n${lit("inPlace", "openHere * ( ambientLightColor * vAround + vLamps + keyLight * vKey )")}`);
	});
}

/** What a material compiled with before it took the light of the air. */
const plain = new WeakMap<THREE.Material, Pick<THREE.Material, "onBeforeCompile" | "customProgramCacheKey">>();
const twins = new WeakMap<THREE.Material, THREE.Material[]>();
/** A second of a material, for the `nth` other model with it: a material has one light, and they stand in different places. */
function twinOf(material: THREE.Material, nth: number): THREE.Material {
	const all = twins.get(material) ?? [];
	twins.set(material, all);
	if (!all[nth]) {
		const twin = all[nth] = material.clone(), { onBeforeCompile, customProgramCacheKey } = plain.get(material) ?? material;
		twin.onBeforeCompile = onBeforeCompile;
		twin.customProgramCacheKey = customProgramCacheKey;
		material.addEventListener("dispose", () => twin.dispose());
		return twin;
	}
	// As the material is by now.
	return all[nth].copy(material);
}

const airs = new WeakMap<THREE.Material, { inAir: { value: number }; airAround: { value: THREE.Vector3[] }; airLamps: { value: THREE.Vector3[] }; airKey: { value: THREE.Vector3[] } }>();
function takeAir(material: THREE.Material, sides: readonly THREE.Vector3[][]): { value: number } {
	let uniforms = airs.get(material);
	if (!uniforms) {
		uniforms = { inAir: { value: 1 }, airAround: { value: sides[0] }, airLamps: { value: sides[1] }, airKey: { value: sides[2] } };
		airs.set(material, uniforms);
		plain.set(material, { onBeforeCompile: material.onBeforeCompile, customProgramCacheKey: material.customProgramCacheKey.bind(material) });
		const own = uniforms;
		patch(material, "air", (shader) => {
			Object.assign(shader.uniforms, own);
			shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>
uniform float inAir;
uniform vec3 airAround[ 6 ];
uniform vec3 airLamps[ 6 ];
uniform vec3 airKey[ 6 ];
vec3 fromAir( const in vec3 air[ 6 ], const in vec3 n ) {
	vec3 much = n * n;
	return much.x * ( n.x > 0.0 ? air[ 0 ] : air[ 1 ] ) + much.y * ( n.y > 0.0 ? air[ 2 ] : air[ 3 ] ) + much.z * ( n.z > 0.0 ? air[ 4 ] : air[ 5 ] );
}`).replace(HEAD, `vec3 airWay = inverseTransformDirection( normal, viewMatrix );\n${lit("inAir", "ambientLightColor * fromAir( airAround, airWay ) + fromAir( airLamps, airWay ) + keyLight * fromAir( airKey, airWay )")}`);
		});
	}
	uniforms.inAir.value = 1;
	uniforms.airAround.value = sides[0]; uniforms.airLamps.value = sides[1]; uniforms.airKey.value = sides[2];
	return uniforms.inAir;
}

/** The light of the air at a place, from its six sides: between the eight places around it that are free. */
function airAt({ from, many, light }: Air, place: THREE.Vector3): THREE.Vector3[][] | null {
	const at = [place.x, place.y, place.z].map((each, i) => Math.min(many[i] - 1.001, Math.max(0, each - from[i]))), low = at.map(Math.floor), sum = new Array<number>(54).fill(0);
	let whole = 0;
	for (let i = 0; i < 8; i++) {
		const part = [i & 1, (i >> 1) & 1, i >> 2], found = light[((low[1] + part[1]) * many[2] + low[2] + part[2]) * many[0] + low[0] + part[0]];
		if (!found) continue;
		const much = part.reduce((all, one, c) => all * (one ? at[c] - low[c] : 1 - at[c] + low[c]), 1) + 1e-4;
		whole += much;
		for (let j = 0; j < 54; j++) sum[j] += found[j] * much;
	}
	return whole ? [0, 1, 2].map((what) => [0, 1, 2, 3, 4, 5].map((side) => new THREE.Vector3(...[0, 1, 2].map((c) => sum[side * 9 + what * 3 + c] / whole)))) : null;
}

/** Balls about as large as what stands there: along its bones, and along each part that has none. */
function ballsOf(meshes: readonly THREE.Object3D[], high: number): [number, number, number, number][] {
	const found: [number, number, number, number][] = [], put = (at: THREE.Vector3, size: number) => { if (found.every(([x, y, z, other]) => Math.hypot(at.x - x, at.y - y, at.z - z) > Math.max(size, other))) found.push([at.x, at.y, at.z, size]); };
	for (const mesh of meshes) {
		if (!(mesh instanceof THREE.Mesh)) continue;
		if (mesh instanceof THREE.SkinnedMesh) { for (const bone of mesh.skeleton.bones) put(new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld), high * 0.085); continue; }
		const box = (mesh.geometry as THREE.BufferGeometry).boundingBox;
		if (!box || box.isEmpty()) continue;
		const size = box.getSize(new THREE.Vector3()), middle = box.getCenter(new THREE.Vector3()), scale = mesh.matrixWorld.getMaxScaleOnAxis(), [thin, , long] = [size.x, size.y, size.z].sort((a, b) => a - b);
		if (thin * scale < high * 0.05) continue;
		const axis = size.x === long ? "x" : size.y === long ? "y" : "z", many = Math.min(4, Math.max(1, Math.round(long / thin)));
		for (let i = 0; i < many; i++) { const at = middle.clone(); at[axis] += long * ((i + 0.5) / many - 0.5); put(at.applyMatrix4(mesh.matrixWorld), (thin * scale) / 2); }
	}
	return found;
}

const materialsOf = (mesh: THREE.Object3D) => { const { material } = mesh as THREE.Mesh; return (Array.isArray(material) ? material : [material]).filter((each) => each instanceof THREE.MeshStandardMaterial); };
/** Lights a scene by the light its building brings, its matrices up to date. Answers what puts the models back, or null when it did not: the building's lamps are in that light. */
export function lightByPlace(models: readonly { meshes: readonly THREE.Object3D[]; parts: () => readonly { center: THREE.Vector3 }[] }[]): (() => void) | null {
	let air: { light: Air; stands: THREE.Object3D } | undefined;
	for (const { meshes } of models) for (const mesh of meshes) {
		if (!(mesh instanceof THREE.Mesh) || !(mesh.geometry as THREE.BufferGeometry).hasAttribute("_around")) continue;
		for (const material of materialsOf(mesh)) takeBaked(material);
		for (let part: THREE.Object3D | null = mesh; part && !air; part = part.parent) if (part.userData.bakedAir) air = { light: part.userData.bakedAir as Air, stands: part.parent! };
	}
	if (!air) return null;
	const on = [inPlace], stand: [number, number, number, number][][] = [], used = new Map<THREE.Material, number>(), back: (() => void)[] = [];
	inPlace.value = 1;
	for (const { meshes, parts } of models) {
		if (meshes.some((mesh) => mesh instanceof THREE.Mesh && (mesh.geometry as THREE.BufferGeometry).hasAttribute("_around"))) continue;
		const all = parts().map(({ center }) => center);
		if (!all.length) continue;
		const box = new THREE.Box3().setFromPoints(all);
		// The sky is no thing in the room.
		if (box.getSize(new THREE.Vector3()).length() > 8) continue;
		const high = box.max.y - box.min.y, at = all.reduce((sum, each) => sum.add(each), new THREE.Vector3()).divideScalar(all.length);
		stand.push(ballsOf(meshes, high));
		const sides = airAt(air.light, air.stands.worldToLocal(at.clone()));
		if (!sides) continue;
		// The same model in two clips: the later one gets materials of its own for this picture.
		const nth = new Map<THREE.Material, number>();
		for (const each of meshes) {
			for (const material of materialsOf(each)) if (!nth.has(material)) { nth.set(material, used.get(material) ?? 0); used.set(material, nth.get(material)! + 1); }
			const mesh = each as THREE.Mesh, own = mesh.material, asIs = (material: THREE.Material) => { const at = nth.get(material); return at ? twinOf(material, at - 1) : material; };
			const now = Array.isArray(own) ? own.map(asIs) : own && asIs(own);
			if (Array.isArray(own) ? (now as THREE.Material[]).some((material, i) => material !== own[i]) : now !== own) { mesh.material = now; back.push(() => { mesh.material = own; }); }
			for (const material of materialsOf(mesh)) on.push(takeAir(material, sides));
		}
	}
	// Of too many, some of each: nobody stands without a shade.
	const all = stand.reduce((sum, { length }) => sum + length, 0), step = Math.max(1, all / MOST_BALLS);
	ballCount.value = 0;
	for (let i = 0; i < all && ballCount.value < MOST_BALLS; i += step) balls.value[ballCount.value++].set(...stand.flat()[Math.floor(i)]);
	return () => { for (const each of on) each.value = 0; for (const put of back) put(); };
}
