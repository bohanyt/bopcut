// Stable messages: error-details.ts translates them where people see them.
export const MODEL_DAMAGED = "The 3D model file is incomplete or damaged";
export const MODEL_NOT_GLTF2 = "This is not a glTF 2.0 model";
export const MODEL_EXTERNAL = "glTF resources must be embedded; use GLB or a self-contained glTF";

const GLB_MAGIC = 0x46546c67; // "glTF"
const JSON_CHUNK = 0x4e4f534a; // "JSON"
const BIN_CHUNK = 0x004e4942; // "BIN\0"
const HEADER_BYTES = 12;
const CHUNK_HEADER_BYTES = 8;

type GltfJson = {
	asset?: { version?: unknown };
	buffers?: { uri?: unknown; byteLength?: unknown }[];
	images?: { uri?: unknown }[];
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

function checkGltfJson(json: GltfJson): void {
	if (typeof json.asset?.version !== "string" || !json.asset.version.startsWith("2.")) throw new Error(MODEL_NOT_GLTF2);
	for (const resource of [...(json.buffers ?? []), ...(json.images ?? [])]) {
		if (typeof resource?.uri === "string" && !resource.uri.startsWith("data:")) throw new Error(MODEL_EXTERNAL);
	}
}

/**
 * Checks a glTF or GLB file before it becomes media, so a truncated or damaged model fails at
 * import with a message instead of in the preview. A GLB is checked by its headers and its JSON
 * only; the geometry and textures are read when the model is drawn.
 */
export async function checkModelFile(file: File): Promise<void> {
	if (/\.gltf$/i.test(file.name)) {
		checkGltfJson(parseJson(await file.text()));
		return;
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
}
