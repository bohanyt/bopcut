// Writes a small GLB from geometry made by code: vertices, indices and pictures go into one binary chunk.

/** Flat lists: three numbers a vertex for places and normals, two for the texture. */
export type Geometry = { pos: number[]; normal: number[]; uv: number[]; idx: number[] };
export const emptyGeometry = (): Geometry => ({ pos: [], normal: [], uv: [], idx: [] });

const VERTICES = 34962, INDICES = 34963, FLOAT = 5126, BYTE = 5121, UINT = 5125;

export class GlbWriter {
	readonly accessors: Record<string, unknown>[] = [];
	private readonly views: { byteOffset: number; byteLength: number; target?: number }[] = [];
	private readonly chunks: Uint8Array[] = [];
	private offset = 0;

	view(bytes: Uint8Array, target?: number): number {
		this.views.push({ byteOffset: this.offset, byteLength: bytes.byteLength, ...(target ? { target } : {}) });
		this.chunks.push(bytes);
		this.offset += Math.ceil(bytes.byteLength / 4) * 4;
		return this.views.length - 1;
	}

	private accessor(value: Record<string, unknown>): number {
		this.accessors.push(value);
		return this.accessors.length - 1;
	}

	/** Matrices are for skins, which are no vertex data. */
	floats(values: readonly number[], type: "VEC2" | "VEC3" | "VEC4" | "MAT4", more: object = {}): number {
		const size = { VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
		return this.accessor({ bufferView: this.view(new Uint8Array(new Float32Array(values).buffer), type === "MAT4" ? undefined : VERTICES), componentType: FLOAT, count: values.length / size, type, ...more });
	}

	/** Four numbers a vertex, 0 to 255, read as 0 to 1. */
	bytes(values: readonly number[]): number {
		return this.accessor({ bufferView: this.view(new Uint8Array(values), VERTICES), componentType: BYTE, normalized: true, count: values.length / 4, type: "VEC4" });
	}

	/** `second`: how far each vertex follows the second joint of a skin with two (the first has the rest). `shade`: how light each vertex is, 0 to 255. */
	primitive({ pos, normal, uv, idx }: Geometry, material: number, second?: readonly number[], shade?: readonly number[]) {
		const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
		new Float32Array(pos).forEach((value, i) => { min[i % 3] = Math.min(min[i % 3], value); max[i % 3] = Math.max(max[i % 3], value); });
		const attributes: Record<string, number> = { POSITION: this.floats(pos, "VEC3", { min, max }), NORMAL: this.floats(normal, "VEC3"), TEXCOORD_0: this.floats(uv, "VEC2") };
		if (second) {
			attributes.JOINTS_0 = this.accessor({ bufferView: this.view(new Uint8Array(second.flatMap(() => [0, 1, 0, 0])), VERTICES), componentType: BYTE, count: second.length, type: "VEC4" });
			attributes.WEIGHTS_0 = this.floats(second.flatMap((share) => [1 - share, share, 0, 0]), "VEC4");
		}
		if (shade) attributes.COLOR_0 = this.accessor({ bufferView: this.view(new Uint8Array(shade.flatMap((value) => [value, value, value, 255])), VERTICES), componentType: BYTE, normalized: true, count: shade.length, type: "VEC4" });
		const indices = this.accessor({ bufferView: this.view(new Uint8Array(new Uint32Array(idx).buffer), INDICES), componentType: UINT, count: idx.length, type: "SCALAR" });
		return { attributes, indices, material };
	}

	/** Everything written so far, one after another, and where each view of it is. */
	data(): { data: Uint8Array; views: { buffer: 0; byteOffset: number; byteLength: number; target?: number }[] } {
		const data = new Uint8Array(this.offset);
		for (const [i, chunk] of this.chunks.entries()) data.set(chunk, this.views[i].byteOffset);
		return { data, views: this.views.map((view) => ({ buffer: 0, ...view })) };
	}

	/** The file: `json` is the glTF without its accessors and buffers. */
	finish(json: Record<string, unknown>): Uint8Array {
		const { data, views } = this.data();
		return glbOf({ ...json, accessors: this.accessors, buffers: [{ byteLength: this.offset }], bufferViews: views }, data);
	}
}

/** A GLB from its whole glTF JSON and its binary data. */
export function glbOf(json: object, data: Uint8Array): Uint8Array {
	const text = new TextEncoder().encode(JSON.stringify(json)), whole = (length: number) => Math.ceil(length / 4) * 4, start = 20 + whole(text.length);
	const glb = new Uint8Array(start + 8 + whole(data.length)), view = new DataView(glb.buffer);
	view.setUint32(0, 0x46546c67, true);
	view.setUint32(4, 2, true);
	view.setUint32(8, glb.length, true);
	view.setUint32(12, start - 20, true);
	view.setUint32(16, 0x4e4f534a, true);
	glb.fill(0x20, 20, start);
	glb.set(text, 20);
	view.setUint32(start, whole(data.length), true);
	view.setUint32(start + 4, 0x004e4942, true);
	glb.set(data, start + 8);
	return glb;
}

/** Linear color factors of an sRGB color, as glTF materials take them. */
export const linearColor = (rgb: readonly number[]): number[] => rgb.map((value) => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
