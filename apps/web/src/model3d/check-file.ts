// Stable messages: error-details.ts translates them where people see them.
export const MODEL_DAMAGED = "The 3D model file is incomplete or damaged";
export const MODEL_NOT_GLTF2 = "This is not a glTF 2.0 model";
export const MODEL_EXTERNAL = "glTF resources must be embedded; use GLB or a self-contained glTF";
export const MODEL_TOO_LARGE = "The 3D model declares more geometry than can be drawn";

/**
 * Geometry and animation data a model may declare in all. The loader allocates every accessor in
 * full, also one with no bytes behind it in the file (all zeros, or sparse), so a small file could
 * otherwise ask the browser for gigabytes. A detailed model (millions of triangles) stays far below.
 */
export const MAX_MODEL_ACCESSOR_BYTES = 512 * 1024 * 1024;
const ACCESSOR_COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const COMPONENT_BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

const GLB_MAGIC = 0x46546c67; // "glTF"
const JSON_CHUNK = 0x4e4f534a; // "JSON"
const BIN_CHUNK = 0x004e4942; // "BIN\0"
const HEADER_BYTES = 12;
const CHUNK_HEADER_BYTES = 8;

type GltfJson = {
	asset?: { version?: unknown };
	buffers?: { uri?: unknown; byteLength?: unknown }[];
	images?: { uri?: unknown; bufferView?: unknown; mimeType?: unknown }[];
	bufferViews?: { buffer?: unknown; byteOffset?: unknown; byteLength?: unknown }[];
	accessors?: { count?: unknown; type?: unknown; componentType?: unknown; sparse?: { count?: unknown } }[];
};

/** What the check found that does not stop the import. */
export type ModelFileReport = {
	/** Embedded pictures (textures) the browser could not decode: the model is drawn without them. */
	unreadableImages: number;
};

function parseJson(text: string): GltfJson {
	try {
		const json: unknown = JSON.parse(text);
		if (json && typeof json === "object" && !Array.isArray(json)) return json as GltfJson;
	} catch {
		// Falls through to the same answer as a JSON value that is not an object.
	}
	throw new Error(MODEL_DAMAGED);
}

/** The bytes the model's accessors make the loader allocate (an accessor's sparse part adds its own). */
export function declaredAccessorBytes(json: GltfJson): number {
	let total = 0;
	for (const accessor of Array.isArray(json.accessors) ? json.accessors : []) {
		const size = (ACCESSOR_COMPONENTS[String(accessor?.type)] ?? 0) * (COMPONENT_BYTES[Number(accessor?.componentType)] ?? 0);
		const count = (value: unknown) => (typeof value === "number" && value > 0 ? value : 0);
		total += count(accessor?.count) * size + count(accessor?.sparse?.count) * (size + 4);
	}
	return total;
}

function checkGltfJson(json: GltfJson): void {
	if (typeof json.asset?.version !== "string" || !json.asset.version.startsWith("2.")) throw new Error(MODEL_NOT_GLTF2);
	for (const resource of [...(json.buffers ?? []), ...(json.images ?? [])]) {
		if (typeof resource?.uri === "string" && !resource.uri.startsWith("data:")) throw new Error(MODEL_EXTERNAL);
	}
	if (declaredAccessorBytes(json) > MAX_MODEL_ACCESSOR_BYTES) throw new Error(MODEL_TOO_LARGE);
}

/**
 * The same checks on a model's bytes right before they are drawn, for models that did not come through
 * an import (an agent's bundle, a project from elsewhere). A GLB whose header cannot be read is left
 * to the loader, which reports it.
 */
export function checkModelData(data: ArrayBuffer, name: string): void {
	if (/\.gltf$/i.test(name)) return checkGltfJson(parseJson(new TextDecoder().decode(data)));
	if (data.byteLength < HEADER_BYTES + CHUNK_HEADER_BYTES) return;
	const header = new DataView(data, 0, HEADER_BYTES + CHUNK_HEADER_BYTES);
	const jsonEnd = HEADER_BYTES + CHUNK_HEADER_BYTES + header.getUint32(12, true);
	if (header.getUint32(0, true) !== GLB_MAGIC || header.getUint32(16, true) !== JSON_CHUNK || jsonEnd > data.byteLength) return;
	checkGltfJson(parseJson(new TextDecoder().decode(new Uint8Array(data, HEADER_BYTES + CHUNK_HEADER_BYTES, jsonEnd - HEADER_BYTES - CHUNK_HEADER_BYTES))));
}

/** Decodes one picture; false when the browser cannot. Without a decoder (tests, a worker) it is not checked. */
async function decodes(blob: Blob): Promise<boolean> {
	if (typeof createImageBitmap !== "function") return true;
	try {
		const bitmap = await createImageBitmap(blob);
		bitmap.close();
		return true;
	} catch {
		return false;
	}
}

/** Counts the embedded pictures that do not decode (a skin with a header but no pixels draws as a flat white unwrap). */
async function unreadableImages({ json, read }: { json: GltfJson; read: (view: number) => Promise<Blob | null> }): Promise<number> {
	let unreadable = 0;
	for (const image of json.images ?? []) {
		const type = typeof image.mimeType === "string" ? image.mimeType : "";
		let blob: Blob | null = null;
		if (typeof image.uri === "string" && image.uri.startsWith("data:")) {
			blob = await fetch(image.uri).then((response) => response.blob(), () => null);
		} else if (typeof image.bufferView === "number") {
			blob = await read(image.bufferView);
			if (blob && type) blob = new Blob([blob], { type });
		}
		if (!blob || !(await decodes(blob))) unreadable += 1;
	}
	return unreadable;
}

/**
 * Checks a glTF or GLB file before it becomes media, so a truncated or damaged model fails at
 * import with a message instead of in the preview. A GLB is checked by its headers, its JSON and
 * its embedded pictures; the geometry is read when the model is drawn.
 */
export async function checkModelFile(file: File): Promise<ModelFileReport> {
	if (/\.gltf$/i.test(file.name)) {
		const json = parseJson(await file.text());
		checkGltfJson(json);
		// A self-contained glTF keeps its pictures in data URIs; buffer views need the buffers decoded too.
		return { unreadableImages: await unreadableImages({ json, read: async () => null }) };
	}
	if (file.size < HEADER_BYTES + CHUNK_HEADER_BYTES) throw new Error(MODEL_DAMAGED);
	const header = new DataView(await file.slice(0, HEADER_BYTES + CHUNK_HEADER_BYTES).arrayBuffer());
	if (header.getUint32(0, true) !== GLB_MAGIC) throw new Error(MODEL_DAMAGED);
	if (header.getUint32(4, true) !== 2) throw new Error(MODEL_NOT_GLTF2);
	// The length the file says it has: a cut-off download is shorter.
	const length = header.getUint32(8, true);
	if (length > file.size || length < HEADER_BYTES + CHUNK_HEADER_BYTES) throw new Error(MODEL_DAMAGED);
	const jsonLength = header.getUint32(12, true);
	const jsonEnd = HEADER_BYTES + CHUNK_HEADER_BYTES + jsonLength;
	if (header.getUint32(16, true) !== JSON_CHUNK || jsonEnd > length) throw new Error(MODEL_DAMAGED);
	const json = parseJson(new TextDecoder().decode(await file.slice(HEADER_BYTES + CHUNK_HEADER_BYTES, jsonEnd).arrayBuffer()));
	checkGltfJson(json);

	let binLength = 0;
	const binStart = jsonEnd + CHUNK_HEADER_BYTES;
	if (jsonEnd + CHUNK_HEADER_BYTES <= length) {
		const chunk = new DataView(await file.slice(jsonEnd, jsonEnd + CHUNK_HEADER_BYTES).arrayBuffer());
		const chunkLength = chunk.getUint32(0, true);
		if (jsonEnd + CHUNK_HEADER_BYTES + chunkLength > length) throw new Error(MODEL_DAMAGED);
		if (chunk.getUint32(4, true) === BIN_CHUNK) binLength = chunkLength;
	}
	// The first buffer without a uri is the BIN chunk: the bytes the model says it needs must be there.
	const stored = json.buffers?.[0];
	if (stored && stored.uri === undefined && (typeof stored.byteLength !== "number" || stored.byteLength > binLength)) {
		throw new Error(MODEL_DAMAGED);
	}
	const read = async (index: number) => {
		const view = json.bufferViews?.[index];
		const offset = typeof view?.byteOffset === "number" ? view.byteOffset : 0;
		const size = view?.byteLength;
		if (!view || (view.buffer ?? 0) !== 0 || typeof size !== "number" || offset + size > binLength) return null;
		return file.slice(binStart + offset, binStart + offset + size);
	};
	return { unreadableImages: await unreadableImages({ json, read }) };
}
