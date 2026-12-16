import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { GET } from "@/app/api/lottie/player.wasm/route";
import { findPlayerWasm, playerWasm } from "./player-wasm-server";

const WASM = path.join("node_modules", "@lottiefiles", "dotlottie-web", "dist", "dotlottie-player.wasm");
const root = mkdtempSync(path.join(os.tmpdir(), "lottie-wasm-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("findPlayerWasm", () => {
	test("takes the nearest node_modules from the start up: the app's own, else the workspace root's", () => {
		const workspace = path.join(root, "find");
		const app = path.join(workspace, "apps", "web");
		const installed = new Set([path.join(workspace, WASM)]);
		expect(findPlayerWasm(app, (file) => installed.has(file))).toBe(path.join(workspace, WASM));
		installed.add(path.join(app, WASM));
		expect(findPlayerWasm(app, (file) => installed.has(file))).toBe(path.join(app, WASM));
	});

	test("finds nothing when the player is not installed", () => {
		expect(findPlayerWasm(path.join(root, "none", "apps", "web"), () => false)).toBeNull();
	});
});

test("playerWasm reads the installed file and tags it by size and time", async () => {
	const workspace = path.join(root, "read");
	const file = path.join(workspace, WASM);
	mkdirSync(path.dirname(file), { recursive: true });
	writeFileSync(file, new Uint8Array([0, 97, 115, 109]));
	const wasm = await playerWasm(path.join(workspace, "apps", "web"));
	expect(wasm && Array.from(wasm.bytes)).toEqual([0, 97, 115, 109]);
	expect(wasm?.tag).toMatch(/^"4-[0-9a-f]+"$/);
	expect(await playerWasm(path.join(root, "missing"))).toBeNull();
});

test("the route serves the installed player as WebAssembly, and answers 304 to the same tag", async () => {
	const response = await GET(new Request("http://localhost/api/lottie/player.wasm"));
	expect(response.status).toBe(200);
	expect(response.headers.get("content-type")).toBe("application/wasm");
	const bytes = new Uint8Array(await response.arrayBuffer());
	// Every WebAssembly module starts with "\0asm".
	expect(Array.from(bytes.subarray(0, 4))).toEqual([0, 97, 115, 109]);
	const tag = response.headers.get("etag");
	expect(tag).toBeTruthy();
	const again = await GET(new Request("http://localhost/api/lottie/player.wasm", { headers: { "If-None-Match": tag ?? "" } }));
	expect(again.status).toBe(304);
});
