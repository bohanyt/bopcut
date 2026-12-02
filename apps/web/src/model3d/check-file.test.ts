import { expect, test } from "bun:test";
import { checkModelFile, MODEL_DAMAGED, MODEL_EXTERNAL, MODEL_NOT_GLTF2 } from "./check-file";

/** A GLB with a JSON chunk and a BIN chunk, laid out as the spec says (4-byte aligned chunks). */
function glb({ json, bin = new Uint8Array(8), version = 2, magic = 0x46546c67 }: {
	json: object; bin?: Uint8Array<ArrayBuffer> | null; version?: number; magic?: number;
}): Uint8Array<ArrayBuffer> {
	const pad = (bytes: Uint8Array<ArrayBuffer>, fill: number) => {
		const out = new Uint8Array(Math.ceil(bytes.length / 4) * 4).fill(fill);
		out.set(bytes);
		return out;
	};
	const jsonBytes = pad(new TextEncoder().encode(JSON.stringify(json)), 0x20);
	const binBytes = bin ? pad(bin, 0) : null;
	const length = 12 + 8 + jsonBytes.length + (binBytes ? 8 + binBytes.length : 0);
	const out = new Uint8Array(length);
	const view = new DataView(out.buffer);
	view.setUint32(0, magic, true);
	view.setUint32(4, version, true);
	view.setUint32(8, length, true);
	view.setUint32(12, jsonBytes.length, true);
	view.setUint32(16, 0x4e4f534a, true);
	out.set(jsonBytes, 20);
	if (binBytes) {
		const at = 20 + jsonBytes.length;
		view.setUint32(at, binBytes.length, true);
		view.setUint32(at + 4, 0x004e4942, true);
		out.set(binBytes, at + 8);
	}
	return out;
}
const asset = { asset: { version: "2.0" }, buffers: [{ byteLength: 8 }] };
const file = (bytes: Uint8Array<ArrayBuffer> | string, name = "model.glb") => new File([bytes], name);
const failure = async (model: File) => {
	try {
		const report = await checkModelFile(model);
		expect(report).toEqual({ unreadableImages: 0 });
		return null;
	} catch (error) {
		return (error as Error).message;
	}
};

test("a whole GLB and a self-contained glTF pass", async () => {
	expect(await failure(file(glb({ json: asset })))).toBeNull();
	expect(await failure(file(glb({ json: { asset: { version: "2.0" } }, bin: null })))).toBeNull();
	const embedded = { asset: { version: "2.0" }, buffers: [{ byteLength: 4, uri: "data:application/octet-stream;base64,AAAAAA==" }] };
	expect(await failure(file(JSON.stringify(embedded), "model.gltf"))).toBeNull();
});

test("a GLB cut off after 40 bytes, or cut inside its geometry, is damaged", async () => {
	const whole = glb({ json: asset, bin: new Uint8Array(64) });
	expect(await failure(file(whole.slice(0, 40)))).toBe(MODEL_DAMAGED);
	expect(await failure(file(whole.slice(0, whole.length - 16)))).toBe(MODEL_DAMAGED);
	expect(await failure(file(whole.slice(0, 12)))).toBe(MODEL_DAMAGED);
	// The JSON says the buffer is bigger than the BIN chunk holds.
	expect(await failure(file(glb({ json: { asset: { version: "2.0" }, buffers: [{ byteLength: 400 }] } })))).toBe(MODEL_DAMAGED);
});

test("other files named .glb, glTF 1.0, broken JSON and external files are refused with their reason", async () => {
	expect(await failure(file(glb({ json: asset, magic: 0x12345678 })))).toBe(MODEL_DAMAGED);
	expect(await failure(file(glb({ json: asset, version: 1 })))).toBe(MODEL_NOT_GLTF2);
	expect(await failure(file(glb({ json: { asset: { version: "1.0" } } })))).toBe(MODEL_NOT_GLTF2);
	expect(await failure(file("{ not json", "model.gltf"))).toBe(MODEL_DAMAGED);
	expect(await failure(file(JSON.stringify({ asset: { version: "2.0" }, images: [{ uri: "skin.png" }] }), "model.gltf"))).toBe(MODEL_EXTERNAL);
	expect(await failure(file(glb({ json: { ...asset, images: [{ uri: "skin.png" }] } })))).toBe(MODEL_EXTERNAL);
});

test("embedded pictures the browser cannot decode are counted, not refused: the model shows without them", async () => {
	const good = new Uint8Array([1, 2, 3, 4]);
	const bad = new Uint8Array([9, 9, 9, 9]);
	const bin = new Uint8Array(16);
	bin.set(good, 0);
	bin.set(bad, 8);
	const json = {
		asset: { version: "2.0" },
		buffers: [{ byteLength: 16 }],
		bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 4 }, { buffer: 0, byteOffset: 8, byteLength: 4 }, { buffer: 0, byteOffset: 12, byteLength: 40 }],
		images: [{ bufferView: 0, mimeType: "image/png" }, { bufferView: 1, mimeType: "image/png" }, { bufferView: 2, mimeType: "image/png" }, { uri: "data:image/png;base64,AQIDBA==" }],
	};
	const decoded: number[][] = [];
	const original = globalThis.createImageBitmap;
	globalThis.createImageBitmap = (async (blob: Blob) => {
		const bytes = [...new Uint8Array(await blob.arrayBuffer())];
		decoded.push(bytes);
		if (bytes[0] !== 1) throw new Error("The source image could not be decoded.");
		return { close() {} };
	}) as never;
	try {
		// The second picture does not decode, the third points past the BIN chunk; the data URI decodes.
		expect(await checkModelFile(file(glb({ json, bin })))).toEqual({ unreadableImages: 2 });
		expect(decoded).toEqual([[1, 2, 3, 4], [9, 9, 9, 9], [1, 2, 3, 4]]);
		decoded.length = 0;
		expect(await checkModelFile(file(JSON.stringify({ asset: { version: "2.0" }, images: [{ uri: "data:image/png;base64,CQkJCQ==" }] }), "model.gltf"))).toEqual({ unreadableImages: 1 });
	} finally {
		globalThis.createImageBitmap = original;
	}
});
