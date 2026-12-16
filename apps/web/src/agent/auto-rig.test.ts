import { afterAll, beforeAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runProcess } from "@/retrieval/process";
import { parseArgs } from "../../scripts/agent";
import { MODEL_HAS_BONES, modelBones } from "@/model3d/bones";
import { MODEL_DAMAGED } from "@/model3d/check-file";
import { autoRigCommand, type AutoRigInput } from "./auto-rig";
import { clipOutputName, handleToolGet, handleToolPost } from "./tool-route";

// A stand-in for a rigging tool: it logs what it was given and writes a GLB, or misbehaves as its first
// argument says.
let root: string;
let data: string;
let log: string;
let rigger: (mode?: string) => string;
const savedData = process.env.BOPENCUT_DATA;

/** A GLB of only a JSON chunk. */
function glb(json: object): Buffer<ArrayBuffer> {
	let text = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, ...json }));
	text = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 0x20)]);
	const out = Buffer.alloc(20 + text.length);
	out.writeUInt32LE(0x46546c67, 0); out.writeUInt32LE(2, 4); out.writeUInt32LE(out.length, 8);
	out.writeUInt32LE(text.length, 12); out.writeUInt32LE(0x4e4f534a, 16); text.copy(out, 20);
	return out;
}
const mesh = { meshes: [{ primitives: [] }] };
const bare = { ...mesh, nodes: [{ name: "Body", mesh: 0 }] };
const bones = [{ name: "hips", children: [2] }, { name: "upper arm.L" }];
const rigged = { ...mesh, nodes: [{ name: "Body", mesh: 0, skin: 0 }, ...bones], skins: [{ joints: [1, 2] }] };
// What a tool that only predicts the skeleton writes: bones, but no mesh hangs on them.
const loose = { ...mesh, nodes: [{ name: "Body", mesh: 0 }, ...bones], skins: [{ joints: [1, 2] }] };

beforeAll(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "rig-files-"));
	data = await fs.mkdtemp(path.join(os.tmpdir(), "rig-data-"));
	process.env.BOPENCUT_DATA = data;
	log = path.join(data, "rigger.log");
	const script = path.join(data, "rigger.js");
	for (const [name, json] of Object.entries({ rigged, loose })) await fs.writeFile(path.join(data, `${name}.glb`), glb(json));
	await fs.writeFile(script, `
		const fs = require("node:fs"), path = require("node:path");
		const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
		const mode = process.argv[2], input = arg("--in"), out = arg("--out");
		fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify({ name: path.basename(input), text: fs.readFileSync(input, "latin1") }));
		// A tool may write over what it reads: that is never the person's own file.
		fs.writeFileSync(input, "spoiled");
		if (mode === "fail") { console.error("not enough GPU memory"); process.exit(3); }
		if (mode === "rigged" || mode === "loose") fs.copyFileSync(path.join(__dirname, mode + ".glb"), out);
		if (mode === "cut") fs.writeFileSync(out, fs.readFileSync(path.join(__dirname, "rigged.glb")).subarray(0, 24));
		if (mode === "fbx") fs.writeFileSync(out, "Kaydara FBX Binary");
	`);
	rigger = (mode = "rigged") => `"${process.execPath}" "${script}" ${mode}`;
	await fs.writeFile(path.join(root, "hero.glb"), glb(bare));
	await fs.writeFile(path.join(root, "Statue.OBJ"), "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n");
	await fs.writeFile(path.join(root, "hero.png"), "a picture");
});
afterAll(async () => {
	if (savedData === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = savedData;
	await fs.rm(root, { recursive: true, force: true });
	await fs.rm(data, { recursive: true, force: true });
});

const rig = (input: Partial<AutoRigInput>, options: Parameters<typeof autoRigCommand>[3] = {}) =>
	autoRigCommand({ name: "hero", replace: true, ...input }, root, AbortSignal.timeout(20_000), { setting: rigger(), runner: runProcess, ...options });
const given = async () => JSON.parse(await fs.readFile(log, "utf8")) as { name: string; text: string };

test("a model without bones becomes a GLB with a skeleton under models/, its bones named as the clip's parts", async () => {
	const result = await rig({ file: "hero.glb" });
	expect(result).toEqual({
		model: "models/hero.glb", source: "hero.glb", bones: 2, boneNames: ["hips", "upper_armL"], bytes: glb(rigged).byteLength,
		asset: { path: "models/hero.glb", type: "model", name: "hero" },
	});
	expect(await fs.readFile(path.join(root, "models", "hero.glb"))).toEqual(glb(rigged));
	// The tool gets a copy with the model's own extension, so it knows the format; the source stays as it was.
	expect(await given()).toEqual({ name: "in.glb", text: glb(bare).toString("latin1") });
	expect(await fs.readFile(path.join(root, "hero.glb"))).toEqual(glb(bare));
	expect(await rig({ file: "Statue.OBJ", name: "statue" })).toMatchObject({ model: "models/statue.glb", source: "Statue.OBJ", bones: 2 });
	expect((await given()).name).toBe("in.obj");
});

test("a model that has a skeleton, and a file that is not a model, are refused before the tool runs", async () => {
	await fs.rm(log, { force: true });
	await fs.writeFile(path.join(root, "walker.vrm"), glb(rigged));
	await fs.writeFile(path.join(root, "walker.gltf"), JSON.stringify({ asset: { version: "2.0" }, ...rigged }));
	await expect(rig({ file: "walker.vrm" })).rejects.toThrow(MODEL_HAS_BONES);
	await expect(rig({ file: "walker.gltf" })).rejects.toThrow(MODEL_HAS_BONES);
	await expect(rig({ file: "hero.png" })).rejects.toThrow("hero.png is not a 3D model (.glb, .gltf, .vrm, .fbx, .obj, .dae, .stl, .ply).");
	await fs.writeFile(path.join(root, "broken.glb"), glb(bare).subarray(0, 24));
	await expect(rig({ file: "broken.glb" })).rejects.toThrow(MODEL_DAMAGED);
	expect(await fs.stat(log).catch(() => null)).toBeNull();
});

test("--replace never puts the result over the model it is made from", async () => {
	await fs.mkdir(path.join(root, "models"), { recursive: true });
	const own = path.join(root, "models", "own.glb");
	await fs.writeFile(own, glb(bare));
	await expect(rig({ file: "models/own.glb", name: "own" })).rejects.toThrow("models/own.glb is the model to give a skeleton: choose another --name");
	expect(await fs.readFile(own)).toEqual(glb(bare));
	expect(await rig({ file: "models/own.glb", name: "own-rigged" })).toMatchObject({ model: "models/own-rigged.glb", bones: 2 });
});

test("bones no mesh hangs on, or no readable model, leave the earlier file as it was", async () => {
	const keep = { file: "hero.glb", name: "keep" };
	await rig(keep);
	const before = await fs.readFile(path.join(root, "models", "keep.glb"));
	const reason = (mode: string) => rig(keep, { setting: rigger(mode) }).then(() => "", (error: Error) => error.message);
	expect(await reason("loose")).toBe("The rigging command wrote a model without a skeleton bound to its meshes.");
	expect(await reason("cut")).toBe(MODEL_DAMAGED);
	expect(await reason("fbx")).toBe("The rigging command wrote a file that is not a GLB.");
	expect(await reason("none")).toBe("The rigging command finished without writing a model to --out.");
	expect(await reason("fail")).toBe("The rigging command failed: not enough GPU memory");
	expect(await fs.readFile(path.join(root, "models", "keep.glb"))).toEqual(before);
	expect((await fs.readdir(path.join(root, "models"))).filter((name) => name.startsWith("keep"))).toEqual(["keep.glb"]);
});

test("what to pass: a command, a name, a source, and --replace for an existing name", async () => {
	await expect(rig({ file: "hero.glb" }, { setting: "" })).rejects.toThrow("Set BOPENCUT_AUTO_RIG to a rigging command first");
	await expect(rig({ file: "hero.glb", name: "a b" })).rejects.toThrow("Pass --name with 1-64 letters");
	await expect(rig({})).rejects.toThrow("Pass a file under AGENT_FILES_ROOT");
	await expect(rig({ file: "hero.glb", replace: false })).rejects.toThrow("models/hero.glb already exists. Pass --replace");
	expect(parseArgs(["auto-rig", "--name", "hero", "--project-id", "p1", "--media", "Hero", "--replace"])).toEqual({
		command: "auto-rig", input: { name: "hero", file: undefined, projectId: "p1", media: "Hero", replace: true }, timeoutMs: 1_800_000,
	});
	expect(() => parseArgs(["auto-rig", "--name", "hero"])).toThrow("Use auto-rig --name NAME (--file PATH | --project-id ID --media NAME)");
});

test("bones are counted once, also when two meshes share them, and odd JSON counts as none", () => {
	const count = (json: object) => modelBones(glb(json), "glb");
	expect(count({ ...rigged, nodes: [...rigged.nodes, { mesh: 0, skin: 0 }] })).toEqual({ count: 2, names: ["hips", "upper_armL"] });
	// A name that a mesh or another node has too is numbered by the loader, so it would point at the wrong part.
	expect(count({ ...rigged, meshes: [{ name: "hips" }] })).toEqual({ count: 2, names: ["upper_armL"] });
	// Unnamed bones count, but are not parts that can be named.
	expect(count({ nodes: [{ mesh: 0, skin: 0 }, {}, { name: ".." }], skins: [{ joints: [1, 2] }] })).toEqual({ count: 2, names: [] });
	expect(count({ nodes: [{ mesh: 0, skin: 4 }, null], skins: [{ joints: "all" }] })).toEqual({ count: 0, names: [] });
	expect(count({ nodes: "none", skins: {} })).toEqual({ count: 0, names: [] });
	expect(count({})).toEqual({ count: 0, names: [] });
});

test("the editor's route: whether the command is set, and stored media to a model with bones", async () => {
	expect(await handleToolGet("rig", "").json()).toEqual({ available: false });
	expect(await handleToolGet("rig", rigger()).json()).toEqual({ available: true });
	const media = path.join(data, "projects", "editor", "media");
	await fs.mkdir(path.join(media, "_metadata"), { recursive: true });
	await fs.writeFile(path.join(media, "media-hero.glb"), glb(bare));
	await fs.writeFile(path.join(media, "_metadata", "media-hero.json"), JSON.stringify({ name: "Hero", type: "image", diskFile: "media-hero.glb" }));
	const post = (body: unknown) => handleToolPost(new Request("http://localhost/api/agent/rig", { method: "POST", body: JSON.stringify(body) }), "rig",
		{ filesRoot: root, setting: rigger(), runner: runProcess });
	const done = await post({ projectId: "editor", mediaId: "media-hero" });
	expect(done.status).toBe(200);
	expect(await done.json()).toMatchObject({ model: `models/${clipOutputName("editor", "media-hero", -1, -1)}.glb`, bones: 2 });
	const ranged = await post({ projectId: "editor", mediaId: "media-hero", start: 0, end: 1 });
	expect(await ranged.json()).toEqual({ error: "Pass projectId and mediaId of a 3D model, with no range." });
});
