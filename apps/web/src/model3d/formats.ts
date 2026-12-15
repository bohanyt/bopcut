// Reading a model file into a three.js scene, by its format: glTF (GLB, glTF, VRM) and FBX, OBJ, COLLADA,
// STL and PLY. Each loader is fetched with the first file of its format; compressed glTF (Draco geometry,
// KTX2 textures) also fetches three's decoders, from the editor itself. A model is read as one file:
// nothing it names outside itself is fetched (a texture beside an OBJ or FBX), so a file cannot make the
// editor request other addresses; such a texture is left white, and the model keeps its colors.
import * as THREE from "three";
import type { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import type { ModelFormat } from "@/media/media-utils";
import { MODEL_DAMAGED } from "./check-file";

export type ParsedModel = {
	scene: THREE.Object3D;
	animations: THREE.AnimationClip[];
	/** Tells the file's own nodes from objects the loader adds (see prepareModel); all of them when absent. */
	isNode?: (object: THREE.Object3D) => boolean;
};

/** A white pixel, for a picture the file names but does not hold. */
const WHITE_PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC";

/** The same white pixel as a TGA, for a TGA picture the file names: TGA loaders read only TGA. */
const WHITE_TGA = "data:image/x-tga;base64,AAACAAAAAAAAAAAAAQABABgA////";

let whiteTgas = 0;

/** Only what the file holds is read: its own embedded pictures (blob: and data: addresses). */
export function sealedUrl(url: string): string {
	if (/^(blob|data):/i.test(url)) return url;
	// Only a name ending in .tga reaches a TGA loader. Each gets its own address: three's file loader serves
	// equal addresses with one request, which only the first model's manager would wait for.
	return /\.tga$/i.test(url) ? `${WHITE_TGA}#${++whiteTgas}` : WHITE_PIXEL;
}

/** A loading manager that reads only what the file holds, and says when the pictures it started have loaded. */
function sealedManager(): { manager: THREE.LoadingManager; settled: () => Promise<void> } {
	let loading = false;
	const waiting: (() => void)[] = [];
	const manager = new THREE.LoadingManager(() => {
		loading = false;
		for (const wake of waiting.splice(0)) wake();
	});
	manager.onStart = () => { loading = true; };
	manager.setURLModifier(sealedUrl);
	// A picture that fails to load also ends, so this always settles.
	return { manager, settled: () => (loading ? new Promise((resolve) => waiting.push(resolve)) : Promise.resolve()) };
}

/** A model given as bare geometry (STL, PLY): a mesh, or `points` (a cloud without faces), in its own colors if any. */
export function geometryModel(geometry: THREE.BufferGeometry, name: string, points = false): THREE.Group {
	const colored = geometry.hasAttribute("color");
	const group = new THREE.Group();
	if (points) {
		const material = new THREE.PointsMaterial({ size: pointSize(geometry), vertexColors: colored, color: colored ? 0xffffff : 0xb8bec8 });
		// The size is in the file's units: it scales with the model (placement and modelScale) and is seen
		// through the camera's field of view, like the faces.
		material.onBeforeCompile = (shader) => {
			shader.vertexShader = shader.vertexShader.replace("gl_PointSize = size;", "gl_PointSize = size * length( modelMatrix[ 0 ].xyz ) * projectionMatrix[ 1 ][ 1 ];");
		};
		const cloud = new THREE.Points(geometry, material);
		cloud.name = name;
		group.add(cloud);
		return group;
	}
	if (!geometry.hasAttribute("normal")) geometry.computeVertexNormals();
	const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: colored ? 0xffffff : 0xb8bec8, vertexColors: colored, roughness: 0.7 }));
	mesh.name = name;
	group.add(mesh);
	return group;
}

/** Where the editor serves three's decoders for compressed glTF (app/api/model3d/decoders), so no model needs the internet. */
export const DECODERS_PATH = "/api/model3d/decoders/";
/** The decoder files, and nothing else, the decoders' loaders may fetch. */
const DECODER_URLS = new Set(["draco_wasm_wrapper.js", "draco_decoder.wasm", "basis_transcoder.js", "basis_transcoder.wasm"].map((file) => DECODERS_PATH + file));

/** The decoders' own manager: their libraries from the editor, the file's own pictures, nothing else. */
function decoderManager(): THREE.LoadingManager {
	const manager = new THREE.LoadingManager();
	manager.setURLModifier((url) => (DECODER_URLS.has(url) ? url : sealedUrl(url)));
	return manager;
}

// Started with the first model that needs them, and kept for the next one: each runs in workers.
let draco: DRACOLoader | undefined;
let ktx2: KTX2Loader | undefined;

async function dracoLoader(): Promise<DRACOLoader> {
	if (draco) return draco;
	const { DRACOLoader } = await import("three/examples/jsm/loaders/DRACOLoader.js");
	draco ??= new DRACOLoader(decoderManager())
		.setDecoderPath({ js: `${DECODERS_PATH}draco_wasm_wrapper.js`, wasm: `${DECODERS_PATH}draco_decoder.wasm` })
		.setWorkerLimit(2);
	return draco;
}

async function ktx2Loader(renderer: THREE.WebGLRenderer): Promise<KTX2Loader> {
	if (ktx2) return ktx2;
	const { KTX2Loader } = await import("three/examples/jsm/loaders/KTX2Loader.js");
	// Textures are transcoded to a compressed format the renderer's graphics card reads.
	ktx2 ??= new KTX2Loader(decoderManager()).setTranscoderPath(DECODERS_PATH).setWorkerLimit(2).detectSupport(renderer);
	return ktx2;
}

// Models being read with the decoders, and the decoders let go while they were: stopping a decoder's
// workers mid-read would leave that read waiting forever.
let decoding = 0;
const retired: { dispose(): unknown }[] = [];

/** Stops the decoders' workers (a project that closes), once no model is being read with them; the next compressed model starts them again. */
export function releaseDecoders(): void {
	for (const loader of [draco, ktx2]) if (loader) retired.push(loader);
	draco = undefined;
	ktx2 = undefined;
	if (decoding === 0) disposeRetired();
}

function disposeRetired(): void {
	for (const loader of new Set(retired.splice(0))) loader.dispose();
}

export type ParseOptions = {
	/** The glTF extensions the file uses (from checkModelData): compressed geometry and textures need decoders. */
	extensions?: readonly string[];
	/** The renderer that will draw the model, for KTX2 textures. */
	renderer?: () => THREE.WebGLRenderer;
};

/**
 * How large a cloud's points are drawn, in its own units: about the spacing of points spread over its surface,
 * so a scan reads as a closed surface.
 */
export function pointSize(geometry: THREE.BufferGeometry): number {
	geometry.computeBoundingSphere();
	const radius = geometry.boundingSphere?.radius || 1;
	const count = Math.max(1, geometry.getAttribute("position")?.count ?? 1);
	return Math.max((2 * radius) / Math.sqrt(count), radius / 1000);
}

/**
 * Reads a model file's bytes into a scene with its animations. A file in another format that its loader
 * cannot read fails as damaged: those loaders' own messages are meant for developers.
 */
export async function parseModel(data: ArrayBuffer, format: ModelFormat, { extensions = [], renderer }: ParseOptions = {}): Promise<ParsedModel> {
	const { manager, settled } = sealedManager();
	if (format === "glb" || format === "gltf") {
		const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
			import("three/examples/jsm/loaders/GLTFLoader.js"),
			import("three/examples/jsm/libs/meshopt_decoder.module.js"),
		]);
		const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
		let gltf: GLTF;
		const used: { dispose(): unknown }[] = [];
		decoding++;
		try {
			if (extensions.includes("KHR_draco_mesh_compression")) {
				const decoder = await dracoLoader();
				used.push(decoder);
				loader.setDRACOLoader(decoder);
			}
			if (extensions.includes("KHR_texture_basisu") && renderer) {
				const transcoder = await ktx2Loader(renderer());
				used.push(transcoder);
				loader.setKTX2Loader(transcoder);
			}
			gltf = await loader.parseAsync(data, "");
		} catch (error) {
			// A decoder keeps a failed start (its files not fetched) for good: the next model starts a new one.
			if (draco && used.includes(draco)) draco = undefined;
			if (ktx2 && used.includes(ktx2)) ktx2 = undefined;
			retired.push(...used);
			throw error;
		} finally {
			if (--decoding === 0) disposeRetired();
		}
		const associations = gltf.parser?.associations;
		return { scene: gltf.scene, animations: gltf.animations, isNode: associations && ((object) => associations.get(object)?.nodes !== undefined) };
	}
	try {
		const model = await parseOther(data, format, manager);
		// These loaders return before their pictures load; a model drawn earlier would show them black.
		await settled();
		return model;
	} catch (error) {
		throw new Error(MODEL_DAMAGED, { cause: error });
	}
}

async function parseOther(data: ArrayBuffer, format: Exclude<ModelFormat, "glb" | "gltf">, manager: THREE.LoadingManager): Promise<ParsedModel> {
	switch (format) {
		case "fbx": {
			const [{ FBXLoader }, { TGALoader }] = await Promise.all([
				import("three/examples/jsm/loaders/FBXLoader.js"),
				import("three/examples/jsm/loaders/TGALoader.js"),
			]);
			// FBX files often embed TGA pictures.
			manager.addHandler(/\.tga$/i, new TGALoader(manager));
			const scene = new FBXLoader(manager).parse(data, "");
			return { scene, animations: scene.animations };
		}
		case "obj": {
			const { OBJLoader } = await import("three/examples/jsm/loaders/OBJLoader.js");
			return { scene: new OBJLoader(manager).parse(new TextDecoder().decode(data)), animations: [] };
		}
		case "dae": {
			const [{ ColladaLoader }, { TGALoader }] = await Promise.all([
				import("three/examples/jsm/loaders/ColladaLoader.js"),
				import("three/examples/jsm/loaders/TGALoader.js"),
			]);
			manager.addHandler(/\.tga$/i, new TGALoader(manager));
			const collada = new ColladaLoader(manager).parse(new TextDecoder().decode(data), "");
			if (!collada) throw new Error(MODEL_DAMAGED);
			return { scene: collada.scene, animations: collada.scene.animations ?? [] };
		}
		case "stl": {
			const { STLLoader } = await import("three/examples/jsm/loaders/STLLoader.js");
			const geometry = new STLLoader(manager).parse(data);
			// Many programs write zero normals; the faces' own are the same as correct ones.
			geometry.computeVertexNormals();
			return { scene: geometryModel(geometry, "Model"), animations: [] };
		}
		case "ply": {
			const { PLYLoader } = await import("three/examples/jsm/loaders/PLYLoader.js");
			const geometry = new PLYLoader(manager).parse(data);
			// Without faces, the file is a point cloud.
			return { scene: geometryModel(geometry, "Model", !geometry.index), animations: [] };
		}
	}
}
