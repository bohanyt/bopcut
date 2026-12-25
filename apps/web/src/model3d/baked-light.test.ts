import { expect, test } from "bun:test";
import * as THREE from "three";
import { lightByPlace } from "./baked-light";

type Shader = Pick<THREE.WebGLProgramParametersWithUniforms, "vertexShader" | "fragmentShader"> & { uniforms: Record<string, { value: unknown }> };
/** A material's shader as three.js would hand it over. */
function shaderOf(mesh: THREE.Mesh): Shader {
	const shader: Shader = { vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader, uniforms: {} };
	(mesh.material as THREE.Material).onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
	return shader;
}
const boxMesh = (x: number, y = 0.5) => { const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1, 0.5), new THREE.MeshStandardMaterial()); mesh.position.set(x, y, 0); mesh.geometry.computeBoundingBox(); return mesh; };
/** A place whose air is dark at x 0 and bright at x 1. */
function place() {
	const mesh = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshStandardMaterial()), stands = new THREE.Group();
	for (const name of ["_around", "_lamps", "_key"]) mesh.geometry.setAttribute(name, new THREE.BufferAttribute(new Uint8Array(16).fill(255), 4, true));
	mesh.userData.bakedAir = { from: [0, 0, 0], many: [2, 2, 2], light: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new Array<number>(54).fill(i % 2)) };
	stands.add(mesh);
	return mesh;
}
const modelOf = (...meshes: THREE.Mesh[]) => {
	for (const mesh of meshes) (mesh.parent ?? mesh).updateMatrixWorld(true);
	return { meshes, parts: () => meshes.map((mesh) => ({ center: new THREE.Vector3().setFromMatrixPosition(mesh.matrixWorld) })) };
};

test("who stands in a place with its own light takes the light of the air there, and only while it is drawn", () => {
	const set = place(), left = boxMesh(0), right = boxMesh(1);
	const back = lightByPlace([modelOf(set), modelOf(left), modelOf(right)])!;
	const [building, dark, bright] = [shaderOf(set), shaderOf(left), shaderOf(right)];
	expect(building.vertexShader).toContain("attribute vec4 _around;");
	expect(building.fragmentShader).toContain("vLamps");
	expect(building.uniforms.inPlace.value).toBe(1);
	expect(building.uniforms.nearCount.value).toBeGreaterThan(1);
	const from = (shader: Shader) => (shader.uniforms.airLamps.value as THREE.Vector3[]).map(({ x }) => x);
	expect(Math.max(...from(dark))).toBeLessThan(0.01);
	expect(Math.min(...from(bright))).toBeGreaterThan(0.99);
	expect(dark.uniforms.inAir.value).toBe(1);
	back();
	// The same character in a scene elsewhere is lit as ever.
	expect([building.uniforms.inPlace.value, dark.uniforms.inAir.value, bright.uniforms.inAir.value]).toEqual([0, 0, 0]);
	expect(lightByPlace([modelOf(left)])).toBeNull();
	expect(dark.uniforms.inAir.value).toBe(0);
});

test("a crowd shades the floor with some of each", () => {
	const set = place(), crowd = Array.from({ length: 60 }, (_, i) => modelOf(boxMesh(i)));
	const back = lightByPlace([modelOf(set), ...crowd])!, { uniforms } = shaderOf(set), many = uniforms.nearCount.value as number, at = (uniforms.nearBalls.value as THREE.Vector4[]).slice(0, many).map(({ x }) => x);
	expect(many).toBe(40);
	expect(Math.max(...at)).toBeGreaterThan(56);
	back();
});

test("a model without such a light changes nothing", () => {
	const alone = boxMesh(0), before = (alone.material as THREE.Material).onBeforeCompile;
	expect(lightByPlace([modelOf(alone)])).toBeNull();
	expect((alone.material as THREE.Material).onBeforeCompile).toBe(before);
});

test("a model that stands there twice has the light of each place, and its own material back afterwards", () => {
	const set = place(), left = boxMesh(0), right = boxMesh(1), own = left.material as THREE.MeshStandardMaterial;
	right.material = own;
	const from = (mesh: THREE.Mesh) => (shaderOf(mesh).uniforms.airLamps.value as THREE.Vector3[]).map(({ x }) => x);
	let twin: THREE.Material | undefined;
	for (const color of [0xff0000, 0x00ff00]) {
		own.color.set(color);
		const back = lightByPlace([modelOf(set), modelOf(left), modelOf(right)])!;
		expect(Math.max(...from(left))).toBeLessThan(0.01);
		expect(Math.min(...from(right))).toBeGreaterThan(0.99);
		expect((right.material as THREE.MeshStandardMaterial).color.getHex()).toBe(color);
		// One twin for good: a new one each frame would compile each frame.
		twin ??= right.material as THREE.Material;
		expect(right.material as THREE.Material).toBe(twin);
		expect(right.material).not.toBe(own);
		back();
		expect([left.material, right.material]).toEqual([own, own]);
		expect(right.material).toBe(own);
	}
});

test("parts of one model share their material", () => {
	const set = place(), left = boxMesh(0), right = boxMesh(1);
	right.material = left.material;
	const back = lightByPlace([modelOf(set), modelOf(left, right)])!;
	expect(right.material).toBe(left.material);
	back();
});
