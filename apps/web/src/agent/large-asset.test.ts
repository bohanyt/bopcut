// A large video or sound an agent names is read in parts and copied by the server: held whole in the
// page, Chrome refuses it ("Failed to fetch") when the disk with its profile is nearly full.
import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { MediaAsset } from "@/media/types";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));

const NAMES = ["AGENT_FILES_ROOT", "AGENT_WORKSPACE", "BOPENCUT_DATA"] as const;
const before = NAMES.map((name) => process.env[name]);
const root = await fs.mkdtemp(path.join(os.tmpdir(), "bopencut-large-"));
const files = path.join(root, "files"), data = path.join(root, "data");
// The agent route reads its folders as it loads.
process.env.AGENT_FILES_ROOT = files;
process.env.AGENT_WORKSPACE = path.join(root, "workspace");
process.env.BOPENCUT_DATA = data;
const agent = await import("@/app/api/agent/[...slug]/route");
const storage = await import("@/app/api/storage/[...slug]/route");
const { prepareBundleAsset, READ_IN_PARTS_BYTES } = await import("./asset-loading");
const { storageService } = await import("@/services/storage/service");
const { isRemoteMediaFile, readMediaBytes } = await import("@/media/media-file");
afterAll(async () => {
	for (const [index, name] of NAMES.entries()) {
		if (before[index] === undefined) delete process.env[name];
		else process.env[name] = before[index];
	}
	await fs.rm(root, { recursive: true, force: true });
});

/** A 48 kHz mono 16-bit WAV of `size` bytes, a sawtooth. */
function wav(size: number): Buffer {
	const bytes = Buffer.alloc(size);
	bytes.write("RIFF", 0); bytes.writeUInt32LE(size - 8, 4); bytes.write("WAVEfmt ", 8);
	bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
	bytes.writeUInt32LE(48_000, 24); bytes.writeUInt32LE(96_000, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
	bytes.write("data", 36); bytes.writeUInt32LE(size - 44, 40);
	for (let at = 44; at + 1 < size; at += 2) bytes.writeInt16LE((at % 20_000) - 10_000, at);
	return bytes;
}
const LARGE = READ_IN_PARTS_BYTES + 4096;
beforeAll(async () => {
	await fs.mkdir(files, { recursive: true });
	await fs.writeFile(path.join(root, "outside.wav"), wav(1000));
});

const realFetch = globalThis.fetch;
const realDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
/** The page's requests: method, path, and whether a body went with it. */
let sent: string[];
beforeEach(async () => {
	await fs.writeFile(path.join(files, "long.wav"), wav(LARGE));
	sent = [];
	globalThis.fetch = (async (url: string, init?: RequestInit) => {
		const request = new Request(`http://127.0.0.1:3021${url}`, init);
		const [, , api, ...slug] = new URL(request.url).pathname.split("/");
		sent.push(`${request.method} ${api}/${slug[0]}${request.headers.has("range") ? " range" : ""}${request.method === "PUT" ? ` ${(init?.body as Blob | undefined)?.size ?? 0} bytes` : ""}`);
		const route = (api === "agent" ? agent : storage) as unknown as Record<string, (req: Request, ctx: { params: Promise<{ slug: string[] }> }) => Promise<Response>>;
		return route[request.method](request, { params: Promise.resolve({ slug: slug.map(decodeURIComponent) }) });
	}) as unknown as typeof fetch;
	// The browser's player gives no length here: it is read from the file.
	const element = { onerror: null as (() => void) | null, removeAttribute() {}, load() { queueMicrotask(() => this.onerror?.()); }, set src(_: string) {} };
	Object.defineProperty(globalThis, "document", { value: { createElement: () => element }, configurable: true, writable: true });
});
afterEach(() => {
	globalThis.fetch = realFetch;
	if (realDocument) Object.defineProperty(globalThis, "document", realDocument);
	else Reflect.deleteProperty(globalThis, "document");
});

const prepare = async (name: string): Promise<MediaAsset> =>
	(await prepareBundleAsset({ asset: { key: "a", type: "audio", name: "Long", path: name } as never, signal: new AbortController().signal })).mediaAsset;
const save = (projectId: string, mediaAsset: MediaAsset) => storageService.saveMediaAsset({ projectId, mediaAsset });
const leftovers = () => fs.readdir(path.join(data, "uploads")).catch(() => []);

test("a large file is read in parts and copied by the server, and the project then reads its own copy", async () => {
	const asset = await prepare("long.wav");
	expect(asset.duration).toBeCloseTo((LARGE - 44) / 96_000, 2);
	expect(asset.importedFrom).toMatchObject({ name: "long.wav", size: LARGE });
	// One whole answer, given up at its headers; everything after it asks for a part.
	expect(sent.filter((line) => line === "GET agent/file")).toHaveLength(1);
	expect(sent).toContain("GET agent/file range");

	await save("large", asset);
	expect(sent.filter((line) => line.startsWith("PUT"))).toEqual(["PUT storage/projects 0 bytes"]);
	expect(isRemoteMediaFile(asset.file) && asset.file.url).toBe(`/api/storage/projects/large/media/${asset.id}`);
	expect(asset.url).toBe(`/api/storage/projects/large/media/${asset.id}`);
	const stored = await fs.readFile(path.join(data, "projects", "large", "media", `${asset.id}.wav`));
	expect(stored.equals(wav(LARGE))).toBe(true);
	expect(await leftovers()).toEqual([]);

	// The agent's file may be written over or deleted: the project does not change.
	await fs.writeFile(path.join(files, "long.wav"), "gone");
	expect(Buffer.from(await readMediaBytes(asset.file, 0, 4)).toString()).toBe("RIFF");
	const [opened] = await storageService.loadAllMediaAssets({ projectId: "large", usedIds: new Set([asset.id]) });
	expect(opened).toMatchObject({ id: asset.id, name: "Long", type: "audio" });
	expect(opened.file.size).toBe(LARGE);
}, 30_000);

test("a small file is still read whole and uploaded", async () => {
	await fs.writeFile(path.join(files, "short.wav"), wav(96_044));
	const asset = await prepare("short.wav");
	expect(asset.file).toBeInstanceOf(File);
	await save("small", asset);
	expect(sent.filter((line) => line.startsWith("PUT"))).toEqual(["PUT storage/projects 96044 bytes"]);
});

test("a file changed since it was read is refused, and nothing of it is kept", async () => {
	const asset = await prepare("long.wav");
	await fs.writeFile(path.join(files, "long.wav"), wav(LARGE + 2));
	await expect(save("changed", asset)).rejects.toThrow("The file changed while it was imported");
	await fs.rm(path.join(files, "long.wav"));
	await expect(save("changed", asset)).rejects.toThrow("The file is not there any more");
	expect(await leftovers()).toEqual([]);
	expect(await fs.readdir(path.join(data, "projects", "changed")).catch(() => [])).toEqual([]);
}, 30_000);

test("a full disk is named, with what is left on it", async () => {
	const asset = await prepare("long.wav");
	const full = async () => { throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" }); };
	const copy = spyOn(fs, "copyFile").mockImplementation(full);
	// Another project has it already: sharing that one would take no room.
	const link = spyOn(fs, "link").mockImplementation(full);
	try {
		await expect(save("full", asset)).rejects.toThrow(/The disk with the projects folder is full \(\d+ MB free\): .*Free some space/);
	} finally {
		copy.mockRestore();
		link.mockRestore();
	}
});

test("a fetched part of an online video is not stored a second time (#419)", async () => {
	await fs.mkdir(path.join(files, "retrieved"), { recursive: true });
	await fs.copyFile(path.join(files, "long.wav"), path.join(files, "retrieved", "part.wav"));
	await save("fetched", await prepare("retrieved/part.wav"));
	expect((await fs.stat(path.join(files, "retrieved", "part.wav"))).nlink).toBeGreaterThan(1);
	// Through that folder, but not in it: a file of the person is still copied.
	await save("around", await prepare("retrieved/../long.wav"));
	expect((await fs.stat(path.join(files, "long.wav"))).nlink).toBe(1);
});

test("a file that is not there is said to be missing, and where it was looked for", async () => {
	await expect(prepare("set/none.wav")).rejects.toThrow("Cannot read asset: set/none.wav (there is no such file in the files folder");
});

test("only a file under the files root is copied", async () => {
	const { size, mtimeMs } = await fs.stat(path.join(root, "outside.wav"));
	const answer = await storage.PUT(new Request("http://127.0.0.1:3021/api/storage/projects/out/media/m", {
		method: "PUT",
		headers: {
			"x-media-metadata": encodeURIComponent(JSON.stringify({ id: "m", fileName: "m.wav", fileType: "audio/wav" })),
			"x-media-agent-file": encodeURIComponent(JSON.stringify({ path: "../outside.wav", size, modified: Math.floor(mtimeMs) })),
		},
	}), { params: Promise.resolve({ slug: ["projects", "out", "media", "m"] }) });
	expect(answer.status).toBe(400);
	expect(await fs.readdir(path.join(data, "projects", "out")).catch(() => [])).toEqual([]);
});
