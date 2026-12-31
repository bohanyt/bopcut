// Reads the bytes of a model into three.js. A .glb is read as it is, and other kinds are made into one first
// (other.js). What a file names outside itself is never fetched, so a model cannot make the editor ask another address.

import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { LoadingManager } from "three";
import { drawPoints } from "./cloud.js";

/** What a file may ask to be laid out in memory. It can name far more numbers than it holds. */
const MOST = 512 * 1024 * 1024;
const NUMBERS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const DRACO = "KHR_draco_mesh_compression";
const KTX2 = "KHR_texture_basisu";
const isGlb = (bytes) => bytes.byteLength > 20 && new DataView(bytes).getUint32(0, true) === 0x46546c67;

/** The bytes of a model of any kind, an ArrayBuffer, as those of a .glb. */
export const asGlb = async (bytes) => (isGlb(bytes) ? bytes : (await import("./other.js")).glbFrom(bytes));

/** The description in a file: that of a .glb begins at byte 20, a .gltf is nothing else. */
function described(bytes) {
	const view = new DataView(bytes);
	const isWhole = isGlb(bytes);
	if (isWhole && 20 + view.getUint32(12, true) > bytes.byteLength) throw Error("the file is not whole");
	const part = isWhole ? new Uint8Array(bytes, 20, view.getUint32(12, true)) : new Uint8Array(bytes);
	try {
		const json = JSON.parse(new TextDecoder().decode(part));
		if (json && typeof json === "object") return json;
	} catch {
		// Said below.
	}
	throw Error("the file is damaged");
}

/** Fails for a file that cannot be drawn, before anything of it is laid out. Answers what else it asks a reader to know. */
export function check(bytes) {
	const json = described(bytes);
	if (!String(json.asset?.version).startsWith("2.")) throw Error("it is not a glTF 2.0 model");
	for (const each of [...(json.buffers ?? []), ...(json.images ?? [])])
		if (typeof each?.uri === "string" && !each.uri.startsWith("data:")) throw Error("parts of it are in other files; save it as one .glb");
	let size = 0;
	for (const a of json.accessors ?? []) {
		const one = (NUMBERS[a?.type] ?? 0) * (BYTES[a?.componentType] ?? 0);
		size += (Number(a?.count) || 0) * one + (Number(a?.sparse?.count) || 0) * (one + 4);
	}
	if (size > MOST) throw Error("it is too large");
	return new Set([...(json.extensionsRequired ?? []), ...(json.extensionsUsed ?? [])]);
}

/**
 * The same model without its materials and pictures, which only a page can read: enough to know where its parts are.
 * `bytes` as an ArrayBuffer or a part of one; the answer is an ArrayBuffer.
 */
export function shapesOnly(bytes) {
	const all = ArrayBuffer.isView(bytes) ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : bytes;
	const json = described(all);
	for (const name of ["materials", "textures", "images", "samplers"]) delete json[name];
	for (const name of ["extensionsUsed", "extensionsRequired"]) if (json[name]) json[name] = json[name].filter((each) => !/texture|materials/.test(each));
	for (const mesh of json.meshes ?? [])
		for (const primitive of mesh.primitives ?? []) {
			delete primitive.material;
			delete primitive.extensions?.KHR_materials_variants;
		}
	const view = new DataView(all);
	const text = new TextEncoder().encode(JSON.stringify(json));
	if (!isGlb(all)) return text.buffer;
	const said = Math.ceil(text.length / 4) * 4;
	// The numbers of the shapes come after the description.
	const rest = new Uint8Array(all, 20 + view.getUint32(12, true));
	const out = new Uint8Array(20 + said + rest.length).fill(0x20);
	const head = new DataView(out.buffer);
	for (const [i, word] of [0x46546c67, 2, out.length, said, 0x4e4f534a].entries()) head.setUint32(i * 4, word, true);
	out.set(text, 20);
	out.set(rest, 20 + said);
	return out.buffer;
}

/** What unpacks the parts of a file that are packed, for this reader. They work beside the page, and are let go of after it. */
async function unpackers(loader, uses, gl) {
	const all = [];
	if (uses.has(DRACO)) {
		if (typeof Worker === "undefined") throw Error("it is packed with Draco, which only a page can read");
		const { DRACOLoader, DRACO_GLTF_CONFIG } = await import("three/addons/loaders/DRACOLoader.js");
		const draco = new DRACOLoader().setDecoderPath(DRACO_GLTF_CONFIG).setWorkerLimit(2);
		loader.setDRACOLoader(draco);
		all.push(draco);
	}
	// Its pictures stay packed on the graphics card, in a way that card knows.
	if (uses.has(KTX2) && gl) {
		const { KTX2Loader } = await import("three/addons/loaders/KTX2Loader.js");
		const ktx2 = new KTX2Loader().setWorkerLimit(2).detectSupport(gl);
		loader.setKTX2Loader(ktx2);
		all.push(ktx2);
	}
	return all;
}

/**
 * `{ root, animations, isNode }` of a file's bytes; `isNode(object)` tells what is a node of the file itself. `gl` is the
 * renderer that will draw it, for pictures packed for a graphics card.
 */
export async function parse(given, gl = null) {
	const bytes = await asGlb(given);
	const uses = check(bytes);
	const manager = new LoadingManager();
	manager.setURLModifier((url) => (/^(blob|data):/i.test(url) ? url : "data:,"));
	const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
	const beside = await unpackers(loader, uses, gl);
	const { scene, animations, parser } = await loader.parseAsync(bytes, "").finally(() => {
		for (const each of beside) each.dispose();
	});
	drawPoints(scene);
	return { root: scene, animations, isNode: (object) => parser.associations.get(object)?.nodes !== undefined };
}
