import { expect, test } from "bun:test";
import path from "node:path";

const HOSTED = ["DATABASE_URL", "BETTER_AUTH_SECRET", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "FREESOUND_CLIENT_ID", "FREESOUND_API_KEY"];

test("the routes that use the hosted services import without their settings, as next build does", async () => {
	const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !HOSTED.includes(key))) as Record<string, string>;
	const script = [
		'await import("./src/app/api/feedback/route.ts");',
		'await import("./src/app/api/sounds/search/route.ts");',
		'await import("./src/app/api/auth/[...all]/route.ts");',
		'const { webEnv } = await import("./src/env/web.ts");',
		// A value is still checked when it is read.
		'try { void webEnv.DATABASE_URL; console.log("not checked"); } catch { console.log("checked on use"); }',
	].join("\n");
	const run = Bun.spawn([process.execPath, "--no-env-file", "-e", script], {
		cwd: path.join(import.meta.dir, "../.."), env: { ...env, NODE_ENV: "production" }, stdout: "pipe", stderr: "pipe",
	});
	const [code, out, err] = await Promise.all([run.exited, new Response(run.stdout).text(), new Response(run.stderr).text()]);
	expect({ code, out: out.trim(), err: err.includes("ZodError") ? "ZodError" : "" }).toEqual({ code: 0, out: "checked on use", err: "" });
}, 30_000);
