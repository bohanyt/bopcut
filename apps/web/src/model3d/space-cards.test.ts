import { afterAll, beforeAll, expect, test } from "bun:test";
import { ShaderChunk } from "three";
import { releaseCards, spaceCard } from "./space-cards";

const before = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
class Canvas {
	constructor(public width: number, public height: number) {}
}
beforeAll(() => { Object.defineProperty(globalThis, "OffscreenCanvas", { value: Canvas, configurable: true }); });
afterAll(() => {
	releaseCards();
	if (before) Object.defineProperty(globalThis, "OffscreenCanvas", before);
	else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
});
const card = (more: object = {}) => spaceCard({ picture: { id: "a", version: "1", canvas: new Canvas(4, 4) as unknown as OffscreenCanvas }, opacity: 1, blend: "normal", order: 0, ...more });

test("a card takes shadows only in a scene with them, as another card", () => {
	const [plain, shaded] = [card(), card({ shaded: true })];
	expect(shaded).not.toBe(plain);
	expect(card({ shaded: true })).toBe(shaded);
	for (const [{ solid, soft }, lit] of [[plain, false], [shaded, true]] as const) {
		for (const mesh of [solid, soft]) {
			expect(mesh.material.lights).toBe(lit);
			expect(mesh.receiveShadow).toBe(lit);
			expect("directionalLights" in mesh.material.uniforms).toBe(lit);
		}
	}
});

test("a card casts its shadow in its own shape, and only when asked", () => {
	const { caster, uniforms } = card();
	expect(caster.visible).toBe(false);
	expect(caster.castShadow).toBe(true);
	expect(caster.customDepthMaterial).toBe(caster.material);
	expect(caster.customDistanceMaterial).toBe(caster.material);
	expect(caster.material.uniforms.picture).toBe(uniforms.picture);
	expect("CASTER" in caster.material.defines).toBe(true);
});

test("the shadows on a card are read with three.js's own functions, as they are", () => {
	const { vertexShader, fragmentShader } = card({ shaded: true }).solid.material;
	for (const source of [vertexShader, fragmentShader]) for (const [, name] of source.matchAll(/#include <(\w+)>/g)) expect(ShaderChunk).toHaveProperty(name);
	const read = ShaderChunk.shadowmap_pars_fragment;
	expect(read).toContain("float getShadow( sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord )");
	expect(read).toContain("float getPointShadow( samplerCubeShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord, float shadowCameraNear, float shadowCameraFar )");
	for (const name of ["vDirectionalShadowCoord", "vSpotLightCoord", "vPointShadowCoord"]) {
		expect(fragmentShader).toContain(name);
		expect(ShaderChunk.shadowmap_vertex).toContain(name);
	}
});
