import { describe, expect, test } from "bun:test";
import { redisRateLimitStorage } from "./rate-limit-storage";

/** Stands in for the Lua script: counts per key and reports a fixed remaining time. */
function fakeRedis(ttl: number) {
	const counts = new Map<string, number>();
	const calls: { keys: string[]; args: unknown[] }[] = [];
	return {
		calls,
		eval: (async (_script: string, keys: string[], args: unknown[]) => {
			calls.push({ keys, args });
			const count = (counts.get(keys[0]) ?? 0) + 1;
			counts.set(keys[0], count);
			return [count, ttl];
		}) as never,
	};
}

describe("redisRateLimitStorage", () => {
	test("allows up to the limit in a window, then reports when the window frees up", async () => {
		const redis = fakeRedis(7);
		const storage = redisRateLimitStorage(redis);
		const rule = { window: 10, max: 2 };
		expect(await storage.consume("1.2.3.4/sign-in", rule)).toEqual({ allowed: true, retryAfter: null });
		expect(await storage.consume("1.2.3.4/sign-in", rule)).toEqual({ allowed: true, retryAfter: null });
		expect(await storage.consume("1.2.3.4/sign-in", rule)).toEqual({ allowed: false, retryAfter: 7 });
		expect(await storage.consume("5.6.7.8/sign-in", rule)).toEqual({ allowed: true, retryAfter: null });
		expect(redis.calls[0]).toEqual({ keys: ["auth-rate-limit:1.2.3.4/sign-in"], args: [10] });
	});

	test("falls back to the whole window when Redis reports no remaining time", async () => {
		const storage = redisRateLimitStorage(fakeRedis(-1));
		await storage.consume("k", { window: 60, max: 0 });
		expect(await storage.consume("k", { window: 60, max: 0 })).toEqual({ allowed: false, retryAfter: 60 });
	});
});
