import type { BetterAuthRateLimitStorage } from "better-auth";
import type { Redis } from "@upstash/redis";

/**
 * One request counted in a fixed window that starts with the key's first request, in a single step on
 * the Redis server, so simultaneous requests cannot all pass one stale count. A key without an expiry
 * gets one, so a count can never stay forever. Returns the count and the window's milliseconds left.
 */
const CONSUME = `local count = redis.call("INCR", KEYS[1])
local left = redis.call("PTTL", KEYS[1])
if left < 0 then
	redis.call("EXPIRE", KEYS[1], ARGV[1])
	left = tonumber(ARGV[1]) * 1000
end
return {count, left}`;

/** Sign-in rate limits on Upstash Redis. Own key prefix: the earlier get/set storage kept JSON under the bare keys. */
export function redisRateLimitStorage(redis: Pick<Redis, "eval">): BetterAuthRateLimitStorage {
	return {
		consume: async (key, { window, max }) => {
			const [count, left] = await redis.eval<[number], [number, number]>(CONSUME, [`auth-rate-limit:${key}`], [window]);
			// Whole seconds, rounded up, so a retry never comes before the window frees up.
			return count <= max ? { allowed: true, retryAfter: null } : { allowed: false, retryAfter: Math.max(1, Math.ceil(left / 1000)) };
		},
	};
}
