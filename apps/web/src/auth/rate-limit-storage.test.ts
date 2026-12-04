import { describe, expect, test } from "bun:test";
import { redisRateLimitStorage } from "./rate-limit-storage";

/** Stands in for the Lua script: counts per key and reports a fixed remaining time in milliseconds. */
function fakeRedis(left: number) {
	const counts = new Map<string, number>();
	const calls: { keys: string[]; args: unknown[] }[] = [];
	return {
		calls,
		eval: (async (_script: string, keys: string[], args: unknown[]) => {
			calls.push({ keys, args });
			const count = (counts.get(keys[0]) ?? 0) + 1;
			counts.set(keys[0], count);
			return [count, left];
		}) as never,
	};
}

describe("redisRateLimitStorage", () => {
	test("allows up to the limit in a window, then reports when the window frees up", async () => {
		const redis = fakeRedis(6_400);
		const storage = redisRateLimitStorage(redis);
		const rule = { window: 10, max: 2 };
		expect(await storage.consume("1.2.3.4/sign-in", rule)).toEqual({ allowed: true, retryAfter: null });
		expect(await storage.consume("1.2.3.4/sign-in", rule)).toEqual({ allowed: true, retryAfter: null });
		expect(await storage.consume("1.2.3.4/sign-in", rule)).toEqual({ allowed: false, retryAfter: 7 });
		expect(await storage.consume("5.6.7.8/sign-in", rule)).toEqual({ allowed: true, retryAfter: null });
		expect(redis.calls[0]).toEqual({ keys: ["auth-rate-limit:1.2.3.4/sign-in"], args: [10] });
	});

	test("rounds the time left up to whole seconds, at least one", async () => {
		const rule = { window: 10, max: 0 };
		expect(await redisRateLimitStorage(fakeRedis(200)).consume("k", rule)).toEqual({ allowed: false, retryAfter: 1 });
		expect(await redisRateLimitStorage(fakeRedis(9_001)).consume("k", rule)).toEqual({ allowed: false, retryAfter: 10 });
		expect(await redisRateLimitStorage(fakeRedis(0)).consume("k", rule)).toEqual({ allowed: false, retryAfter: 1 });
	});
});
