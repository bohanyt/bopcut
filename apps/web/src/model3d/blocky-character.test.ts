import { describe, expect, test } from "bun:test";
import { blockyParts, buildBlockyCharacter, pngIsWhole, pngSize } from "./blocky-character";

/** A minimal PNG of the given size: its header, one (empty) picture data chunk and its end. The builder only reads the chunks and embeds the bytes. */
function png(width: number, height: number, { pixels = true } = {}): Uint8Array {
	const bytes = new Uint8Array(33 + (pixels ? 12 : 0) + 12);
	bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
	const view = new DataView(bytes.buffer);
	view.setUint32(16, width);
	view.setUint32(20, height);
	let at = 33;
	if (pixels) {
		bytes.set([0x49, 0x44, 0x41, 0x54], at + 4); // IDAT, length 0
		at += 12;
	}
	bytes.set([0x49, 0x45, 0x4e, 0x44], at + 4); // IEND
	return bytes;
}

/** The GLB's JSON and binary chunks. */
function readGlb(glb: Uint8Array) {
	const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
	expect(view.getUint32(0, true)).toBe(0x46546c67);
	expect(view.getUint32(8, true)).toBe(glb.length);
	const jsonLength = view.getUint32(12, true);
	const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength)));
	const bin = glb.subarray(28 + jsonLength);
	return { json, bin };
}

describe("blocky characters from a skin", () => {
	test("the standard proportions, slim arms, and pivots at the neck, shoulders and hips", () => {
		const parts = blockyParts();
		const size = (name: string) => parts.find((part) => part.name === name)!.boxes[0].size;
		expect([size("Head"), size("Body"), size("ArmR"), size("LegL")]).toEqual([[8, 8, 8], [8, 12, 4], [4, 12, 4], [4, 12, 4]]);
		expect(blockyParts({ slim: true }).find((part) => part.name === "ArmL")!.boxes[0].size).toEqual([3, 12, 4]);
		expect(parts.find((part) => part.name === "Head")!.pivot).toEqual([0, 24, 0]);
		expect(parts.find((part) => part.name === "LegR")!.pivot).toEqual([-2, 12, 0]);
		// The older 64 × 32 layout: left limbs reuse the right ones and only the head has an outer layer.
		const legacy = blockyParts({ legacy: true });
		expect(legacy.find((part) => part.name === "ArmL")!.boxes.map((box) => box.uv)).toEqual([[40, 16]]);
		expect(legacy.find((part) => part.name === "Head")!.boxes).toHaveLength(2);
	});

	test("the GLB: named parts in a body hierarchy, pivots as node offsets, crisp see-through skin", () => {
		const { json } = readGlb(buildBlockyCharacter(png(64, 64)));
		const names = json.nodes.map((node: { name: string }) => node.name);
		expect(names).toEqual(["Character", "Body", "Head", "ArmR", "ArmL", "LegR", "LegL"]);
		const node = (name: string) => json.nodes[names.indexOf(name)];
		expect(node("Body").children.map((i: number) => names[i])).toEqual(["Head", "ArmR", "ArmL"]);
		expect(node("Character").children.map((i: number) => names[i])).toEqual(["Body", "LegR", "LegL"]);
		// The head turns at the neck: 12 skin pixels above the body's pivot at the hips.
		expect(node("Head").translation).toEqual([0, 12 / 16, 0]);
		expect(node("ArmR").translation).toEqual([-6 / 16, 10 / 16, 0]);
		expect(json.samplers[0]).toMatchObject({ magFilter: 9728, minFilter: 9728 });
		expect(json.materials.map((material: { alphaMode: string }) => material.alphaMode)).toEqual(["MASK", "MASK"]);
		expect(json.images[0].mimeType).toBe("image/png");
		// Every part has its skin and an outer layer (the head's hat, the body's jacket...).
		expect(json.meshes.every((mesh: { primitives: unknown[] }) => mesh.primitives.length === 2)).toBe(true);
	});

	test("the lights of a 3D scene reach it: no unlit material, and a normal straight out of every face", () => {
		const { json, bin } = readGlb(buildBlockyCharacter(png(64, 64)));
		expect(JSON.stringify(json)).not.toContain("KHR_materials_unlit");
		const read = (index: number) => {
			const accessor = json.accessors[index], view = json.bufferViews[accessor.bufferView];
			return new Float32Array(bin.buffer.slice(bin.byteOffset + view.byteOffset, bin.byteOffset + view.byteOffset + view.byteLength));
		};
		for (const mesh of json.meshes) for (const { attributes } of mesh.primitives) {
			const pos = read(attributes.POSITION), normal = read(attributes.NORMAL);
			expect(normal).toHaveLength(pos.length);
			for (let i = 0; i < pos.length; i += 12) {
				const at = (k: number) => [0, 1, 2].map((axis) => pos[i + k * 3 + axis]);
				const [a, b, c] = [at(0), at(1), at(2)], u = b.map((value, k) => value - a[k]), v = c.map((value, k) => value - a[k]);
				const out = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], length = Math.hypot(...out);
				out.forEach((value, k) => expect(normal[i + k]).toBeCloseTo(value / length, 5));
			}
		}
	});

	test("the head's front face takes the front square of the head's unwrap (8..16 across, 8..16 down)", () => {
		const { json, bin } = readGlb(buildBlockyCharacter(png(64, 64)));
		const head = json.meshes[json.nodes.findIndex((node: { name: string }) => node.name === "Head") - 1];
		const uvAccessor = json.accessors[head.primitives[0].attributes.TEXCOORD_0];
		const view = json.bufferViews[uvAccessor.bufferView];
		const uv = new Float32Array(bin.buffer.slice(bin.byteOffset + view.byteOffset, bin.byteOffset + view.byteOffset + view.byteLength));
		// The first face written is the front: bottom-left, bottom-right, top-right, top-left.
		expect([...uv.slice(0, 8)].map((value) => value * 64)).toEqual([8, 16, 16, 16, 16, 8, 8, 8]);
	});

	test("only PNG skins of 64 × 64 or 64 × 32", () => {
		expect(pngSize(png(64, 32))).toEqual({ width: 64, height: 32 });
		expect(pngSize(new Uint8Array(30))).toBeNull();
		expect(() => buildBlockyCharacter(new Uint8Array(40))).toThrow("the skin must be a PNG");
		expect(() => buildBlockyCharacter(png(128, 128))).toThrow("must be 64 × 64");
		expect(readGlb(buildBlockyCharacter(png(64, 32))).json.nodes).toHaveLength(7);
	});

	test("a skin with a header but no picture data, or cut off, is refused instead of drawing a blank unwrap", () => {
		expect(pngIsWhole(png(64, 64))).toBe(true);
		expect(pngIsWhole(png(64, 64, { pixels: false }))).toBe(false);
		expect(pngIsWhole(png(64, 64).slice(0, 33))).toBe(false);
		expect(pngIsWhole(png(64, 64).slice(0, 50))).toBe(false);
		expect(() => buildBlockyCharacter(png(64, 64).slice(0, 33))).toThrow("the skin PNG is cut off or has no picture data");
		expect(() => buildBlockyCharacter(png(64, 64, { pixels: false }))).toThrow("no picture data");
	});
});
