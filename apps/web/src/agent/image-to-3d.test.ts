import { afterAll, beforeAll, expect, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runProcess } from "@/retrieval/process";
import { parseArgs } from "../../scripts/agent";
import { MODEL_DAMAGED, MODEL_EXTERNAL, MODEL_NOT_GLTF2 } from "@/model3d/check-file";
import { imageTo3dCommand, type ImageTo3dInput } from "./image-to-3d";
import { clipOutputName, handleToolGet, handleToolPost } from "./tool-route";

// Stand-ins for ffmpeg and an image to 3D tool (CI has no ffmpeg). ffmpeg logs its arguments and writes a
// "PNG" unless the source says "blank"; the tool writes a GLB, or misbehaves as its first argument says.
let root: string;
let data: string;
let log: string;
let ffmpeg: string[];
let maker: (mode?: string) => string;
const savedData = process.env.BOPENCUT_DATA;

/** The GLB the stand-in writes: a header and a JSON chunk, `version` and `buffers` as given. */
const glbSource = `
	function glb(version, extra) {
		let json = Buffer.from(JSON.stringify({ asset: { version }, ...extra }));
		json = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 0x20)]);
		const out = Buffer.alloc(20 + json.length);
		out.writeUInt32LE(0x46546c67, 0); out.writeUInt32LE(2, 4); out.writeUInt32LE(out.length, 8);
		out.writeUInt32LE(json.length, 12); out.writeUInt32LE(0x4e4f534a, 16); json.copy(out, 20);
		return out;
	}
`;

beforeAll(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "model3d-files-"));
	data = await fs.mkdtemp(path.join(os.tmpdir(), "model3d-data-"));
	process.env.BOPENCUT_DATA = data;
	log = path.join(data, "ffmpeg.log");
	const scripts = { ffmpeg: path.join(data, "ffmpeg.js"), maker: path.join(data, "maker.js") };
	await fs.writeFile(scripts.ffmpeg, `
		const fs = require("node:fs");
		const argv = process.argv.slice(2);
		fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(argv) + "\\n");
		const input = fs.readFileSync(argv[argv.indexOf("-i") + 1], "utf8");
		if (!input.includes("blank")) fs.writeFileSync(argv.at(-1), "PNG of " + input);
	`);
	await fs.writeFile(scripts.maker, `
		const fs = require("node:fs");
		${glbSource}
		const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
		const mode = process.argv[2];
		if (mode === "fail") { console.error("no GPU found"); process.exit(3); }
		if (!fs.readFileSync(arg("--in")).length) process.exit(4);
		const out = arg("--out");
		if (mode === "ok") fs.writeFileSync(out, glb("2.0", {}));
		if (mode === "old") fs.writeFileSync(out, glb("1.0", {}));
		if (mode === "external") fs.writeFileSync(out, glb("2.0", { buffers: [{ uri: "model.bin", byteLength: 4 }] }));
		if (mode === "cut") fs.writeFileSync(out, glb("2.0", {}).subarray(0, 24));
		if (mode === "obj") fs.writeFileSync(out, "v 0 0 0\\n");
	`);
	ffmpeg = [process.execPath, scripts.ffmpeg];
	maker = (mode = "ok") => `"${process.execPath}" "${scripts.maker}" ${mode}`;
	await fs.writeFile(path.join(root, "hero.png"), "hero");
	await fs.writeFile(path.join(root, "blank.png"), "blank");
	await fs.writeFile(path.join(root, "walk.mp4"), "walk");
});
afterAll(async () => {
	if (savedData === undefined) delete process.env.BOPENCUT_DATA;
	else process.env.BOPENCUT_DATA = savedData;
	await fs.rm(root, { recursive: true, force: true });
	await fs.rm(data, { recursive: true, force: true });
});

const make = (input: Partial<ImageTo3dInput>, options: Parameters<typeof imageTo3dCommand>[3] = {}) =>
	imageTo3dCommand({ name: "hero", replace: true, ...input }, root, AbortSignal.timeout(20_000), { setting: maker(), runner: runProcess, ffmpeg, ...options });
const ffmpegRuns = async () => (await fs.readFile(log, "utf8")).trim().split("\n").map((line) => JSON.parse(line) as string[]);

test("a picture becomes a checked GLB under models/, ready to go into a draft", async () => {
	await fs.rm(log, { force: true });
	const result = await make({ file: "hero.png" });
	expect(result).toMatchObject({ model: "models/hero.glb", source: "hero.png", asset: { path: "models/hero.glb", type: "model", name: "hero" } });
	expect(result).not.toHaveProperty("at");
	const saved = await fs.readFile(path.join(root, "models", "hero.glb"));
	expect(saved.subarray(0, 4).toString()).toBe("glTF");
	expect(result.bytes).toBe(saved.byteLength);
	// One frame with square pixels, from the start.
	const [run] = await ffmpegRuns();
	expect(run.join(" ")).toContain("-map 0:v:0 -frames:v 1 -vf scale=round(iw*sar):ih,setsar=1");
	expect(run).not.toContain("-ss");
});

test("a video's frame, picked with at", async () => {
	await fs.rm(log, { force: true });
	expect(await make({ file: "walk.mp4", name: "walk", at: 2.5 })).toMatchObject({ model: "models/walk.glb", at: 2.5 });
	const [run] = await ffmpegRuns();
	expect(run.slice(run.indexOf("-ss"), run.indexOf("-ss") + 4)).toEqual(["-ss", "2.5", "-i", path.join(root, "walk.mp4")]);
	await expect(make({ file: "blank.png" })).rejects.toThrow("No picture in blank.png.");
	await expect(make({ file: "blank.png", at: 2 })).rejects.toThrow("No picture in blank.png at 2 s (a picture has only second 0: leave out --at).");
	await expect(make({ file: "walk.mp4", at: -1 })).rejects.toThrow("Pass --at from 0");
});

test("a model that would not load, or no model, leaves the earlier file as it was", async () => {
	await make({ file: "hero.png", name: "keep" });
	const before = await fs.readFile(path.join(root, "models", "keep.glb"));
	const keep = { file: "hero.png", name: "keep" };
	// The reasons an import gives, word for word, so the editor shows them translated.
	const reason = async (mode: string) => make(keep, { setting: maker(mode) }).then(() => "", (error: Error) => error.message);
	expect(await reason("old")).toBe(MODEL_NOT_GLTF2);
	expect(await reason("external")).toBe(MODEL_EXTERNAL);
	expect(await reason("cut")).toBe(MODEL_DAMAGED);
	await expect(make(keep, { setting: maker("obj") })).rejects.toThrow("The image to 3D command wrote a file that is not a GLB.");
	await expect(make(keep, { setting: maker("none") })).rejects.toThrow("The image to 3D command finished without writing a model to --out.");
	await expect(make(keep, { setting: maker("fail") })).rejects.toThrow("The image to 3D command failed: no GPU found");
	expect(await fs.readFile(path.join(root, "models", "keep.glb"))).toEqual(before);
	expect((await fs.readdir(path.join(root, "models"))).filter((name) => name.startsWith("keep"))).toEqual(["keep.glb"]);
});

test("what to pass: a command, a name, a source, and --replace for an existing name", async () => {
	await expect(make({ file: "hero.png" }, { setting: "" })).rejects.toThrow("Set BOPENCUT_IMAGE_TO_3D to an image to 3D command first");
	await expect(make({ file: "hero.png", name: "a b" })).rejects.toThrow("Pass --name with 1-64 letters");
	await expect(make({})).rejects.toThrow("Pass a file under AGENT_FILES_ROOT");
	await expect(make({ file: "hero.png", replace: false })).rejects.toThrow("models/hero.glb already exists. Pass --replace");
});

test("the CLI takes a file or a project's media and a frame", () => {
	expect(parseArgs(["image-to-3d", "--name", "hero", "--file", "art/hero.png"])).toEqual({
		command: "image-to-3d", input: { name: "hero", file: "art/hero.png", projectId: undefined, media: undefined, at: undefined, replace: false }, timeoutMs: 1_800_000,
	});
	expect(parseArgs(["image-to-3d", "--name", "walk", "--file", "walk.mp4", "--at", "3", "--replace"])).toMatchObject({ input: { at: 3, replace: true } });
	expect(() => parseArgs(["image-to-3d", "--name", "hero"])).toThrow("Use image-to-3d --name NAME (--file PATH | --project-id ID --media NAME) [--at SECONDS]");
});

test("the editor's route: whether the command is set, and a picture of stored media to its model", async () => {
	expect(await handleToolGet("model3d", "").json()).toEqual({ available: false });
	expect(await handleToolGet("model3d", maker()).json()).toEqual({ available: true });
	const media = path.join(data, "projects", "editor", "media");
	await fs.mkdir(path.join(media, "_metadata"), { recursive: true });
	await fs.writeFile(path.join(media, "media-art.png"), "art");
	await fs.writeFile(path.join(media, "_metadata", "media-art.json"), JSON.stringify({ name: "Art", type: "image", diskFile: "media-art.png" }));
	const post = (body: unknown) => handleToolPost(new Request("http://localhost/api/agent/model3d", { method: "POST", body: JSON.stringify(body) }), "model3d",
		{ filesRoot: root, setting: maker(), runner: runProcess, ffmpeg });
	const done = await post({ projectId: "editor", mediaId: "media-art" });
	expect(done.status).toBe(200);
	expect(await done.json()).toMatchObject({ model: `models/${clipOutputName("editor", "media-art", -1, -1)}.glb` });
	const ranged = await post({ projectId: "editor", mediaId: "media-art", start: 0, end: 1 });
	expect(await ranged.json()).toEqual({ error: "Pass projectId and mediaId of a picture, with no range." });
	const scaled = await post({ projectId: "editor", mediaId: "media-art", scale: 2 });
	expect(await scaled.json()).toEqual({ error: "Pass a scale of 2 or 4 for Upscale only." });
});

test.skipIf(!Bun.which("ffmpeg"))("ffmpeg itself gives the command a PNG, also of a JPEG with wide pixels", async () => {
	await runProcess("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=40x40", "-vf", "setsar=2", "-frames:v", "1", "-y", path.join(root, "wide.jpg")]);
	const tool = path.join(data, "real-maker.js");
	// Refuses anything but a 80x40 PNG.
	await fs.writeFile(tool, `
		const fs = require("node:fs");
		${glbSource}
		const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
		const png = fs.readFileSync(arg("--in"));
		if (png.toString("latin1", 1, 4) !== "PNG" || png.readUInt32BE(16) !== 80 || png.readUInt32BE(20) !== 40) { console.error("not an 80x40 PNG"); process.exit(5); }
		fs.writeFileSync(arg("--out"), glb("2.0", {}));
	`);
	expect(await make({ file: "wide.jpg", name: "wide" }, { setting: `"${process.execPath}" "${tool}"`, ffmpeg: ["ffmpeg"] })).toMatchObject({ model: "models/wide.glb" });
});
