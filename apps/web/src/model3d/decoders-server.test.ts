import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { GET } from "@/app/api/model3d/decoders/[file]/route";
import { DECODER_FILES, findDecoder, modelDecoder } from "./decoders-server";
import { DECODERS_PATH } from "./formats";

const LIBS = path.join("node_modules", "three", "examples", "jsm", "libs");
const get = (name: string, headers?: HeadersInit) =>
	GET(new Request(`http://localhost${DECODERS_PATH}${name}`, { headers }), { params: Promise.resolve({ file: name }) });

describe("findDecoder", () => {
	test("takes the nearest node_modules from the start up: the app's own, else the workspace root's", () => {
		const workspace = path.resolve("/workspace");
		const app = path.join(workspace, "apps", "web");
		const wrapper = (dir: string) => path.join(dir, LIBS, "draco", "gltf", "draco_wasm_wrapper.js");
		const installed = new Set([wrapper(workspace)]);
		expect(findDecoder("draco_wasm_wrapper.js", app, (file) => installed.has(file))).toBe(wrapper(workspace));
		installed.add(wrapper(app));
		expect(findDecoder("draco_wasm_wrapper.js", app, (file) => installed.has(file))).toBe(wrapper(app));
	});

	test("a decoder that is there but cannot be read fails, unlike one that is not installed", async () => {
		const workspace = mkdtempSync(path.join(os.tmpdir(), "model-decoders-"));
		try {
			// A folder where the file should be: found, but not readable as a file.
			mkdirSync(path.join(workspace, LIBS, "draco", "gltf", "draco_decoder.wasm"), { recursive: true });
			await expect(modelDecoder("draco_decoder.wasm", workspace)).rejects.toThrow();
			expect(await modelDecoder("basis_transcoder.wasm", workspace)).toBeNull();
		} finally {
			rmSync(workspace, { recursive: true, force: true });
		}
	});

	test("serves only the decoders: no other file under three, and nothing outside it", () => {
		for (const name of ["draco_decoder.js", "../../../package.json", "..\\..\\three.module.js", "constructor", "__proto__", ""]) {
			expect(findDecoder(name, process.cwd(), () => true)).toBeNull();
		}
	});
});

describe("the decoders route", () => {
	test("serves each decoder installed with three, as script or WebAssembly, and answers 304 to the same tag", async () => {
		for (const [name, { type }] of Object.entries(DECODER_FILES)) {
			const response = await get(name);
			expect(response.status).toBe(200);
			expect(response.headers.get("content-type")).toBe(type);
			const installed = readFileSync(findDecoder(name, process.cwd()) ?? "");
			expect(Buffer.from(await response.arrayBuffer()).equals(installed)).toBe(true);
			if (type === "application/wasm") expect([...installed.subarray(0, 4)]).toEqual([0, 97, 115, 109]);
			const again = await get(name, { "If-None-Match": response.headers.get("etag") ?? "" });
			expect(again.status).toBe(304);
		}
	});

	test("answers 404 to any other name", async () => {
		expect((await get("draco_decoder.js")).status).toBe(404);
		expect((await get("..%2F..%2Fpackage.json")).status).toBe(404);
	});
});
