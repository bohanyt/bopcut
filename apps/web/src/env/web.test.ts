import { expect, test } from "bun:test";
import path from "node:path";

const HOSTED = ["DATABASE_URL", "BETTER_AUTH_SECRET", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "FREESOUND_CLIENT_ID", "FREESOUND_API_KEY"];
/** This environment without the hosted services' settings. */
const withoutHosted = () => Object.fromEntries(Object.entries(process.env)
	.filter((entry): entry is [string, string] => !HOSTED.includes(entry[0]) && entry[1] !== undefined));

test("the routes that use the hosted services import without their settings, as next build does", async () => {
	const env = withoutHosted();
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

test("each setting is checked on its own: a missing one is named, and one that is set works without the others", async () => {
	const env = withoutHosted();
	const script = [
		'const { webEnv, missingWebEnv } = await import("./src/env/web.ts");',
		'try { void webEnv.DATABASE_URL; } catch (error) { console.log(error.message); }',
		"console.log(webEnv.FREESOUND_API_KEY);",
		'console.log(missingWebEnv(["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "FREESOUND_API_KEY"]).join(" "));',
	].join("\n");
	const run = Bun.spawn([process.execPath, "--no-env-file", "-e", script], {
		cwd: path.join(import.meta.dir, "../.."), env: { ...env, NODE_ENV: "production", FREESOUND_API_KEY: "only-this-one" }, stdout: "pipe", stderr: "pipe",
	});
	const [code, out] = await Promise.all([run.exited, new Response(run.stdout).text()]);
	expect({ code, lines: out.trim().split(/\r?\n/) }).toEqual({
		code: 0,
		lines: [
			"DATABASE_URL is not set or not valid. Set it in apps/web/.env.local.",
			"only-this-one",
			"UPSTASH_REDIS_REST_URL UPSTASH_REDIS_REST_TOKEN",
		],
	});
}, 30_000);
