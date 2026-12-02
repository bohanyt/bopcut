import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { NextRequest } from "next/server";
import * as rateLimit from "@/auth/rate-limit";
import { GET, freesoundSearchRequest, searchPageLink } from "@/app/api/sounds/search/route";
import { webEnv } from "@/env/web";

// The hosted settings the route reads, only where the environment has none.
const NEEDED: Record<string, string> = {
	DATABASE_URL: "postgres://user:pass@localhost/db",
	BETTER_AUTH_SECRET: "auth secret",
	UPSTASH_REDIS_REST_URL: "https://redis.example",
	UPSTASH_REDIS_REST_TOKEN: "redis token",
	FREESOUND_CLIENT_ID: "client",
	FREESOUND_API_KEY: "FREESOUND-KEY-123",
};
const added: string[] = [];
beforeAll(() => {
	for (const [name, value] of Object.entries(NEEDED)) {
		if (process.env[name] !== undefined) continue;
		process.env[name] = value;
		added.push(name);
	}
});
afterAll(() => {
	for (const name of added) delete process.env[name];
});

test("a server without the search settings answers 503 naming them, before the rate limit or Freesound", async () => {
	const saved = { UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL, FREESOUND_API_KEY: process.env.FREESOUND_API_KEY };
	for (const name of Object.keys(saved)) delete process.env[name];
	const limits = spyOn(rateLimit, "checkRateLimit");
	const freesound = spyOn(globalThis, "fetch");
	try {
		const response = await GET(new NextRequest("http://localhost:3000/api/sounds/search?page_size=50&sort=downloads"));
		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({
			error: "Sound search is not set up on this server: set UPSTASH_REDIS_REST_URL, FREESOUND_API_KEY in apps/web/.env.local",
			missing: ["UPSTASH_REDIS_REST_URL", "FREESOUND_API_KEY"],
		});
		expect(limits).not.toHaveBeenCalled();
		expect(freesound).not.toHaveBeenCalled();
	} finally {
		for (const [name, value] of Object.entries(saved)) if (value !== undefined) process.env[name] = value;
		limits.mockRestore();
		freesound.mockRestore();
	}
});

test("the key is sent in a header, not in the URL", () => {
	const { url, init } = freesoundSearchRequest({ params: new URLSearchParams({ query: "boom", page: "1" }), key: "KEY" });
	expect(url).toBe("https://freesound.org/apiv2/search/text/?query=boom&page=1");
	expect(new Headers(init.headers).get("Authorization")).toBe("Token KEY");
});

test("page links are this route's own, for the same search", () => {
	expect(searchPageLink({ requestUrl: "http://localhost:3000/api/sounds/search?q=boom&type=effects&page=1&commercial_only=true", page: 2 }))
		.toBe("/api/sounds/search?q=boom&type=effects&page=2&commercial_only=true");
});

test("a page link from Freesound that holds the key never reaches the caller", async () => {
	const key = webEnv.FREESOUND_API_KEY;
	const limits = spyOn(rateLimit, "checkRateLimit").mockResolvedValue({ success: true, limited: false });
	const freesound = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async () => Response.json({
		count: 40,
		// The worst case: Freesound repeats the request's query, key included.
		next: `https://freesound.org/apiv2/search/text/?query=boom&page=3&token=${key}`,
		previous: `https://freesound.org/apiv2/search/text/?query=boom&page=1&token=${key}`,
		results: [],
	}), { preconnect: fetch.preconnect }));
	try {
		const response = await GET(new NextRequest("http://localhost:3000/api/sounds/search?q=boom&type=effects&page=2&commercial_only=true"));
		const text = await response.text();
		expect(response.status).toBe(200);
		expect(text).not.toContain(key);
		expect(JSON.parse(text)).toMatchObject({
			next: "/api/sounds/search?q=boom&type=effects&page=3&commercial_only=true",
			previous: "/api/sounds/search?q=boom&type=effects&page=1&commercial_only=true",
		});
		const [url, init] = freesound.mock.calls[0] ?? [];
		expect(String(url)).not.toContain(key);
		expect(String(url)).not.toContain("token=");
		expect(new Headers(init?.headers).get("Authorization")).toBe(`Token ${key}`);
	} finally {
		limits.mockRestore();
		freesound.mockRestore();
	}
});

test("without more pages there are no links", async () => {
	const limits = spyOn(rateLimit, "checkRateLimit").mockResolvedValue({ success: true, limited: false });
	const freesound = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async () => Response.json({ count: 1, next: null, previous: null, results: [] }), { preconnect: fetch.preconnect }));
	try {
		const response = await GET(new NextRequest("http://localhost:3000/api/sounds/search?q=boom&page=1"));
		expect(await response.json()).toMatchObject({ next: null, previous: null, count: 1 });
	} finally {
		limits.mockRestore();
		freesound.mockRestore();
	}
});
