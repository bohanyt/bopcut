import { describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { blockyParts, buildBlockyCharacter, pngIsWhole, pngSize } from "./blocky-character";
import { type Rgb, findFace, readSkin } from "./skin-face";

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

/** A real skin with a face: hair on top and at the sides, eyes in white and dark. */
function painted({ eyeRows = [4], eyeColumns = [1, 2], beard = false }: { eyeRows?: number[]; eyeColumns?: number[]; beard?: boolean } = {}): Uint8Array {
	const raw = new Uint8Array((64 * 4 + 1) * 64);
	const paint = (column: number, row: number, color: Rgb) => raw.set([...color, 255], (8 + row) * 257 + 1 + (8 + column) * 4);
	for (let row = 0; row < 8; row++) for (let column = 0; column < 8; column++) paint(column, row, row < 2 || (row < 5 && (column === 0 || column === 7)) || (beard && row > 5) ? [40, 26, 20] : [224, 172, 130]);
	for (const row of eyeRows) for (const column of eyeColumns) for (const x of [column, 7 - column]) paint(x, row, column === eyeColumns[0] && eyeColumns.length > 1 ? [255, 255, 255] : [30, 60, 90]);
	const data = deflateSync(raw), bytes = new Uint8Array(33 + 12 + data.length + 12), view = new DataView(bytes.buffer);
	bytes.set(png(64, 64).slice(0, 33));
	bytes.set([8, 6, 0, 0, 0], 24);
	view.setUint32(33, data.length);
	bytes.set([0x49, 0x44, 0x41, 0x54], 37);
	bytes.set(data, 41);
	bytes.set([0x49, 0x45, 0x4e, 0x44], 41 + data.length + 4 + 4);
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
		const names = json.nodes.map((node: { name?: string }) => node.name);
		expect(names.filter(Boolean)).toEqual(["Character", "Body", "Chest", "Head", "ArmR", "ForearmR", "HandR", "ArmL", "ForearmL", "HandL", "LegR", "ShinR", "LegL", "ShinL"]);
		const node = (name: string) => json.nodes[names.indexOf(name)];
		const below = (name: string) => (node(name).children ?? []).map((i: number) => names[i]).filter(Boolean);
		expect(below("Character")).toEqual(["Body", "LegR", "LegL"]);
		expect([below("Body"), below("Chest"), below("ArmR"), below("ForearmR"), below("LegL")]).toEqual([["Chest"], ["Head", "ArmR", "ArmL"], ["ForearmR"], ["HandR"], ["ShinL"]]);
		// The head turns at the neck: 6 skin pixels above the chest's joint in the middle of the body.
		expect(node("Head").translation).toEqual([0, 6 / 16, 0]);
		expect(node("ArmR").translation).toEqual([-6 / 16, 4 / 16, 0]);
		expect(node("ShinR").translation).toEqual([0, -6 / 16, 0]);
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
		const head = json.meshes[json.nodes.find((node: { name: string }) => node.name === "Head").mesh];
		const uvAccessor = json.accessors[head.primitives[0].attributes.TEXCOORD_0];
		const view = json.bufferViews[uvAccessor.bufferView];
		const uv = new Float32Array(bin.buffer.slice(bin.byteOffset + view.byteOffset, bin.byteOffset + view.byteOffset + view.byteLength));
		// The first face written is the front: bottom-left, bottom-right, top-right, top-left.
		expect([...uv.slice(0, 8)].map((value) => value * 64)).toEqual([8, 16, 16, 16, 16, 8, 8, 8]);
	});

	test("the body, arms and legs bend at their second joint: what is past it follows that one, and the skin meets at every row", () => {
		const { json, bin } = readGlb(buildBlockyCharacter(png(64, 64)));
		const floats = (index: number, size: number) => {
			const accessor = json.accessors[index], view = json.bufferViews[accessor.bufferView];
			const all = [...new Float32Array(bin.buffer.slice(bin.byteOffset + view.byteOffset, bin.byteOffset + view.byteOffset + view.byteLength))];
			return Array.from({ length: accessor.count }, (_, i) => all.slice(i * size, i * size + size));
		};
		const joints = json.skins.map((skin: { joints: number[] }) => skin.joints.map((i) => json.nodes[i].name));
		expect(joints).toEqual([["Body", "Chest"], ["ArmR", "ForearmR"], ["ArmL", "ForearmL"], ["LegR", "ShinR"], ["LegL", "ShinL"]]);
		json.nodes.filter((node: { skin?: number }) => node.skin !== undefined).forEach((node: { mesh: number; skin: number }) => {
			const up = node.skin === 0, bend = node.skin === 0 || node.skin < 3 ? 18 / 16 : 6 / 16;
			for (const { attributes } of json.meshes[node.mesh].primitives) {
				const at = floats(attributes.POSITION, 3), weights = floats(attributes.WEIGHTS_0, 4);
				at.forEach(([, y], i) => {
					expect(weights[i][0] + weights[i][1]).toBeCloseTo(1, 5);
					if (Math.abs(y - bend) > 0.21) expect(weights[i][1]).toBe(y > bend === up ? 1 : 0);
				});
			}
			// Each joint starts from where it stands.
			const inverse = floats(json.skins[node.skin].inverseBindMatrices, 16);
			expect(inverse[1][13]).toBeCloseTo(-bend, 5);
		});
	});

	test("the face of the skin: a mouth, eyelids over its eyes and brows, inside the head until they come forward", () => {
		const { json } = readGlb(buildBlockyCharacter(painted()));
		const node = (name: string) => json.nodes.find((each: { name?: string }) => each.name === name);
		expect(node("Head").children.map((i: number) => json.nodes[i].name)).toEqual(["Mouth", "Mouth_Happy", "Mouth_Sad", "Mouth_O", "Eyelids", "BrowR", "BrowL"]);
		// Behind the front of the head (4 pixels from its middle), and in front of it one pixel further.
		for (const name of ["Mouth", "Mouth_Happy", "Mouth_Sad", "Mouth_O", "Eyelids", "BrowR", "BrowL"]) {
			expect(node(name).translation[2]).toBeLessThan(4 / 16);
			expect(node(name).translation[2] + 1 / 16).toBeGreaterThan(4 / 16);
		}
		expect(node("BrowR").translation[0]).toBeLessThan(0);
		expect(node("BrowL").translation[0]).toBeCloseTo(-node("BrowR").translation[0], 6);
		const { min, max } = json.accessors[json.meshes[node("Eyelids").mesh].primitives[0].attributes.POSITION];
		expect([min[0], max[0], max[1] - min[1]].map((value) => value * 16)).toEqual([-3, 3, 1]);
		// A skin whose picture cannot be read has none.
		expect(JSON.stringify(readGlb(buildBlockyCharacter(png(64, 64))).json)).not.toContain("Eyelids");
	});

	test("the eyes are found where the skin has them, also two rows high, beside hair and over a beard", () => {
		const eyes = (skin: Uint8Array) => findFace(readSkin(skin)!).eyes;
		expect(eyes(painted())).toEqual({ row: 4, rows: 1, left: 1, right: 5, columns: 2 });
		expect(eyes(painted({ eyeRows: [3, 4], eyeColumns: [2] }))).toEqual({ row: 3, rows: 2, left: 2, right: 5, columns: 1 });
		expect(eyes(painted({ eyeRows: [5], beard: true }))).toMatchObject({ row: 5, rows: 1 });
		// No eyes to be seen: the usual place.
		expect(eyes(painted({ eyeRows: [] }))).toEqual({ row: 4, rows: 1, left: 1, right: 5, columns: 2 });
		const face = findFace(readSkin(painted())!);
		expect(face.skin).toEqual([224, 172, 130]);
		expect(face.hair).toEqual([40, 26, 20]);
	});

	test("only PNG skins of 64 × 64 or 64 × 32", () => {
		expect(pngSize(png(64, 32))).toEqual({ width: 64, height: 32 });
		expect(pngSize(new Uint8Array(30))).toBeNull();
		expect(() => buildBlockyCharacter(new Uint8Array(40))).toThrow("the skin must be a PNG");
		expect(() => buildBlockyCharacter(png(128, 128))).toThrow("must be 64 × 64");
		expect(readGlb(buildBlockyCharacter(png(64, 32))).json.skins).toHaveLength(5);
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
