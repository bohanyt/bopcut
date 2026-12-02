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

const fields = Object.entries(webEnvSchema.shape);
const read = new Map<string, unknown>();

/** One setting, checked the first time it is read. A setting that is not set or not valid is named. */
function readSetting(name: string): unknown {
	if (read.has(name)) return read.get(name);
	const field = fields.find(([key]) => key === name)?.[1];
	if (!field) return undefined;
	const result = field.safeParse(process.env[name]);
	if (!result.success) throw new Error(`${name} is not set or not valid. Set it in apps/web/.env.local.`);
	read.set(name, result.data);
	return result.data;
}

/** The settings among `names` that are not set or not valid, so a route can say what it lacks. */
export function missingWebEnv(names: readonly (keyof WebEnv)[]): (keyof WebEnv)[] {
	return names.filter((name) => fields.find(([key]) => key === name)?.[1].safeParse(process.env[name]).success !== true);
}

/**
 * The hosted services' settings (database, Redis, sign-in, Freesound), each checked when it is first
 * read, not when a module imports this file. `next build` imports every route, so a local bopcut
 * without these services builds and runs; only a request that needs a missing one fails, naming it.
 */
export const webEnv: WebEnv = new Proxy({} as WebEnv, {
	get: (_target, key) => (typeof key === "string" ? readSetting(key) : undefined),
});
