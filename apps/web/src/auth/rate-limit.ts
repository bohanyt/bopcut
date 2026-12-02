import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { webEnv } from "@/env/web";

let limiter: Ratelimit | null = null;

/** Made on the first request (see getWebEnv): importing a route that rate-limits needs no Redis. */
function baseRateLimit(): Ratelimit {
	limiter ??= new Ratelimit({
		redis: new Redis({
			url: webEnv.UPSTASH_REDIS_REST_URL,
			token: webEnv.UPSTASH_REDIS_REST_TOKEN,
		}),
		limiter: Ratelimit.slidingWindow(100, "1 m"), // 100 requests per minute
		analytics: true,
		prefix: "rate-limit",
	});
	return limiter;
}

export async function checkRateLimit({ request }: { request: Request }) {
	const ip = request.headers.get("x-forwarded-for") ?? "anonymous";
	const { success } = await baseRateLimit().limit(ip);
	return { success, limited: !success };
}
