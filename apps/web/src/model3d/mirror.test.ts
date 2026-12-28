import { expect, test } from "bun:test";
import * as THREE from "three";
import { canBeWet, mirrorCamera, releaseMirror, setWet, wetCopies, wetCopy, wetShader, wetUniforms } from "./mirror";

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
	for (const part of ["uniform sampler2D wetMirror;", "wetEdge = wetHow.x > 0.0 ? wetCover : 0.0;", "material.specularColor = mix( material.specularColor", "wetGloss = wetHow.x;", "radiance = radiance * ( 1.0 - mirrored.a * wetGloss ) + mirrored.rgb * wetGloss;"]) expect(shader.fragmentShader).toContain(part);
	// What it works with is there in the material's own shader.
	const lit = [THREE.ShaderLib.physical.fragmentShader, ...["lights_physical_fragment", "lights_fragment_begin", "normal_fragment_begin"].map((chunk) => THREE.ShaderChunk[chunk as keyof typeof THREE.ShaderChunk])].join("\n");
	for (const name of ["vViewPosition", "roughnessFactor", "diffuseColor", "nonPerturbedNormal", "material.specularColorBlended", "metalnessFactor", "vec3 radiance"]) expect(lit).toContain(name);
	// Twelve looks at the mirror picture, the same ones in every frame.
	expect(shader.fragmentShader.match(/textureLod\( wetMirror/g)).toHaveLength(12);
	expect(shader.uniforms.wetMirror).toBe(uniforms.wetMirror);
	expect(() => wetShader({ fragmentShader: "void main() {}", uniforms: {} }, uniforms)).toThrow("wet floor: three.js shader has no #include <common>");
});

test("at the edge of the water a dry and a wet surface are each lit whole and mixed: nothing is half rough there", () => {
	// A building's light changes the lighting of its ground before the ground is made wet: both sides of the edge have it.
	const own = THREE.ShaderLib.physical.fragmentShader.replace("#include <lights_fragment_begin>", "float ownLight = 1.0;\n#include <lights_fragment_begin>");
	const shader = { fragmentShader: own, uniforms: {} as Record<string, THREE.IUniform> };
	wetShader(shader, wetUniforms());
	const text = shader.fragmentShader, lights = text.split("#include <lights_physical_fragment>");
	expect(lights).toHaveLength(3);
	const [before, dry, wet] = lights as [string, string, string];
	// The dry side: the material's lighting as it was, in braces of its own, only where water ends.
	expect(before.trimEnd().endsWith("if ( wetBand ) {\n\tReflectedLight wetBefore = reflectedLight;\n\t{")).toBe(true);
	expect(dry.slice(0, dry.indexOf("wetDry = reflectedLight;"))).toBe(`${own.slice(own.indexOf("#include <lights_physical_fragment>") + 35, own.indexOf("#include <lights_fragment_end>") + 30)}\n\t}\n\t`);
	expect(text.match(/float ownLight = 1\.0;/g)).toHaveLength(2);
	// How much of a point is under water is asked in three places: where the edge is, where it is wet at all, and in the mix of the two finished surfaces.
	expect(text).toContain("bool wetBand = wetEdge > 0.0 && wetEdge < 1.0;");
	for (const part of ["directDiffuse", "directSpecular", "indirectDiffuse", "indirectSpecular"]) expect(wet).toContain(`reflectedLight.${part} = mix( wetDry.${part}, reflectedLight.${part}, wetEdge );`);
	expect(wet).toContain("clearcoatSpecularDirect = mix( wetDry_clearcoatSpecularDirect, clearcoatSpecularDirect, wetEdge );");
	// Nothing that makes the surface (its gloss, its color, its bumps, its mirror picture) goes by the edge: only by how wet the scene is.
	const surface = `${dry.slice(dry.indexOf("wetDry = reflectedLight;"))}${wet.slice(0, wet.indexOf("if ( wetBand ) {"))}`;
	expect(surface).toContain("roughnessFactor = mix( roughnessFactor, 0.03, wetGloss );");
	expect(surface).not.toContain("wetCover");
	expect(surface.match(/wetEdge/g)).toEqual(["wetEdge"]);
	expect(surface).toContain("if ( wetEdge > 0.0 ) {\n\twetGloss = wetHow.x;");
});

test("a wet twin of a material keeps what the material is, also when that changes later", () => {
	const road = new THREE.MeshStandardMaterial({ color: "#404040", roughness: 0.9 });
	let patched = 0;
	road.onBeforeCompile = () => { patched++; };
	road.customProgramCacheKey = () => "road";
	const part = {};
	const { material: twin, uniforms } = wetCopy(road, part);
	expect(twin).not.toBe(road);
	expect([twin.color.getHexString(), twin.roughness]).toEqual(["404040", 0.9]);
	expect(twin.customProgramCacheKey()).toBe("road bopcut-wet");
	const shader = { fragmentShader: THREE.ShaderLib.physical.fragmentShader, uniforms: {} as Record<string, THREE.IUniform>, vertexShader: "" };
	twin.onBeforeCompile(shader as never, null as never);
	expect([patched, shader.uniforms.wetHow]).toEqual([1, uniforms.wetHow]);
	road.color.set("#ff0000");
	const again = wetCopy(road, part);
	expect([again.material, again.uniforms, again.material.color.getHexString(), again.material.version]).toEqual([twin, uniforms, "ff0000", twin.version]);
	setWet(uniforms, { amount: 0.8, puddles: 0.5, puddleSize: 2 });
	expect(uniforms.wetHow.value.toArray()).toEqual([0.8, 0.5, 2, 0]);
	expect([canBeWet(road), canBeWet(new THREE.MeshPhysicalMaterial()), canBeWet(new THREE.MeshBasicMaterial())]).toEqual([true, true, false]);
});

test("two wet parts that share a material are each as wet as they are, and let go together", () => {
	releaseMirror();
	const stone = new THREE.MeshStandardMaterial({ color: "#808080" });
	const [step, roof] = [{}, {}];
	const low = wetCopy(stone, step), high = wetCopy(stone, roof);
	expect(low.material).not.toBe(high.material);
	setWet(low.uniforms, { amount: 1, puddles: 0, puddleSize: 1 });
	setWet(high.uniforms, { amount: 0.4, puddles: 0.8, puddleSize: 1 });
	low.uniforms.wetSize.value.set(640, 360);
	expect([low.uniforms.wetHow.value.toArray(), high.uniforms.wetHow.value.toArray(), high.uniforms.wetSize.value.toArray()]).toEqual([[1, 0, 1, 0], [0.4, 0.8, 1, 0], [1, 1]]);
	expect([wetCopy(stone, step).material, wetCopy(stone, roof).material]).toEqual([low.material, high.material]);
	let gone = 0;
	for (const { material } of [low, high]) material.addEventListener("dispose", () => { gone++; });
	expect(wetCopies()).toBe(2);
	releaseMirror();
	// Let go once, and no longer in the list; taken up again when the part is drawn again.
	releaseMirror();
	expect([gone, wetCopies()]).toEqual([2, 0]);
	wetCopy(stone, step);
	expect(wetCopies()).toBe(1);
	stone.dispose();
	expect([gone, wetCopies()]).toEqual([4, 0]);
});
