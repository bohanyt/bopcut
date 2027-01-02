// Models of other programs, made into a .glb: FBX, OBJ, COLLADA, STL and PLY through the readers of three.js, and a
// .gltf with all of its parts inside. So everything after it knows one kind of model. Each reader is loaded with the
// first file of its kind. What a file names outside itself is never fetched: a picture beside it is left white.

import * as THREE from "three";
import { pointSize } from "./cloud.js";

/** A white pixel for a picture that is not in the file, and the same as a TGA: a reader of those reads nothing else. */
const WHITE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC";
const WHITE_TGA = "data:image/x-tga;base64,AAACAAAAAAAAAAAAAQABABgA////";
/** What a model without a color of its own gets. */
const GREY = 0xb8bec8;

let whites = 0;

function sealed(url) {
	if (/^(blob|data):/i.test(url)) return url;
	// Two equal addresses are one request to three.js, and only the first model would hear of its end.
	return /\.tga$/i.test(url) ? `${WHITE_TGA}#${++whites}` : WHITE;
}

/** What fetches for a reader, only out of the file itself, and `settled()`: when the pictures it began are there. */
function fetcher() {
	let isBusy = false;
	const waiting = [];
	const manager = new THREE.LoadingManager(() => {
		isBusy = false;
		for (const go of waiting.splice(0)) go();
	});
	manager.onStart = () => (isBusy = true);
	manager.setURLModifier(sealed);
	return { manager, settled: () => (isBusy ? new Promise((done) => waiting.push(done)) : Promise.resolve()) };
}

const textOf = (bytes) => new TextDecoder().decode(bytes);

/** Which kind of model these bytes are, by what is in them; "" for none that is known here. */
export function kindOf(bytes) {
	const head = textOf(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 65536)));
	if (head.startsWith("glTF")) return "glb";
	if (/^\uFEFF?\s*\{/.test(head)) return /"asset"\s*:/.test(textOf(bytes)) ? "gltf" : "";
	if (head.startsWith("Kaydara FBX Binary") || /^\s*;\s*FBX|FBXHeaderExtension\s*:/.test(head)) return "fbx";
	if (/^ply\r?\n/.test(head)) return "ply";
	if (/<COLLADA[\s>]/.test(head)) return "dae";
	// Some programs begin the binary kind with "solid" as well: how many triangles it says it has tells it.
	if (bytes.byteLength >= 84 && new DataView(bytes).getUint32(80, true) * 50 + 84 === bytes.byteLength) return "stl";
	if (/^\s*solid\b[^]*?\bfacet\b/.test(head)) return "stl";
	return /^\s*v\s+[-+.\d]/m.test(textOf(bytes)) ? "obj" : "";
}

/** The surfaces or points of a file that knows nothing else, in the colors it gives them. */
function bare(geometry, isCloud = false) {
	const vertexColors = geometry.hasAttribute("color");
	const color = vertexColors ? 0xffffff : GREY;
	if (isCloud) return new THREE.Points(geometry, new THREE.PointsMaterial({ size: pointSize(geometry), vertexColors, color }));
	if (!geometry.hasAttribute("normal")) geometry.computeVertexNormals();
	return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, vertexColors, roughness: 0.7, metalness: 0 }));
}

const READERS = {
	async fbx(bytes, manager) {
		const [{ FBXLoader }, { TGALoader }] = await Promise.all([import("three/addons/loaders/FBXLoader.js"), import("three/addons/loaders/TGALoader.js")]);
		manager.addHandler(/\.tga$/i, new TGALoader(manager));
		return new FBXLoader(manager).parse(bytes, "");
	},
	async dae(bytes, manager) {
		const [{ ColladaLoader }, { TGALoader }] = await Promise.all([import("three/addons/loaders/ColladaLoader.js"), import("three/addons/loaders/TGALoader.js")]);
		manager.addHandler(/\.tga$/i, new TGALoader(manager));
		return new ColladaLoader(manager).parse(textOf(bytes), "").scene;
	},
	async obj(bytes, manager) {
		const { OBJLoader } = await import("three/addons/loaders/OBJLoader.js");
		return new OBJLoader(manager).parse(textOf(bytes));
	},
	async stl(bytes, manager) {
		const { STLLoader } = await import("three/addons/loaders/STLLoader.js");
		const geometry = new STLLoader(manager).parse(bytes);
		// Many programs write no directions, only zeros. Those of the triangles are the same as right ones.
		geometry.computeVertexNormals();
		return bare(geometry);
	},
	async ply(bytes, manager) {
		const { PLYLoader } = await import("three/addons/loaders/PLYLoader.js");
		const geometry = new PLYLoader(manager).parse(bytes);
		return bare(geometry, !geometry.index);
	},
};

/** The surface a .glb can hold that looks like this one of an older kind. */
function surfaceOf(old) {
	if (old.isMeshStandardMaterial || old.isMeshBasicMaterial || !(old.isMeshPhongMaterial || old.isMeshLambertMaterial || old.isMeshToonMaterial)) return old;
	const { name, color, opacity, transparent, alphaTest, side, vertexColors, emissive, emissiveIntensity, normalScale } = old;
	const has = (map) => (map?.image ? map : null);
	return new THREE.MeshStandardMaterial({
		name,
		color,
		opacity,
		transparent,
		alphaTest,
		side,
		vertexColors,
		emissive,
		emissiveIntensity,
		map: has(old.map),
		emissiveMap: has(old.emissiveMap),
		normalMap: has(old.normalMap),
		...(normalScale && { normalScale }),
		metalness: 0,
		// How wide the shine is of each kind, in the numbers of the other.
		roughness: old.isMeshPhongMaterial ? (2 / (Math.max(0, old.shininess) + 2)) ** 0.25 : 1,
	});
}

/** The bytes of a .gltf as those of a .glb: its first part comes after the description, where a .glb has it. */
async function packed(bytes) {
	const json = JSON.parse(textOf(bytes));
	const uris = [...(json.buffers ?? []), ...(json.images ?? [])].map((each) => each?.uri);
	if (uris.some((uri) => uri !== undefined && uri !== null && !(typeof uri === "string" && /^data:/i.test(uri)))) throw Error("parts of it are in other files; save it as one .glb");
	const parts = await Promise.all((json.buffers ?? []).map(async ({ uri }) => new Uint8Array(uri ? await (await fetch(uri)).arrayBuffer() : 0)));
	const starts = [];
	let length = 0;
	for (const part of parts) {
		starts.push(length);
		length += Math.ceil(part.length / 4) * 4;
	}
	for (const view of json.bufferViews ?? [])
		// A packed part says once more where it is.
		for (const one of [view, ...Object.values(view.extensions ?? {})]) {
			if (one?.buffer === undefined) continue;
			one.byteOffset = (one.byteOffset ?? 0) + (starts[one.buffer] ?? 0);
			one.buffer = 0;
		}
	if (length) json.buffers = [{ byteLength: length }];
	const text = new TextEncoder().encode(JSON.stringify(json));
	const said = Math.ceil(text.length / 4) * 4;
	const out = new Uint8Array(20 + said + (length && 8 + length)).fill(0x20, 20, 20 + said);
	const head = new DataView(out.buffer);
	const words = (at, ...all) => all.forEach((word, i) => head.setUint32(at + i * 4, word, true));
	words(0, 0x46546c67, 2, out.length, said, 0x4e4f534a);
	out.set(text, 20);
	if (length) words(20 + said, length, 0x004e4942);
	for (const [i, part] of parts.entries()) out.set(part, 28 + said + starts[i]);
	return out.buffer;
}

/** The bytes of a model of any kind that is known here as those of a .glb. */
export async function glbFrom(bytes) {
	const kind = kindOf(bytes);
	if (kind === "glb") return bytes;
	if (kind === "gltf") return packed(bytes);
	if (!kind) throw Error("it is no 3D model that can be read");
	const { manager, settled } = fetcher();
	const root = await READERS[kind](bytes, manager).catch((error) => {
		// What the readers say is for who programs with them.
		console.info(error);
		throw Error("the file is damaged");
	});
	// The readers answer before their pictures are there.
	await settled();
	const extra = [];
	let isEmpty = true;
	root.traverse((each) => {
		if (each.isAmbientLight || each.isHemisphereLight || each.isCamera) extra.push(each);
		if (!each.geometry) return;
		if (each.geometry.getAttribute("position")?.count) isEmpty = false;
		each.material = Array.isArray(each.material) ? each.material.map(surfaceOf) : surfaceOf(each.material);
	});
	if (isEmpty) throw Error("there is nothing in it to see");
	// A part can hang below one of these.
	for (const each of extra) if (!each.children.length) each.removeFromParent();
	const { GLTFExporter } = await import("three/addons/exporters/GLTFExporter.js");
	return new GLTFExporter().parseAsync(root, { binary: true, onlyVisible: false, animations: root.animations ?? [] });
}
