import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Canvas, createCanvas } from "@napi-rs/canvas";
import { BoxGeometry, Color, Group, type Material, Mesh, MeshBasicMaterial, MeshStandardMaterial, ShaderLib, Texture } from "three";
import { applyShading, flatShade, patchFlatShader, releaseShading } from "./flat-light";
import { edgeOffsets, softenEdges } from "./soft-edge";
import { model3dState } from "./state";

const flat = model3dState({ modelShading: "flat" }).flat;

describe("flat light", () => {
	test("its defaults give a flat motion-graphics light: a top face about 1.01, a face toward the camera about 0.78, faces turned away 0.5", () => {
		// A light up, left and toward the viewer (z up here, y into the screen).
		const light = [-0.35, -0.45, 0.82] as const;
		const lum = (normal: readonly [number, number, number]) => flatShade([1, 1, 1], normal, light, { ...flat, gain: 1, tintAmount: 0 })[0];
		expect(lum([0, 0, 1])).toBeCloseTo(1, 2);
		expect(flatShade([0.5, 0.5, 0.5], [0, 0, 1], light, { ...flat, gain: 1, tintAmount: 0 })[0]).toBeCloseTo(0.5 * 1.009, 3);
		expect(lum([0, -1, 0])).toBeCloseTo(0.779, 3);
		expect(lum([-1, 0, 0])).toBeCloseTo(0.717, 3);
		expect(lum([1, 0, 0])).toBe(0.5);
	});

	test("the light's color falls on what it reaches, the ambient color everywhere; both white change nothing", () => {
		const plain = { ...flat, gain: 1, tintAmount: 0 };
		const colors = { light: "#ff0000", ambient: "#0000ff" };
		// Facing the light: ambient 0.5 in blue, diffuse 0.62 in red. Turned away: the ambient light alone.
		const [r, g, b] = flatShade([1, 1, 1], [0, 0, 1], [0, 0, 1], plain, colors);
		expect([r, g, b].map((c) => Number(c.toFixed(6)))).toEqual([0.62, 0, 0.5]);
		expect(flatShade([1, 1, 1], [0, 0, -1], [0, 0, 1], plain, colors)).toEqual([0, 0, 0.5]);
		const lit = [[0.3, 0.6, 0.9], [0.2, 0.5, 0.7], [1, 2, 3], flat] as const;
		expect(flatShade(...lit, { light: "#ffffff", ambient: "#ffffff" })).toEqual(flatShade(...lit));
	});

	test("the shadow tint shows where the light does not reach, in sRGB as given", () => {
		const away = flatShade([0, 0, 0], [0, 0, -1], [0, 0, 1], flat);
		// tint #1a0f42 × (1 − 0.5) × 0.55
		expect(away[0]).toBeCloseTo((0x1a / 255) * 0.5 * 0.55, 6);
		expect(away[2]).toBeCloseTo((0x42 / 255) * 0.5 * 0.55, 6);
	});

	test("the shader patch finds its places in three.js's basic material and declares what it uses", () => {
		const shader = { vertexShader: ShaderLib.basic.vertexShader, fragmentShader: ShaderLib.basic.fragmentShader, uniforms: {} as Record<string, unknown> };
		const uniforms = { flatLightDir: { value: 1 }, flatAmbient: { value: 1 }, flatDiffuse: { value: 1 }, flatGain: { value: 1 }, flatTint: { value: 1 }, flatTintAmount: { value: 1 }, flatLightColor: { value: 1 }, flatAmbientColor: { value: 1 } };
		patchFlatShader(shader, uniforms as never);
		expect(shader.vertexShader).toContain("vFlatWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;");
		expect(shader.fragmentShader).toContain("uniform vec3 flatLightDir;");
		expect(shader.fragmentShader).toContain("dFdx( vFlatWorld )");
		expect(shader.fragmentShader.indexOf("flatColor")).toBeGreaterThan(shader.fragmentShader.indexOf("#include <color_fragment>"));
		expect(Object.keys(shader.uniforms).sort()).toEqual(Object.keys(uniforms).sort());
		expect(() => patchFlatShader({ vertexShader: "", fragmentShader: "", uniforms: {} }, uniforms as never)).toThrow("three.js shader has no");
	});

	test("meshes go on unlit copies of their materials (color and texture kept) and back to their own ones", () => {
		const map = new Texture();
		const own = new MeshStandardMaterial({ color: new Color(0.2, 0.4, 0.6), map, transparent: true, opacity: 0.5 });
		const mesh = new Mesh<BoxGeometry, Material>(new BoxGeometry(), own);
		const root = new Group().add(mesh);
		applyShading(root, model3dState({ modelShading: "flat" }));
		const copy = mesh.material as unknown as MeshBasicMaterial;
		expect(copy).toBeInstanceOf(MeshBasicMaterial);
		expect(copy.color.toArray()).toEqual(own.color.toArray());
		expect(copy.map).toBe(map);
		expect([copy.transparent, copy.opacity, copy.toneMapped]).toEqual([true, 0.5, false]);
		applyShading(root, model3dState({ modelShading: "flat", flatGain: 2 }));
		expect(mesh.material).toBe(copy as Material);
		applyShading(root, model3dState({}));
		expect(mesh.material).toBe(own);
		applyShading(root, model3dState({ modelShading: "flat" }));
		expect(releaseShading(root)).toEqual([copy]);
		expect(mesh.material).toBe(own);
	});

	test("in a 3D scene the light and the ambient light count as strongly as they are there, for flat and toon light", () => {
		const lit = (shading: string, scene?: Parameters<typeof applyShading>[2]) => {
			const mesh = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
			applyShading(new Group().add(mesh), model3dState({ modelShading: shading, lightColor: "#ff0000", toonShade: "#808080", toonHighlight: 1 }), scene);
			const shader = { ...ShaderLib.basic, uniforms: {} as Record<string, { value: { x: number } }> };
			(mesh.material as Material).onBeforeCompile(shader as never, undefined as never);
			return shader.uniforms;
		};
		const scene = (strength: number, ambient: number) => ({ strength, ambient: [ambient, ambient, ambient] as [number, number, number] });
		const flatAt = (at?: ReturnType<typeof scene>) => { const u = lit("flat", at); return [u.flatLightColor.value.x, u.flatAmbientColor.value.x]; };
		expect([flatAt(), flatAt(scene(1, 1)), flatAt(scene(0.25, 0.1))]).toEqual([[1, 1], [1, 1], [0.25, 0.1]]);
		const shade = 128 / 255;
		const toonAt = (at?: ReturnType<typeof scene>) => { const u = lit("toon", at); return [u.toonLightColor.value.x, u.toonShade.value.x, u.toonHighlight.value as unknown as number]; };
		expect([toonAt(), toonAt(scene(1, 1)), toonAt(scene(2, 0))]).toEqual([[1, shade, 1], [1, shade, 1], [2, 0, 1]]);
		// Without any light it is all as dark as its dark side, not darker.
		expect(toonAt(scene(0, 1))).toEqual([shade, shade, 0]);
	});

	test("a material marked flatLight: false (glTF extras) keeps its own colors under flat light", () => {
		const baked = new MeshBasicMaterial({ color: new Color(0.9, 0.7, 0.2) });
		baked.userData.flatLight = false;
		const lit = new MeshBasicMaterial();
		const keep = new Mesh(new BoxGeometry(), baked);
		const shade = new Mesh(new BoxGeometry(), lit);
		applyShading(new Group().add(keep, shade), model3dState({ modelShading: "flat" }));
		expect(keep.material).toBe(baked);
		expect(shade.material).not.toBe(lit);
	});
});

describe("soft edge", () => {
	const previous = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
	beforeAll(() => Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, writable: true, value: Canvas }));
	afterAll(() => {
		if (previous) Object.defineProperty(globalThis, "OffscreenCanvas", previous);
		else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
	});

	test("the picture grows by the radius in its own color, with rounded corners; under half a pixel it is unchanged", () => {
		const source = createCanvas(64, 64);
		const ctx = source.getContext("2d");
		ctx.fillStyle = "#ff0000";
		ctx.fillRect(20, 20, 24, 24);
		const out = softenEdges(source as unknown as OffscreenCanvas, 4) as unknown as ReturnType<typeof createCanvas>;
		const px = (x: number, y: number) => [...out.getContext("2d").getImageData(x, y, 1, 1).data];
		expect(px(32, 32)).toEqual([255, 0, 0, 255]);
		// 3 px out from a side: inside the edge. 6 px out: outside it.
		expect(px(17, 32)).toEqual([255, 0, 0, 255]);
		expect(px(14, 32)[3]).toBe(0);
		// 3 px out on both axes from a corner (4.2 px away): past the rounded corner.
		expect(px(16, 16)[3]).toBe(0);
		expect(softenEdges(source as unknown as OffscreenCanvas, 0.4)).toBe(source as unknown as OffscreenCanvas);
		expect(edgeOffsets(0)).toEqual([]);
	});
});

test("model state reads shading and the soft edge, with the flat light's defaults", () => {
	expect(model3dState({}).shading).toBe("file");
	expect(model3dState({ modelShading: "flat", modelSoftEdge: 5.4 })).toMatchObject({ shading: "flat", softEdge: 5.4 });
	expect(flat).toEqual({ ambient: 0.5, diffuse: 0.62, gain: 1.06, tint: "#1a0f42", tintAmount: 0.55 });
	expect(model3dState({ flatTint: "red" }).flat.tint).toBe("#1a0f42");
});
