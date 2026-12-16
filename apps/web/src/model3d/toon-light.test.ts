import { describe, expect, test } from "bun:test";
import { BackSide, BoxGeometry, BufferGeometry, Float32BufferAttribute, Group, Line, type Material, Mesh, MeshBasicMaterial, MeshStandardMaterial, ShaderLib } from "three";
import { applyShading, releaseShading } from "./flat-light";
import { drawOutlines, outlined, patchOutlineShader } from "./outline";
import { model3dState } from "./state";
import { patchToonShader, toonShade } from "./toon-light";

const toon = (params: Record<string, unknown> = {}) => model3dState({ modelShading: "toon", ...params }).toon;
const srgb = (byte: number) => byte / 255;

describe("toon light", () => {
	test("the light falls into bands: the base color where it is full, the shade color where it does not reach", () => {
		const hard = toon({ toonSoftness: 0 });
		const at = (d: number) => toonShade([1, 1, 1], [0, 0, 1], [Math.sqrt(1 - d * d), 0, d], [0, 0, 1], hard);
		// Three bands: n·l below 1/3, between 1/3 and 2/3, above 2/3.
		expect(at(1)).toEqual([1, 1, 1]);
		expect(at(0.9)).toEqual([1, 1, 1]);
		const middle = at(0.5);
		expect(middle[0]).toBeCloseTo((srgb(0x7d) + 1) / 2, 6);
		expect(at(0.4)).toEqual(middle);
		const dark = at(0.1);
		expect(dark[0]).toBeCloseTo(srgb(0x7d), 6);
		expect(dark[2]).toBeCloseTo(srgb(0xc4), 6);
		// Facing away from the light is the darkest band too, and the shade multiplies the base color.
		expect(toonShade([0.5, 0.5, 0.5], [0, 0, -1], [0, 0, 1], [0, 0, 1], hard)[0]).toBeCloseTo(0.5 * srgb(0x7d), 6);
		// Two bands: lit or not.
		const two = toon({ toonSteps: 2, toonSoftness: 0 });
		expect(toonShade([1, 1, 1], [0, 0, 1], [0.8, 0, 0.6], [0, 0, 1], two)).toEqual([1, 1, 1]);
		expect(toonShade([1, 1, 1], [0, 0, 1], [0.9, 0, 0.4], [0, 0, 1], two)[0]).toBeCloseTo(srgb(0x7d), 6);
	});

	test("a soft edge blends two bands over part of a band; the highlight adds a bright spot facing the light and camera", () => {
		const soft = toon({ toonSoftness: 1 });
		const edge = toonShade([1, 1, 1], [0, 0, 1], [Math.sqrt(1 - 1 / 9), 0, 1 / 3], [0, 0, 1], soft)[0];
		expect(edge).toBeGreaterThan(srgb(0x7d));
		expect(edge).toBeLessThan((srgb(0x7d) + 1) / 2);
		const shiny = toon({ toonHighlight: 0.3 });
		expect(toonShade([0.5, 0.5, 0.5], [0, 0, 1], [0, 0, 1], [0, 0, 1], shiny)[0]).toBeCloseTo(0.8, 6);
		// Away from the mirror direction of the light: no spot.
		expect(toonShade([0.5, 0.5, 0.5], [0, 0, 1], [0.6, 0, 0.8], [0.6, 0, 0.8], shiny)[0]).toBeCloseTo(0.5, 6);
	});

	test("the light's color is in its bands and its highlight, not in the shade", () => {
		const hard = toon({ toonSoftness: 0, toonHighlight: 0.3 });
		const at = (d: number) => toonShade([0.5, 0.5, 0.5], [0, 0, 1], [Math.sqrt(1 - d * d), 0, d], [0, 0, 1], hard, "#ff0000");
		expect(at(1)).toEqual([0.8, 0, 0]);
		expect(at(0.1)).toEqual(toonShade([0.5, 0.5, 0.5], [0, 0, 1], [Math.sqrt(0.99), 0, 0.1], [0, 0, 1], hard));
	});

	test("its settings are kept in range", () => {
		expect(toon({ toonSteps: 9, toonSoftness: 3, toonHighlight: -1, toonOutline: -2, toonShade: "red" })).toMatchObject({ steps: 5, softness: 1, highlight: 0, outline: 0, shade: "#7d82c4" });
		expect(toon({ toonSteps: 1.6 }).steps).toBe(2);
		expect(model3dState({ modelShading: "toon" }).shading).toBe("toon");
		expect(model3dState({ modelShading: "cel" }).shading).toBe("file");
	});

	test("the shader patch finds its places in three.js's basic material and declares what it uses", () => {
		const shader = { vertexShader: ShaderLib.basic.vertexShader, fragmentShader: ShaderLib.basic.fragmentShader, uniforms: {} as Record<string, unknown> };
		const uniforms = { toonLightDir: { value: 1 }, toonSteps: { value: 1 }, toonHalfSoft: { value: 1 }, toonShade: { value: 1 }, toonHighlight: { value: 1 }, toonLightColor: { value: 1 } };
		patchToonShader(shader, uniforms as never);
		expect(shader.vertexShader).toContain("vToonNormal = transformedNormal;");
		expect(shader.vertexShader.indexOf("#include <defaultnormal_vertex>")).toBeLessThan(shader.vertexShader.indexOf("vToonNormal = transformedNormal;"));
		expect(shader.vertexShader).toContain("vToonView = - mvPosition.xyz;");
		expect(shader.fragmentShader).toContain("uniform vec3 toonShade;");
		expect(shader.fragmentShader.indexOf("toonColor")).toBeGreaterThan(shader.fragmentShader.indexOf("#include <color_fragment>"));
		expect(Object.keys(shader.uniforms).sort()).toEqual(Object.keys(uniforms).sort());
		expect(() => patchToonShader({ vertexShader: "", fragmentShader: "", uniforms: {} }, uniforms as never)).toThrow("three.js shader has no");
	});

	test("meshes go on toon copies of their materials, switch between flat and toon, and go back to their own", () => {
		const own = new MeshStandardMaterial({ color: 0x336699 });
		const geometry = new BufferGeometry().setAttribute("position", new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
		const mesh = new Mesh<BufferGeometry, Material>(geometry, own);
		const root = new Group().add(mesh);
		applyShading(root, model3dState({ modelShading: "toon" }));
		const toonCopy = mesh.material as MeshBasicMaterial;
		expect(toonCopy).toBeInstanceOf(MeshBasicMaterial);
		expect(toonCopy.customProgramCacheKey()).toBe("bopcut-toon-light");
		expect(toonCopy.color.toArray()).toEqual(own.color.toArray());
		// A mesh stored without normals gets them: toon light follows the surface.
		expect(geometry.getAttribute("normal")).toBeDefined();
		applyShading(root, model3dState({ modelShading: "flat" }));
		const flatCopy = mesh.material as MeshBasicMaterial;
		expect(flatCopy.customProgramCacheKey()).toBe("bopcut-flat-light");
		applyShading(root, model3dState({ modelShading: "toon", toonSteps: 4 }));
		expect(mesh.material).toBe(toonCopy);
		applyShading(root, model3dState({}));
		expect(mesh.material).toBe(own);
		const released = releaseShading(root);
		expect(released).toHaveLength(2);
		expect(released).toEqual(expect.arrayContaining([toonCopy, flatCopy]));
	});
});

describe("toon outlines", () => {
	test("the outline's shader pushes back faces out along the normal by a width in pixels", () => {
		const shader = { vertexShader: ShaderLib.basic.vertexShader, uniforms: {} as Record<string, unknown> };
		patchOutlineShader(shader, { outlineHalfSize: { value: 1 }, outlineWidth: { value: 1 } } as never);
		expect(shader.vertexShader).toContain("uniform vec2 outlineHalfSize;");
		expect(shader.vertexShader.indexOf("#include <beginnormal_vertex>")).toBeLessThan(shader.vertexShader.indexOf("#include <begin_vertex>"));
		expect(shader.vertexShader.indexOf("gl_Position.xy +=")).toBeGreaterThan(shader.vertexShader.indexOf("#include <project_vertex>"));
		expect(Object.keys(shader.uniforms).sort()).toEqual(["outlineHalfSize", "outlineWidth"]);
		expect(() => patchOutlineShader({ vertexShader: "", uniforms: {} }, {} as never)).toThrow("three.js shader has no");
	});

	test("transparent and cut-out materials, and those turned off in their extras, get no outline", () => {
		expect(outlined(new MeshBasicMaterial())).toBe(true);
		expect(outlined(new MeshBasicMaterial({ transparent: true, opacity: 0.4 }))).toBe(false);
		expect(outlined(new MeshBasicMaterial({ alphaTest: 0.5 }))).toBe(false);
		const off = new MeshBasicMaterial();
		off.userData.outline = false;
		expect(outlined(off)).toBe(false);
	});

	test("the outline pass draws over the picture with outline materials, then puts every material back", () => {
		const solid = new MeshBasicMaterial();
		const glass = new MeshBasicMaterial({ transparent: true, opacity: 0.5 });
		const box = new Mesh(new BoxGeometry(), solid);
		const shadow = new Mesh(new BoxGeometry(), glass);
		const parts = new Mesh(new BoxGeometry(), [solid, glass]);
		const line = new Line(new BufferGeometry());
		const root = new Group().add(box, shadow, parts, line);
		const seen: unknown[] = [];
		const renderer = {
			autoClear: true,
			render() {
				const material = box.material as MeshBasicMaterial;
				seen.push(renderer.autoClear, material.side === BackSide, material.color.getHexString(), (shadow.material as Material).visible,
					(parts.material as Material[]).map((m) => m.visible), line.visible);
			},
		};
		drawOutlines({ renderer: renderer as never, scene: root as never, camera: null as never, root, width: 0, color: "#ff0000", size: [100, 100] });
		expect(seen).toEqual([]);
		drawOutlines({ renderer: renderer as never, scene: root as never, camera: null as never, root, width: 3, color: "#ff0000", size: [100, 100] });
		expect(seen).toEqual([false, true, "ff0000", false, [true, false], false]);
		expect([box.material, shadow.material, parts.material, line.visible, renderer.autoClear]).toEqual([solid, glass, [solid, glass], true, true]);
	});
});
