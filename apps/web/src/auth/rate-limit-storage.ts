import type { BetterAuthRateLimitStorage } from "better-auth";
import type { Redis } from "@upstash/redis";

/**
 * One request counted in a fixed window that starts with the key's first request, in a single step on
 * the Redis server, so simultaneous requests cannot all pass one stale count. A key without an expiry
 * gets one, so a count can never stay forever.
 */
const CONSUME = `local count = redis.call("INCR", KEYS[1])
local ttl = redis.call("TTL", KEYS[1])
if ttl < 0 then
	redis.call("EXPIRE", KEYS[1], ARGV[1])
	ttl = tonumber(ARGV[1])
end
return {count, ttl}`;

/** Sign-in rate limits on Upstash Redis. Own key prefix: the earlier get/set storage kept JSON under the bare keys. */
export function redisRateLimitStorage(redis: Pick<Redis, "eval">): BetterAuthRateLimitStorage {
	return {
		consume: async (key, { window, max }) => {
			const [count, ttl] = await redis.eval<[number], [number, number]>(CONSUME, [`auth-rate-limit:${key}`], [window]);
			return count <= max ? { allowed: true, retryAfter: null } : { allowed: false, retryAfter: ttl > 0 ? ttl : window };
		},
	};
}
