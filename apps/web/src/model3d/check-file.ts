import { modelFormat, type ModelFormat } from "@/media/media-utils";

// Stable messages: error-details.ts translates them where people see them.
export const MODEL_DAMAGED = "The 3D model file is incomplete or damaged";
export const MODEL_NOT_GLTF2 = "This is not a glTF 2.0 model";
export const MODEL_OLD_FBX = "This FBX is older than FBX 7 (2011)";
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
	extensionsUsed?: unknown;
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

/** The glTF extensions a model says it uses (compressed geometry or textures need their decoders). */
function extensionsUsed(json: GltfJson): string[] {
	return Array.isArray(json.extensionsUsed) ? json.extensionsUsed.filter((name): name is string => typeof name === "string") : [];
}

/**
 * The same checks on a model's bytes right before they are drawn, for models that did not come through
 * an import (an agent's bundle, a project from elsewhere). A GLB whose header cannot be read is left
 * to the loader, which reports it. Answers the glTF extensions the model uses (none for other formats).
 */
export function checkModelData(data: ArrayBuffer, name: string): string[] {
	const format = modelFormat(name);
	// The other formats have nothing to point outside the file that is read (see formats.ts).
	if (format && format !== "glb" && format !== "gltf") return [];
	let json: GltfJson;
	if (format === "gltf") json = parseJson(new TextDecoder().decode(data));
	else {
		if (data.byteLength < HEADER_BYTES + CHUNK_HEADER_BYTES) return [];
		const header = new DataView(data, 0, HEADER_BYTES + CHUNK_HEADER_BYTES);
		const jsonEnd = HEADER_BYTES + CHUNK_HEADER_BYTES + header.getUint32(12, true);
		if (header.getUint32(0, true) !== GLB_MAGIC || header.getUint32(16, true) !== JSON_CHUNK || jsonEnd > data.byteLength) return [];
		json = parseJson(new TextDecoder().decode(new Uint8Array(data, HEADER_BYTES + CHUNK_HEADER_BYTES, jsonEnd - HEADER_BYTES - CHUNK_HEADER_BYTES)));
	}
	checkGltfJson(json);
	return extensionsUsed(json);
}

/** The twelve bytes every KTX2 texture starts with ("«KTX 20»\r\n\x1A\n"). */
const KTX2_MAGIC = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * Decodes one picture; false when the browser cannot. A KTX2 texture is decoded by the model's own
 * transcoder when it is drawn, so only its header is checked. Without a decoder (tests, a worker) a
 * picture is not checked.
 */
async function decodes(blob: Blob): Promise<boolean> {
	if (blob.type === "image/ktx2") {
		const head = new Uint8Array(await blob.slice(0, KTX2_MAGIC.length).arrayBuffer());
		return KTX2_MAGIC.every((byte, index) => head[index] === byte);
	}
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
	const format = modelFormat(file.name);
	if (format && format !== "glb" && format !== "gltf") {
		await checkOtherModel(file, format);
		return { unreadableImages: 0 };
	}
	if (format === "gltf") {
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

/** An FBX file's version (7400 for FBX 7.4), from its start; Infinity when it does not say. */
function fbxVersion(head: Uint8Array, text: string): number {
	if (text.startsWith("Kaydara FBX Binary")) {
		return head.byteLength >= 27 ? new DataView(head.buffer, head.byteOffset, head.byteLength).getUint32(23, true) : Number.POSITIVE_INFINITY;
	}
	const declared = /FBXVersion:\s*(\d+)/.exec(text) ?? /^;\s*FBX\s+(\d+)\.(\d)/m.exec(text);
	if (!declared) return Number.POSITIVE_INFINITY;
	return declared[2] === undefined ? Number(declared[1]) : Number(declared[1]) * 1000 + Number(declared[2]) * 100;
}

/** Bytes read from the start of a model file to recognise its format. */
const HEAD_BYTES = 4096;

/**
 * Whether a model in another format starts as that format does, so a file with the wrong extension or
 * cut off before its header fails at import. Its geometry is read when the model is drawn.
 */
export async function checkOtherModel(file: Blob, format: Exclude<ModelFormat, "glb" | "gltf">): Promise<void> {
	if (file.size === 0) throw new Error(MODEL_DAMAGED);
	const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
	const raw = new TextDecoder("latin1").decode(head);
	// A text file may start with a UTF-8 byte order mark, which the loaders skip.
	const text = raw.replace(/^\u00ef\u00bb\u00bf/, "");
	const binary = head.includes(0);
	let fits: boolean;
	if (format === "fbx") {
		fits = text.startsWith("Kaydara FBX Binary") || (!binary && /FBX/.test(text));
		if (fits && fbxVersion(head, text) < 7000) throw new Error(MODEL_OLD_FBX);
	}
	else if (format === "obj") fits = !binary && /^\s*(v|vn|vt|f|o|g|s|l|mtllib|usemtl)\s/m.test(text);
	else if (format === "dae") fits = !binary && /<COLLADA[\s>]/.test(text);
	else if (format === "ply") fits = /^ply\r?\n/.test(text);
	else {
		// An STL is text ("solid", then facets) or binary: an 80-byte header, a triangle count and 50 bytes a
		// triangle. As its loader does: binary when the size fits the count exactly, else text when "solid" is
		// among the first bytes, else binary when it holds all its triangles (some programs add bytes after them).
		const triangles = head.byteLength >= 84 ? new DataView(head.buffer, head.byteOffset, head.byteLength).getUint32(80, true) : -1;
		if (triangles >= 0 && file.size === 84 + triangles * 50) fits = true;
		else if (/^[\s\S]{0,4}solid/.test(raw)) fits = !binary && /facet/.test(text);
		else fits = triangles > 0 && file.size >= 84 + triangles * 50;
	}
	if (!fits) throw new Error(MODEL_DAMAGED);
}
