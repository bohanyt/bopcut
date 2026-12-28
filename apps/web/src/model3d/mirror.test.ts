import { expect, test } from "bun:test";
import * as THREE from "three";
import { canBeWet, mirrorCamera, setWet, wetCopy, wetShader, wetUniforms } from "./mirror";

/** A camera at `from` that looks at `at`, with its matrices worked out. */
function cameraAt(from: [number, number, number], at: [number, number, number]): THREE.PerspectiveCamera {
	const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 100);
	camera.position.set(...from);
	camera.lookAt(...at);
	camera.updateMatrixWorld();
	return camera;
}

/** Where a point is in a camera's picture: 0 to 1 across and up. */
function seenAt(camera: THREE.Camera, point: THREE.Vector3): [number, number] {
	const at = new THREE.Vector4(point.x, point.y, point.z, 1).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
	return [at.x / at.w / 2 + 0.5, at.y / at.w / 2 + 0.5];
}

test("a thing is seen in a wet floor where the camera under the floor has it in its picture", () => {
	for (const [from, level] of [[[0, 2, 5], 0], [[3, 1.2, 4], 0], [[-2, 4, 6], 1.5]] as const) {
		const camera = cameraAt([...from], [0, level, 0]);
		const into = new THREE.Matrix4();
		const under = mirrorCamera(camera, level, into)!;
		expect(under.position.toArray()).toEqual([from[0], 2 * level - from[1], from[2]]);
		for (const thing of [new THREE.Vector3(1, level + 1, -2), new THREE.Vector3(-0.5, level + 0.3, 1), new THREE.Vector3(0, level + 3, -6)]) {
			// The place on the floor in which the camera sees the thing: on the way to its mirror image.
			const image = new THREE.Vector3(thing.x, 2 * level - thing.y, thing.z);
			const eye = camera.position, share = (eye.y - level) / (eye.y - image.y);
			const floor = eye.clone().lerp(image, share);
			expect(floor.y).toBeCloseTo(level, 9);
			const before = new THREE.Vector4(floor.x, floor.y, floor.z, 1).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(into);
			const [across, up] = seenAt(under, thing);
			expect(before.x / before.w).toBeCloseTo(across, 6);
			expect(before.y / before.w).toBeCloseTo(up, 6);
		}
	}
});

test("nothing under the floor is in the mirror picture, and a camera under the floor has none", () => {
	const camera = cameraAt([0, 2, 5], [0, 0, 0]);
	const under = mirrorCamera(camera, 0, new THREE.Matrix4())!;
	const depth = (point: THREE.Vector3) => {
		const at = new THREE.Vector4(point.x, point.y, point.z, 1).applyMatrix4(under.matrixWorldInverse).applyMatrix4(under.projectionMatrix);
		return at.z / at.w;
	};
	// Nearer than the nearest it draws: cut off.
	expect(depth(new THREE.Vector3(0, -0.5, -1))).toBeLessThan(-1);
	expect(depth(new THREE.Vector3(1, -2, -4))).toBeLessThan(-1);
	expect(depth(new THREE.Vector3(0, 0.5, -1))).toBeGreaterThan(-1);
	expect(depth(new THREE.Vector3(1, 2, -4))).toBeGreaterThan(-1);
	expect(mirrorCamera(cameraAt([0, -1, 5], [0, 0, 0]), 0, new THREE.Matrix4())).toBeNull();
	expect(mirrorCamera(cameraAt([0, 1, 5], [0, 0, 0]), 1, new THREE.Matrix4())).toBeNull();
});

test("the shader of three.js's own lit material takes the wet surface, and one without its places says so", () => {
	const uniforms = wetUniforms();
	const shader = { fragmentShader: THREE.ShaderLib.physical.fragmentShader, uniforms: {} as Record<string, THREE.IUniform> };
	wetShader(shader, uniforms);
	for (const part of ["uniform sampler2D wetMirror;", "wetness = wetHow.x * wetCover", "material.specularColor = mix( material.specularColor", "wetGloss = wetHow.x * smoothstep( 0.4, 0.6, wetCover );", "radiance = radiance * ( 1.0 - mirrored.a * wetGloss ) + mirrored.rgb * wetGloss;"]) expect(shader.fragmentShader).toContain(part);
	// What it works with is there in the material's own shader.
	const lit = [THREE.ShaderLib.physical.fragmentShader, ...["lights_physical_fragment", "lights_fragment_begin", "normal_fragment_begin"].map((chunk) => THREE.ShaderChunk[chunk as keyof typeof THREE.ShaderChunk])].join("\n");
	for (const name of ["vViewPosition", "roughnessFactor", "diffuseColor", "nonPerturbedNormal", "material.specularColorBlended", "metalnessFactor", "vec3 radiance"]) expect(lit).toContain(name);
	// Twelve looks at the mirror picture, the same ones in every frame.
	expect(shader.fragmentShader.match(/textureLod\( wetMirror/g)).toHaveLength(12);
	expect(shader.uniforms.wetMirror).toBe(uniforms.wetMirror);
	expect(() => wetShader({ fragmentShader: "void main() {}", uniforms: {} }, uniforms)).toThrow("wet floor: three.js shader has no #include <common>");
});

test("a wet twin of a material keeps what the material is, also when that changes later", () => {
	const road = new THREE.MeshStandardMaterial({ color: "#404040", roughness: 0.9 });
	let patched = 0;
	road.onBeforeCompile = () => { patched++; };
	road.customProgramCacheKey = () => "road";
	const { material: twin, uniforms } = wetCopy(road);
	expect(twin).not.toBe(road);
	expect([twin.color.getHexString(), twin.roughness]).toEqual(["404040", 0.9]);
	expect(twin.customProgramCacheKey()).toBe("road bopcut-wet");
	const shader = { fragmentShader: THREE.ShaderLib.physical.fragmentShader, uniforms: {} as Record<string, THREE.IUniform>, vertexShader: "" };
	twin.onBeforeCompile(shader as never, null as never);
	expect([patched, shader.uniforms.wetHow]).toEqual([1, uniforms.wetHow]);
	road.color.set("#ff0000");
	const again = wetCopy(road);
	expect([again.material, again.uniforms, again.material.color.getHexString(), again.material.version]).toEqual([twin, uniforms, "ff0000", twin.version]);
	setWet(uniforms, { amount: 0.8, puddles: 0.5, puddleSize: 2 });
	expect(uniforms.wetHow.value.toArray()).toEqual([0.8, 0.5, 2, 0]);
	expect([canBeWet(road), canBeWet(new THREE.MeshPhysicalMaterial()), canBeWet(new THREE.MeshBasicMaterial())]).toEqual([true, true, false]);
});
