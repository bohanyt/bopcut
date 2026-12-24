import { afterAll, describe, expect, test } from "bun:test";
import { type Mesh, PerspectiveCamera, type ShaderMaterial, type WebGLRenderer } from "three";
import { drawCameraLook, releaseCameraLook } from "./camera-look";

afterAll(releaseCameraLook);

/** The passes that a picture with dark corners is drawn with, seen by this camera. */
function passesOf(camera: PerspectiveCamera): ShaderMaterial[] {
	const drawn: ShaderMaterial[] = [];
	const gl = { autoClear: true, setRenderTarget: () => {}, copyFramebufferToTexture: () => {}, render: (mesh: Mesh) => drawn.push(mesh.material as ShaderMaterial) };
	drawCameraLook({ gl: gl as unknown as WebGLRenderer, look: { corners: 0.7, blur: 0, glow: 0 }, camera, focus: 1, width: 192, height: 108, drawDepth: () => {} });
	return drawn;
}

/** How far around a place `far` from the camera its corners are looked for, as the shader has it: in units, and as a part of the picture's height. */
function reachAt(far: number, fov = 40) {
	const { fragmentShader, uniforms } = passesOf(new PerspectiveCamera(fov, 16 / 9, 0.01, 100))[0];
	const formula = fragmentShader.match(/float around = ([^;]+), hidden = 0\.0;/)?.[1];
	expect(formula).toBeDefined();
	const units = new Function("min", "reach", "widest", "spread", "here", `return ${formula}`)(Math.min, uniforms.reach.value, uniforms.widest.value, uniforms.spread.value, { z: -far }) as number;
	return { units, part: units / (2 * Math.tan((fov * Math.PI) / 360) * far) };
}

describe("the dark corners of a camera", () => {
	test("are looked for just as far around in a room", () => {
		expect(reachAt(5.4).units).toBe(0.35);
		expect(reachAt(20).units).toBe(0.35);
	});

	test("stay a small part of the picture seen from very near, so a flat surface stays clean", () => {
		for (const far of [0.05, 0.36, 1]) for (const fov of [20, 40, 70]) expect(reachAt(far, fov).part).toBeLessThanOrEqual(0.15 + 1e-9);
	});

	test("every place around is taken from that reach", () => {
		const [{ fragmentShader }] = passesOf(new PerspectiveCamera());
		// Only where it is declared and where the reach is worked out.
		expect(fragmentShader.match(/\breach\b/g)).toHaveLength(2);
		expect(fragmentShader.match(/\baround\b/g)).toHaveLength(3);
	});
});
