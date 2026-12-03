import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

/** The folders the editor server reads from its env files, which the commands must agree on. */
const SERVER_FOLDERS = ["BOPENCUT_DATA", "AGENT_WORKSPACE", "AGENT_FILES_ROOT"];
/** The files a production server (and the local launcher) loads them from. */
const SERVER_ENV_FILES = [".env", ".env.local", ".env.production", ".env.production.local"];

/**
 * The data, workspace and files-root folders that the editor server in `dir` takes from its env files, for
 * the keys `env` does not set. They come from Next's own loader, so they match the server: the last of two
 * assignments wins, comments and quotes are stripped, and `$` references expand. A relative folder is
 * resolved against `dir`, as the server and the launcher do. The loader runs in a child process, so it
 * cannot change this process's environment.
 */
export function serverFolders(dir: string, env: Record<string, string | undefined> = process.env): Record<string, string> {
	const wanted = SERVER_FOLDERS.filter((key) => env[key] === undefined);
	if (!wanted.length || !SERVER_ENV_FILES.some((name) => existsSync(path.join(dir, name)))) return {};
	const loader = createRequire(createRequire(import.meta.url).resolve("next/package.json")).resolve("@next/env");
	const read = `require(process.argv[1]).loadEnvConfig(process.argv[2], false, { info() {}, error() {} });
		console.log(JSON.stringify(${JSON.stringify(wanted)}.map((key) => process.env[key] ?? "")));`;
	const values: string[] = JSON.parse(execFileSync(process.execPath, [...(process.versions.bun ? ["--no-env-file"] : []), "-e", read, loader, dir], {
		// NODE_ENV picks the files: "test" would skip .env.local.
		env: { ...env, NODE_ENV: "production" as const }, encoding: "utf8", windowsHide: true,
	}));
	return Object.fromEntries(wanted.flatMap((key, index) => (values[index] ? [[key, path.resolve(dir, values[index])]] : [])));
}

/**
 * Loads `.env.local` into the environment for keys it does not set yet. The server folders are read as the
 * server reads them (see `serverFolders`); other settings keep this plain line parse.
 */
export function loadEnvLocal(file: string) {
	Object.assign(process.env, serverFolders(path.dirname(file)));
	if (!existsSync(file)) return;
	for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
		const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
		if (!m || line.trim().startsWith("#") || SERVER_FOLDERS.includes(m[1])) continue;
		const value = m[2].replace(/^(['"])(.*)\1$/, "$2");
		if (process.env[m[1]] === undefined) process.env[m[1]] = value;
	}
}

export function retrievalOptions(args: string[], usage: (message: string) => never) {
	const at = args.findIndex((a) => a === "--timeout" || a.startsWith("--timeout="));
	if (at < 0) return { args, timeout: undefined };
	const token = args[at];
	const paired = token === "--timeout";
	const seconds = Number(paired ? args[at + 1] : token.slice("--timeout=".length));
	const drop = paired ? 2 : 1;
	if (!(seconds > 0 && seconds <= 2_147_483)) usage("--timeout needs a positive number of seconds");
	return { args: [...args.slice(0, at), ...args.slice(at + drop)], timeout: Math.ceil(seconds * 1000) };
}

export async function runRetrievalCli(
	timeout: number | undefined,
	work: (signal: AbortSignal) => Promise<{ status: number; body: unknown }>,
) {
	const controller = new AbortController();
	const cancel = () => controller.abort();
	const timer = timeout === undefined ? undefined : setTimeout(cancel, timeout);
	process.on("SIGINT", cancel);
	process.on("SIGTERM", cancel);
	let status: number;
	try {
		const result = await work(controller.signal);
		console.log(JSON.stringify(result.body, null, 1));
		status = result.status;
	} finally {
		clearTimeout(timer);
		process.removeListener("SIGINT", cancel);
		process.removeListener("SIGTERM", cancel);
	}
	process.exit(status === 200 ? 0 : 1);
}
