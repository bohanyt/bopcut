import { afterEach, expect, test } from "bun:test";
import type * as THREE from "three";
import { drawAverage, releaseAverage } from "./average";

afterEach(() => releaseAverage());

/** A renderer that only keeps what each target shows: the canvas a number `draw` puts there, the sum what is added to it. */
function fakeRenderer(floats = true) {
	let target: unknown = null;
	let canvas = 0;
	let copied = 0;
	let sum = 0;
	const gl = {
		autoClear: true,
		extensions: { has: () => floats },
		setRenderTarget: (next: unknown) => { target = next; },
		copyFramebufferToTexture: () => { copied = canvas; },
		render: (mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>) => {
			const { map, weight } = mesh.material.uniforms;
			if (target) sum = (gl.autoClear ? 0 : sum) + copied * weight.value;
			else canvas = map.value.isFramebufferTexture ? copied : sum;
		},
	};
	const paint = (value: number) => {
		if (target) sum = value;
		else canvas = value;
	};
	return { gl: gl as unknown as THREE.WebGLRenderer, paint, shown: () => canvas, target: () => target };
}

test("the canvas ends up with the average of the pictures, each drawn into the canvas itself", () => {
	const { gl, paint, shown, target } = fakeRenderer();
	for (const pictures of [[2, 4, 9], [1, 1], [8, 0, 0, 0]]) {
		drawAverage({ gl, width: 4, height: 2, count: pictures.length, draw: (index) => paint(pictures[index]) });
		expect(shown()).toBeCloseTo(pictures.reduce((sum, value) => sum + value, 0) / pictures.length, 9);
		expect([target(), gl.autoClear]).toEqual([null, true]);
	}
});

test("two sizes in turn keep their pictures, a third takes the place of the one used longest ago", () => {
	const { gl } = fakeRenderer();
	const sums = new Set<unknown>();
	const target = gl.setRenderTarget.bind(gl);
	gl.setRenderTarget = (next) => {
		if (next) sums.add(next);
		target(next);
	};
	const at = (width: number) => {
		const before = sums.size;
		drawAverage({ gl, width, height: 2, count: 2, draw: () => {} });
		return sums.size - before;
	};
	expect([4, 6, 4, 6, 4, 8, 4, 6].map(at)).toEqual([1, 1, 0, 0, 0, 1, 0, 1]);
});

test("one picture is drawn as it is, and so is the middle one where the device cannot add them up", () => {
	const drawn: number[] = [];
	const draw = (index: number) => { drawn.push(index); };
	drawAverage({ gl: fakeRenderer().gl, width: 4, height: 2, count: 1, draw });
	drawAverage({ gl: fakeRenderer(false).gl, width: 4, height: 2, count: 5, draw });
	expect(drawn).toEqual([0, 2]);
});
