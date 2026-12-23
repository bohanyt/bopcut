import { expect, test } from "bun:test";
import type { NextConfig } from "next";
import path from "node:path";

async function loadNextConfig(): Promise<NextConfig> {
	const stamp = `${Date.now()}-${Math.random()}`;
	const mod = await import(`../next.config.ts?${stamp}`);
	return await (mod.default as Promise<NextConfig>);
}

test("standalone output only when BOPENCUT_STANDALONE=1", async () => {
	const prev = process.env.BOPENCUT_STANDALONE;
	try {
		delete process.env.BOPENCUT_STANDALONE;
		const without = await loadNextConfig();
		expect(without.output).toBeUndefined();

		process.env.BOPENCUT_STANDALONE = "1";
		const withStandalone = await loadNextConfig();
		expect(withStandalone.output).toBe("standalone");
		const repositoryRoot = path.resolve(import.meta.dir, "../../..");
		expect(withStandalone.outputFileTracingRoot).toBe(repositoryRoot);
		expect(withStandalone.turbopack?.root).toBe(repositoryRoot);
	} finally {
		if (prev === undefined) delete process.env.BOPENCUT_STANDALONE;
		else process.env.BOPENCUT_STANDALONE = prev;
	}
});

test("a standalone build keeps the Lottie player's WebAssembly, which its route reads by path", async () => {
	const prev = process.env.BOPENCUT_STANDALONE;
	try {
		process.env.BOPENCUT_STANDALONE = "1";
		const config = await loadNextConfig();
		const { LOTTIE_WASM_PATH } = await import("../src/lottie/lottie-player");
		const files = config.outputFileTracingIncludes?.[LOTTIE_WASM_PATH] ?? [];
		const appDir = path.resolve(import.meta.dir, "..");
		expect(await Bun.file(path.join(appDir, "src/app", LOTTIE_WASM_PATH, "route.ts")).exists()).toBe(true);
		const installed = await Promise.all(files.map((file) => Bun.file(path.join(appDir, file)).exists()));
		expect(installed).toContain(true);
	} finally {
		if (prev === undefined) delete process.env.BOPENCUT_STANDALONE;
		else process.env.BOPENCUT_STANDALONE = prev;
	}
});

test("a standalone build keeps the text data the canvas library reads from beside itself on Windows", async () => {
	const prev = process.env.BOPENCUT_STANDALONE;
	try {
		process.env.BOPENCUT_STANDALONE = "1";
		const files = (await loadNextConfig()).outputFileTracingIncludes?.["/**"] ?? [];
		const wanted = "node_modules/@napi-rs/canvas-win32-x64-msvc/icudtl.dat";
		expect(files.some((file) => new Bun.Glob(file.replace(/^[./]+/, "")).match(wanted))).toBe(true);
		if (process.platform !== "win32" || process.arch !== "x64") return;
		expect(await Bun.file(path.resolve(import.meta.dir, "../../..", wanted)).exists()).toBe(true);
	} finally {
		if (prev === undefined) delete process.env.BOPENCUT_STANDALONE;
		else process.env.BOPENCUT_STANDALONE = prev;
	}
});
