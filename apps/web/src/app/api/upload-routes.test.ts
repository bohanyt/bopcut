import { describe, expect, test } from "bun:test";
import { AsyncLocalStorage } from "node:async_hooks";
import { readdirSync } from "node:fs";
import path from "node:path";

// Next's matcher helper reads AsyncLocalStorage from the global scope, as its server runtime sets it.
(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;
const { unstable_doesMiddlewareMatch } = await import("next/experimental/testing/server");
const { config } = await import("@/proxy");

/** The API folders the proxy leaves out (proxy.ts): their routes take uploads larger than 10 MB. */
const LEFT_OUT = ["storage", "agent"];
const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] as const;

function routeFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
		entry.isDirectory() ? routeFiles(path.join(dir, entry.name)) : entry.name === "route.ts" ? [path.join(dir, entry.name)] : [],
	);
}

describe("routes that take uploads", () => {
	test("are left out of the proxy, which would cut their bodies at 10 MB; pages and other API routes still go through it", () => {
		const proxied = (url: string) => unstable_doesMiddlewareMatch({ config, url, nextConfig: {} });
		expect(proxied("/api/storage/projects/p1/media/m1")).toBe(false);
		expect(proxied("/api/storage/projects/p1")).toBe(false);
		expect(proxied("/api/agent/cli/render")).toBe(false);
		expect(proxied("/api/agent/fonts")).toBe(false);
		expect(proxied("/api/sync/p1/ops")).toBe(true);
		expect(proxied("/api/mcp")).toBe(true);
		expect(proxied("/api/proxies")).toBe(true);
		expect(proxied("/api/storagex/p1")).toBe(true);
		expect(proxied("/editor/p1")).toBe(true);
		expect(proxied("/")).toBe(true);
		expect(proxied("/_next/static/chunks/app.js")).toBe(false);
	});

	const files = LEFT_OUT.flatMap((folder) => routeFiles(path.join(import.meta.dir, folder)));
	test("there are such routes to check", () => {
		expect(files.length).toBeGreaterThanOrEqual(5);
	});

	for (const file of files) {
		const name = path.relative(import.meta.dir, file).replaceAll("\\", "/");
		test(`${name} refuses, as the proxy does, another name for this machine and other sites' pages`, async () => {
			const route = (await import(file)) as Record<string, unknown>;
			const handlers = METHODS.filter((method) => typeof route[method] === "function");
			expect(handlers.length).toBeGreaterThan(0);
			for (const method of handlers) {
				const handler = route[method] as (request: Request, context: unknown) => Promise<Response> | Response;
				const url = `http://127.0.0.1:3000/api/${path.dirname(name)}/refused-check`;
				const context = { params: Promise.resolve({ slug: ["refused-check"], file: "refused-check" }) };
				const rebound = await handler(new Request(url, { method, headers: { host: "rebind.example:3000" } }), context);
				expect([method, rebound.status]).toEqual([method, 403]);
				const crossSite = await handler(new Request(url, { method, headers: { host: "127.0.0.1:3000", "sec-fetch-site": "cross-site" } }), context);
				expect([method, crossSite.status]).toEqual([method, 403]);
			}
		});
	}
});
