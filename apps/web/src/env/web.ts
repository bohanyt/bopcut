import { z } from "zod";

const webEnvSchema = z.object({
	// Node
	NODE_ENV: z.enum(["development", "production", "test"]),
	ANALYZE: z.string().optional(),
	NEXT_RUNTIME: z.enum(["nodejs", "edge"]).optional(),

	// Public
	NEXT_PUBLIC_SITE_URL: z.url().default("http://localhost:3000"),

	// Server
	DATABASE_URL: z.string().refine(
		(url) =>
			url.startsWith("postgres://") || url.startsWith("postgresql://"),
		"DATABASE_URL must be a postgres:// or postgresql:// URL",
	),

	BETTER_AUTH_SECRET: z.string(),
	UPSTASH_REDIS_REST_URL: z.url(),
	UPSTASH_REDIS_REST_TOKEN: z.string(),
	FREESOUND_CLIENT_ID: z.string(),
	FREESOUND_API_KEY: z.string(),
});

export type WebEnv = z.infer<typeof webEnvSchema>;

let parsed: WebEnv | null = null;

/**
 * The hosted services' settings (database, Redis, sign-in, Freesound), checked when a value is first
 * read, not when a module imports this file. `next build` imports every route, so a local bopcut
 * without these services builds and runs; only a request that needs a missing one fails.
 */
export function getWebEnv(): WebEnv {
	parsed ??= webEnvSchema.parse(process.env);
	return parsed;
}

export const webEnv: WebEnv = new Proxy({} as WebEnv, {
	get: (_target, key) => getWebEnv()[key as keyof WebEnv],
});
