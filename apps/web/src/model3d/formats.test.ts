import { afterAll, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, Points, SkinnedMesh } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { isModelFile, MODEL_ACCEPT, modelFormat } from "@/media/media-utils";
import { checkModelData, checkOtherModel, MODEL_DAMAGED, MODEL_OLD_FBX } from "./check-file";
import { parseModel, pointSize, releaseDecoders, sealedUrl } from "./formats";
import { prepareModel } from "./render";

const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;

/** A binary STL with `triangles` triangles, its header starting with "solid" as some exporters write it. */
function binaryStl(triangles: number, header = "solid exported", extra = 0): ArrayBuffer {
	const data = new ArrayBuffer(84 + triangles * 50 + extra);
	new Uint8Array(data).set(new TextEncoder().encode(header));
	const view = new DataView(data);
	view.setUint32(80, triangles, true);
	for (let i = 0; i < triangles; i++) {
		const at = 84 + i * 50 + 12;
		[0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((value, k) => view.setFloat32(at + k * 4, value + i, true));
	}
	return data;
}

describe("model files", () => {
	test("are known by their extension; a VRM avatar is read as a GLB", () => {
		for (const name of ["a.glb", "a.gltf", "Avatar.VRM", "rig.fbx", "prop.obj", "scene.dae", "print.stl", "scan.ply"]) expect(isModelFile({ name })).toBe(true);
		for (const name of ["a.json", "a.png", "fbx", "a.obj.txt"]) expect(isModelFile({ name })).toBe(false);
		expect(modelFormat("Avatar.vrm")).toBe("glb");
		expect(modelFormat("rig.FBX")).toBe("fbx");
		expect(modelFormat("clip.mp4")).toBeNull();
		expect(MODEL_ACCEPT).toBe(".glb,.gltf,.vrm,.fbx,.obj,.dae,.stl,.ply,.litematic,.schem,.schematic,.nbt");
	});

	test("in another format must start as that format does", async () => {
		const ok = async (text: string | ArrayBuffer, format: Parameters<typeof checkOtherModel>[1]) => {
			await checkOtherModel(new Blob([text]), format);
			return true;
		};
		expect(await ok("Kaydara FBX Binary  \0\x1a\0", "fbx")).toBe(true);
		expect(await ok("; FBX 7.4.0 project file\nFBXHeaderExtension: {\n", "fbx")).toBe(true);
		expect(await ok("# exported\nmtllib a.mtl\no Cube\nv 0 0 0\n", "obj")).toBe(true);
		expect(await ok('<?xml version="1.0"?>\n<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">', "dae")).toBe(true);
		expect(await ok("ply\nformat ascii 1.0\n", "ply")).toBe(true);
		expect(await ok("solid part\n facet normal 0 0 1\n", "stl")).toBe(true);
		expect(await ok(binaryStl(2), "stl")).toBe(true);
		// Text files may start with a byte order mark; some programs add bytes after a binary STL's triangles.
		expect(await ok("\ufeffsolid part\n facet normal 0 0 1\n", "stl")).toBe(true);
		expect(await ok("\ufeffply\nformat ascii 1.0\n", "ply")).toBe(true);
		expect(await ok(binaryStl(2, "exported by a CAD program", 3), "stl")).toBe(true);
		for (const [content, format] of [
			["", "obj"], ["\0\0\0binary", "obj"], ["<html></html>", "dae"], ["PK\x03\x04", "fbx"], ["plyx", "ply"],
		] as const) {
			await expect(checkOtherModel(new Blob([content]), format)).rejects.toThrow(MODEL_DAMAGED);
		}
		// FBX 6 and older: their loader reads only FBX 7 and newer.
		const binaryFbx = (version: number) => {
			const head = new Uint8Array(27);
			head.set(new TextEncoder().encode("Kaydara FBX Binary  \0\x1a\0"));
			new DataView(head.buffer).setUint32(23, version, true);
			return new Blob([head]);
		};
		await checkOtherModel(binaryFbx(7400), "fbx");
		await expect(checkOtherModel(binaryFbx(6100), "fbx")).rejects.toThrow(MODEL_OLD_FBX);
		await expect(checkOtherModel(new Blob(["; FBX 6.1.0 project file\nFBXHeaderExtension:  {\n"]), "fbx")).rejects.toThrow(MODEL_OLD_FBX);
		await expect(checkOtherModel(new Blob(["FBXHeaderExtension:  {\n\tFBXVersion: 6100\n"]), "fbx")).rejects.toThrow(MODEL_OLD_FBX);
		// A binary STL cut off before its last triangle.
		await expect(checkOtherModel(new Blob([binaryStl(3).slice(0, 84 + 2 * 50)]), "stl")).rejects.toThrow(MODEL_DAMAGED);
		await expect(checkOtherModel(new Blob([binaryStl(3, "exported by a CAD program").slice(0, 84 + 2 * 50)]), "stl")).rejects.toThrow(MODEL_DAMAGED);
	});

	test("in another format skip the glTF checks before they are drawn", () => {
		expect(() => checkModelData(bytes("v 0 0 0"), "prop.obj")).not.toThrow();
		expect(() => checkModelData(bytes("{}"), "scene.gltf")).toThrow();
	});

	test("never fetch what they name outside themselves", () => {
		expect(sealedUrl("blob:http://localhost/abc")).toBe("blob:http://localhost/abc");
		expect(sealedUrl("data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA");
		for (const url of ["texture.png", "../../api/agent/files/x.png", "http://example.com/a.png", "/a.png"]) expect(sealedUrl(url)).toMatch(/^data:image\/png;base64,/);
	});

	test("draw a TGA picture they only name white, as the other missing pictures", async () => {
		const { TGALoader } = await import("three/examples/jsm/loaders/TGALoader.js");
		const url = sealedUrl("materials\\models\\skin.TGA");
		expect(url).toMatch(/^data:image\/x-tga;base64,/);
		// Each its own address, so no two models share one request.
		expect(sealedUrl("materials\\models\\skin.TGA")).not.toBe(url);
		// A name with a query goes to the picture loader, which reads the PNG.
		expect(sealedUrl("skin.tga?v=2")).toMatch(/^data:image\/png;base64,/);
		const base64 = url.split(",")[1].split("#")[0];
		const picture = new TGALoader().parse(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)).buffer);
		expect([picture.width, picture.height, ...(picture.data ?? [])]).toEqual([1, 1, 255, 255, 255, 255]);
	});
});

describe("reading a model", () => {
	// COLLADA is XML, read with the browser's parser.
	const hadParser = "DOMParser" in globalThis;
	beforeAll(() => { if (!hadParser) Object.assign(globalThis, { DOMParser: new Window().DOMParser }); });
	afterAll(() => { if (!hadParser) delete (globalThis as { DOMParser?: unknown }).DOMParser; });

	test("an FBX keeps its models as parts, and its picture beside it is not fetched", async () => {
		const fbx = `; FBX 7.4.0 project file
FBXHeaderExtension:  {
	FBXHeaderVersion: 1003
	FBXVersion: 7400
}
Objects:  {
	Geometry: 1001, "Geometry::Tri", "Mesh" {
		Vertices: *9 {
			a: 0,0,0,1,0,0,0,1,0
		}
		PolygonVertexIndex: *3 {
			a: 0,1,-3
		}
		GeometryVersion: 124
	}
	Model: 2001, "Model::Blade", "Mesh" {
		Version: 232
		Properties70:  {
			P: "Lcl Translation", "Lcl Translation", "", "A",0,2,0
		}
	}
}
Connections:  {
	C: "OO",1001,2001
	C: "OO",2001,0
}
`;
		const { scene, animations } = await parseModel(bytes(fbx), "fbx");
		expect(animations).toEqual([]);
		const blade = scene.getObjectByName("Blade");
		expect(blade).toBeInstanceOf(Mesh);
		expect(blade?.position.y).toBe(2);
	});

	test("a COLLADA file keeps its nodes as parts", async () => {
		const dae = `<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
  <asset><unit name="meter" meter="1"/><up_axis>Y_UP</up_axis></asset>
  <library_geometries>
    <geometry id="tri" name="Tri"><mesh>
      <source id="tri-pos"><float_array id="tri-pos-array" count="9">0 0 0 1 0 0 0 1 0</float_array>
        <technique_common><accessor source="#tri-pos-array" count="3" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common>
      </source>
      <vertices id="tri-vtx"><input semantic="POSITION" source="#tri-pos"/></vertices>
      <triangles count="1"><input semantic="VERTEX" source="#tri-vtx" offset="0"/><p>0 1 2</p></triangles>
    </mesh></geometry>
  </library_geometries>
  <library_visual_scenes>
    <visual_scene id="scene"><node id="lid" name="Lid"><translate>0 3 0</translate><instance_geometry url="#tri"/></node></visual_scene>
  </library_visual_scenes>
  <scene><instance_visual_scene url="#scene"/></scene>
</COLLADA>`;
		const { scene } = await parseModel(bytes(dae), "dae");
		const lid = scene.getObjectByName("Lid");
		expect(lid?.position.y).toBe(3);
		let meshes = 0;
		lid?.traverse((object) => { if (object instanceof Mesh && !(object instanceof SkinnedMesh)) meshes++; });
		expect(meshes).toBe(1);
	});

	test("a file its loader cannot read fails as damaged, not with the loader's own words", async () => {
		await expect(parseModel(bytes("<COLLADA><broken"), "dae")).rejects.toThrow(MODEL_DAMAGED);
		await expect(parseModel(bytes("; FBX 7.4.0 project file\nObjects:  {\n\tGeometry: x {"), "fbx")).rejects.toThrow(MODEL_DAMAGED);
		await expect(parseModel(bytes("ply\nformat binary_little_endian 1.0\nelement vertex 3\nproperty float x\nend_header\n"), "ply")).rejects.toThrow(MODEL_DAMAGED);
	});
	test("an OBJ keeps its named objects as parts", async () => {
		const obj = "mtllib parts.mtl\no Body\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\no Arm\nv 2 0 0\nv 3 0 0\nv 2 1 0\nf 4 5 6\n";
		const { scene, animations } = await parseModel(bytes(obj), "obj");
		expect(animations).toEqual([]);
		const model = prepareModel(scene, animations);
		expect([...model.parts.keys()]).toEqual(["Body", "Arm"]);
	});

	test("an STL is one mesh, from text or binary", async () => {
		const text = "solid part\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid part\n";
		for (const data of [bytes(text), binaryStl(2)]) {
			const { scene } = await parseModel(data, "stl");
			const mesh = scene.children[0];
			expect(mesh).toBeInstanceOf(Mesh);
			expect((mesh as Mesh).geometry.hasAttribute("normal")).toBe(true);
		}
	});

	test("a PLY with faces is a mesh in its own colors; without faces, a point cloud", async () => {
		const header = (faces: number) => `ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face ${faces}\nproperty list uchar int vertex_indices\nend_header\n`;
		const vertices = "0 0 0 255 0 0\n1 0 0 0 255 0\n0 1 0 0 0 255\n";
		const mesh = (await parseModel(bytes(header(1) + vertices + "3 0 1 2\n"), "ply")).scene.children[0] as Mesh;
		expect(mesh).toBeInstanceOf(Mesh);
		expect((mesh.material as { vertexColors: boolean }).vertexColors).toBe(true);
		const cloud = (await parseModel(bytes(header(0) + vertices), "ply")).scene.children[0];
		expect(cloud).toBeInstanceOf(Points);
	});

	test("a cloud's points are about as large as the spacing of its points", () => {
		// 10 000 points within a radius of 1: a hundred across its width.
		const positions = new Float32Array(30_000);
		positions.set([-1, 0, 0, 1, 0, 0]);
		const geometry = new BufferGeometry().setAttribute("position", new Float32BufferAttribute(positions, 3));
		expect(pointSize(geometry)).toBeCloseTo(0.02, 6);
	});
});

test("a project that closes while a compressed model is read stops the decoder once the read ends", async () => {
	const decoders: { disposed: number }[] = [];
	mock.module("three/examples/jsm/loaders/DRACOLoader.js", () => ({
		DRACOLoader: class {
			disposed = 0;
			constructor() { decoders.push(this); }
			setDecoderPath() { return this; }
			setWorkerLimit() { return this; }
			dispose() { this.disposed++; }
		},
	}));
	let finish: (gltf: unknown) => void = () => {};
	const parse = spyOn(GLTFLoader.prototype, "parseAsync").mockImplementation(() => new Promise((resolve) => { finish = resolve; }) as never);
	try {
		const reading = parseModel(new ArrayBuffer(4), "glb", { extensions: ["KHR_draco_mesh_compression"] });
		while (parse.mock.calls.length === 0) await new Promise((resolve) => setTimeout(resolve, 1));
		releaseDecoders();
		expect(decoders.map((decoder) => decoder.disposed)).toEqual([0]);
		finish({ scene: new Group(), animations: [] });
		await reading;
		expect(decoders.map((decoder) => decoder.disposed)).toEqual([1]);
		// The next compressed model starts a new decoder.
		const next = parseModel(new ArrayBuffer(4), "glb", { extensions: ["KHR_draco_mesh_compression"] });
		while (parse.mock.calls.length === 1) await new Promise((resolve) => setTimeout(resolve, 1));
		finish({ scene: new Group(), animations: [] });
		await next;
		expect(decoders.length).toBe(2);
		// A read that fails (the decoder's files could not be fetched) lets that decoder go; the next read starts another.
		parse.mockImplementation(() => Promise.reject(new Error("THREE.DRACOLoader: failed to fetch")) as never);
		await expect(parseModel(new ArrayBuffer(4), "glb", { extensions: ["KHR_draco_mesh_compression"] })).rejects.toThrow("failed to fetch");
		expect(decoders.map((decoder) => decoder.disposed)).toEqual([1, 1]);
		await expect(parseModel(new ArrayBuffer(4), "glb", { extensions: ["KHR_draco_mesh_compression"] })).rejects.toThrow("failed to fetch");
		expect(decoders.length).toBe(3);
		releaseDecoders();
		expect(decoders.map((decoder) => decoder.disposed)).toEqual([1, 1, 1]);
	} finally {
		parse.mockRestore();
	}
});
