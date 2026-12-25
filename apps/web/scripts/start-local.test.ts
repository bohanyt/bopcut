import { expect, test } from "bun:test";
import { execFileSync, spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { endLauncher } from "./end-launcher";

const launcher = fileURLToPath(new URL("../../../script/start-local.mjs", import.meta.url));
// The dotenv loader that Next's server runs when it starts, copied into each test build.
const nextEnv = path.dirname(createRequire(createRequire(import.meta.url).resolve("next/package.json")).resolve("@next/env/package.json"));
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, {
	cwd, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
}).trim();

// The launcher runs the editor's server under a Node from 20.9 on when the computer has one, else under Bun.
function expectedRuntime(): "bun" | "node" {
	try {
		const [major, minor] = execFileSync("node", ["--version"], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] })
			.trim().replace(/^v/, "").split(".").map(Number);
		return major > 20 || (major === 20 && minor >= 9) ? "node" : "bun";
	} catch {
		return "bun";
	}
}

async function freePort(): Promise<number> {
	const socket = net.createServer();
	await new Promise<void>((resolve) => socket.listen(0, "127.0.0.1", resolve));
	const address = socket.address();
	if (!address || typeof address === "string") throw new Error("Expected a test port");
	await new Promise<void>((resolve) => socket.close(() => resolve()));
	return address.port;
}

/** Answers on a port as bopcut does. */
const serveBopcut = (port: number) => Bun.serve({ port, hostname: "127.0.0.1", fetch: () => Response.json({ app: "bopcut", build: null }) });

test("startup updates a temporary clone and falls back after a failed build", async () => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "bopencut-start-test-"));
	const origin = path.join(root, "origin");
	const clone = path.join(root, "clone");
	const data = path.join(root, "data");
	const web = path.join(origin, "apps", "web");
	const build = `import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
const label = (await readFile("VERSION", "utf8")).trim();
if (label === "broken") process.exit(1);
// What next build leaves beside the standalone server.
await mkdir(".next/static", { recursive: true });
await writeFile(".next/static/chunk.js", label);
await mkdir(".next/server", { recursive: true });
await mkdir(".next/cache", { recursive: true });
await writeFile(".next/cache/entry", label);
const out = ".next/standalone/apps/web";
await mkdir(out, { recursive: true });
await mkdir(".next/standalone/node_modules/next", { recursive: true });
await writeFile(".next/standalone/node_modules/next/package.json", JSON.stringify({ name: "next" }));
await cp(process.env.TEST_NEXT_ENV, ".next/standalone/node_modules/@next/env", { recursive: true });
if (label === "bad-server") {
 await writeFile(out + "/server.js", "process.exit(1)");
 process.exit(0);
}
await writeFile(out + "/server.js", \`require("@next/env").loadEnvConfig(__dirname, false, { info() {}, error() {} });
const http = require("node:http");
const server = http.createServer((req, res) => {
 // Like the editor: the projects are on the home page, and /projects only redirects there.
 if (req.url === "/projects") {
  res.writeHead(307, { Location: "/" });
  return res.end();
 }
 res.end(JSON.stringify({ label: \${JSON.stringify(label)}, data: process.env.BOPENCUT_DATA, runtime: process.versions.bun ? "bun" : "node" }));
 // Not server.close(): under Bun it can wait forever for a connection that the launcher's check left open.
 if (req.url !== "/stop") return;
 res.on("close", () => process.exit(0));
 setTimeout(() => process.exit(0), 500);
});
server.listen(Number(process.env.PORT), process.env.HOSTNAME);\`);`;
	await fs.mkdir(web, { recursive: true });
	await fs.mkdir(data);
	await fs.mkdir(path.join(origin, "script"));
	await fs.writeFile(path.join(data, "original.txt"), "keep this file");
	await fs.copyFile(launcher, path.join(origin, "script", "start-local.mjs"));
	await fs.writeFile(path.join(origin, ".gitignore"), ".next/\nnode_modules/\n");
	await fs.writeFile(path.join(origin, "package.json"), JSON.stringify({ name: "test-root", workspaces: ["apps/*"] }));
	await fs.writeFile(path.join(web, "package.json"), JSON.stringify({ name: "test-editor", scripts: { build: "bun build.mjs" } }));
	await fs.writeFile(path.join(web, "build.mjs"), build);
	await fs.writeFile(path.join(web, "VERSION"), "first");
	execFileSync(process.execPath, ["--no-env-file", "install"], { cwd: origin, windowsHide: true, stdio: "pipe" });
	git(origin, "init", "-b", "main");
	git(origin, "config", "user.name", "Test");
	git(origin, "config", "user.email", "test@example.test");
	const commit = (message: string) => {
		git(origin, "add", ".");
		git(origin, "commit", "-m", message);
		return git(origin, "rev-parse", "HEAD");
	};
	const first = commit("First editor");
	git(root, "clone", origin, clone);
	const state = path.join(clone, ".git", "bopencut-local");
	const lock = path.join(state, "starting");
	const cached = async () => (await fs.readdir(path.join(state, "builds"))).sort();
	const port = await freePort();
	const url = `http://127.0.0.1:${port}`;
	const runtime = expectedRuntime();
	const start = (label: string, ...flags: string[]) => startWith(label, flags, { BOPENCUT_DATA: data }, data);
	async function startWith(label: string, flags: string[], folders: Record<string, string>, served: string, serverRuntime = runtime) {
		const processEnv: NodeJS.ProcessEnv = { ...process.env, BOPENCUT_AUTO_UPDATE: "1", BOPCUT_LANG: "en", TEST_NEXT_ENV: nextEnv };
		delete processEnv.BOPENCUT_DATA;
		delete processEnv.BOPENCUT_SERVER_RUNTIME;
		Object.assign(processEnv, folders);
		const launch = spawn(process.execPath, ["--no-env-file", "script/start-local.mjs", `--port=${port}`, ...flags], {
			cwd: clone, env: processEnv, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
		});
		let log = "";
		launch.stdout.on("data", (chunk) => { log += chunk; });
		launch.stderr.on("data", (chunk) => { log += chunk; });
		const exit = new Promise<number | null>((resolve) => launch.once("close", resolve));
		try {
			for (let attempt = 0; attempt < 250 && launch.exitCode === null && !log.includes("Open http"); attempt++) await Bun.sleep(20);
			if (!log.includes("Open http")) {
				// The whole log: a launcher that exited may still have output in its pipes.
				if (launch.exitCode === null) launch.kill();
				await exit;
				throw new Error(`Editor startup failed (exit ${launch.exitCode}).\n${log}`);
			}
			const response = await fetch(url);
			expect(await response.json()).toEqual({ label, data: served, runtime: serverRuntime });
		} finally {
			await endLauncher({ url, launcher: launch, ended: exit, log: () => log });
		}
		return log;
	}
	try {
		await fs.mkdir(lock, { recursive: true });
		const holder = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], { stdout: "ignore", stderr: "ignore" });
		try {
			await fs.writeFile(path.join(lock, `owner-${holder.pid}-starting-test`), "");
			// A second start waits for the one that holds the lock.
			const second = spawn(process.execPath, ["--no-env-file", "script/start-local.mjs", `--port=${port}`, "--no-update"], { cwd: clone, env: { ...process.env, BOPCUT_LANG: "en" }, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
			let said = "";
			second.stdout.on("data", (chunk) => { said += chunk; });
			for (let attempt = 0; attempt < 500 && second.exitCode === null && !said.includes("already starting"); attempt++) await Bun.sleep(20);
			expect(said).toContain("bopcut is already starting in another window");
			expect(second.exitCode).toBeNull();
			// Its editor opens: this window is done.
			const editor = serveBopcut(port);
			try {
				expect(await new Promise((resolve) => second.once("exit", resolve))).toBe(0);
			} finally {
				await editor.stop(true);
			}
		} finally {
			holder.kill("SIGKILL");
			await holder.exited;
		}
		// A lock from before the computer started (it lost power) is nobody's, also when another program has its number now.
		const stranger = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], { stdout: "ignore", stderr: "ignore" });
		try {
			await fs.rm(lock, { recursive: true, force: true });
			await fs.mkdir(lock);
			const left = path.join(lock, `owner-${stranger.pid}-starting-left`);
			await fs.writeFile(left, "");
			const before = new Date(Date.now() - os.uptime() * 1000 - 3_600_000);
			await fs.utimes(left, before, before);
			expect(await start("first", "--no-update")).toContain(`Starting the editor with ${runtime === "node" ? "Node v" : "Bun"}`);
		} finally {
			stranger.kill("SIGKILL");
			await stranger.exited;
		}
		expect(await cached()).toEqual([first]);
		// The static files moved into the build; the source checkout keeps only Next's cache (#1594).
		const sourceNext = path.join(state, "source", "apps", "web", ".next");
		expect(await fs.readdir(sourceNext)).toEqual(["cache"]);
		expect(await fs.readFile(path.join(state, "builds", first, "apps", "web", ".next", "static", "chunk.js"), "utf8")).toBe("first");
		// What an earlier launcher left goes at the next start, also when the build is already there.
		await fs.mkdir(path.join(sourceNext, "server"));
		// BOPENCUT_SERVER_RUNTIME=bun keeps the server on Bun even when Node is there.
		await startWith("first", ["--no-update"], { BOPENCUT_DATA: data, BOPENCUT_SERVER_RUNTIME: "bun" }, data, "bun");
		expect(await fs.readdir(sourceNext)).toEqual(["cache"]);
		if (process.platform !== "win32") {
			// A Node that cannot run the server: the launcher starts it with Bun instead.
			const brokenNode = path.join(root, "broken-node");
			await fs.mkdir(brokenNode);
			await fs.writeFile(path.join(brokenNode, "node"), '#!/bin/sh\n[ "$1" = "--version" ] && echo v22.0.0 && exit 0\nexit 1\n', { mode: 0o755 });
			const fallback = await startWith("first", ["--no-update"], {
				BOPENCUT_DATA: data, PATH: `${brokenNode}${path.delimiter}${process.env.PATH}`,
			}, data, "bun");
			expect(fallback).toContain("The editor did not start with Node v22.0.0. Trying Bun.");
			// A git that does not say where its folder is: the builds still stay out of the checkout, where they would stop updates.
			const quietGit = path.join(root, "quiet-git");
			await fs.mkdir(quietGit);
			await fs.writeFile(path.join(quietGit, "git"), `#!/bin/sh\n[ "$2" = "--absolute-git-dir" ] && exit 0\nexec "${execFileSync("which", ["git"], { encoding: "utf8" }).trim()}" "$@"\n`, { mode: 0o755 });
			await startWith("first", ["--no-update"], { BOPENCUT_DATA: data, PATH: `${quietGit}${path.delimiter}${process.env.PATH}` }, data);
			expect(git(clone, "status", "--porcelain")).toBe("");
			expect(await cached()).toEqual([first]);
		}
		await fs.writeFile(path.join(web, "VERSION"), "next");
		const migrations = path.join(web, "src", "services", "storage", "migrations");
		await fs.mkdir(migrations, { recursive: true });
		await fs.writeFile(path.join(migrations, "v2.ts"), "// Projects are saved in a newer way.");
		const next = commit("Editor update");
		expect(await start("first", "--no-update")).not.toContain("Updated bopcut");
		expect(git(clone, "rev-parse", "HEAD")).toBe(first);
		const localEdit = path.join(clone, "local-edit.txt");
		await fs.writeFile(localEdit, "keep this edit");
		expect(await start("first")).toContain("the checkout has local changes");
		expect(await fs.readFile(localEdit, "utf8")).toBe("keep this edit");
		await fs.unlink(localEdit);
		const updated = await start("next");
		expect(updated).toContain("Updated bopcut");
		// What to do about it, in plain words, and only with the update that brings it.
		const elsewhere = "Update bopcut on your other computers too, before you open these projects there.";
		expect(updated).toContain(elsewhere);
		expect(await start("next")).not.toContain(elsewhere);
		expect(git(clone, "rev-parse", "HEAD")).toBe(next);
		expect(await fs.readFile(path.join(state, "installed-commit"), "utf8")).toBe(first);
		expect(await cached()).toEqual([first, next].sort());
		await fs.writeFile(path.join(web, "VERSION"), "broken");
		const broken = commit("Broken editor update");
		expect(await start("next")).toContain("Update skipped: Editor build failed");
		expect(git(clone, "rev-parse", "HEAD")).toBe(next);
		const lockfile = path.join(origin, "bun.lock");
		const validLockfile = await fs.readFile(lockfile);
		await fs.writeFile(lockfile, "invalid lockfile\n");
		const badLockfile = commit("Broken dependency update");
		expect(await start("next")).toContain("Update skipped: Dependency installation failed");
		expect(git(clone, "rev-parse", "HEAD")).toBe(next);
		await fs.writeFile(lockfile, validLockfile);
		await fs.writeFile(path.join(web, "VERSION"), "bad-server");
		const badServer = commit("Broken runtime update");
		expect(await start("next")).toContain("Update skipped: The editor did not start");
		expect(git(clone, "rev-parse", "HEAD")).toBe(next);
		expect(await cached()).toEqual([first, next].sort());
		await fs.symlink(data, path.join(state, "builds", first, "data-link"), process.platform === "win32" ? "junction" : "dir");
		await fs.writeFile(path.join(web, "VERSION"), "newest");
		const newest = commit("Next working update");
		expect(await start("newest")).toContain("Updated bopcut");
		expect(git(clone, "rev-parse", "HEAD")).toBe(newest);
		expect(await cached()).toEqual([next, newest].sort());
		// Back from a version that works badly: the next start does not take it again, unless it is asked to.
		expect(await start("next", "--previous")).toContain("Back to the version before");
		expect(git(clone, "rev-parse", "HEAD")).toBe(next);
		const stayed = await start("next");
		expect(stayed).not.toContain("Updated bopcut");
		expect(stayed).not.toContain("Update skipped");
		expect(await start("newest", "--update-now")).toContain("Updated bopcut");
		expect(await cached()).toEqual([next, newest].sort());
		await fs.mkdir(lock);
		await start("newest", "--no-update");
		expect(await cached()).toEqual([next, newest].sort());
		// A checkout stopped halfway (the window closed while it was written) is completed by the next build.
		const source = path.join(state, "source");
		await fs.unlink(git(source, "rev-parse", "--path-format=absolute", "--git-path", "index"));
		await fs.unlink(path.join(source, "apps", "web", "VERSION"));
		await fs.rm(path.join(state, "builds", newest), { recursive: true });
		await start("newest", "--no-update");
		expect(git(source, "status", "--porcelain", "--untracked-files=no")).toBe("");
		expect((await fs.stat(path.join(source, "node_modules"))).isDirectory()).toBe(true);
		const log = (await fs.readFile(path.join(root, ".bopencut-updates.jsonl"), "utf8")).trim().split("\n").map((line) => JSON.parse(line));
		expect(log).toMatchObject([
			{ old: first, next, result: "skipped: the checkout has local changes" },
			{ old: first, next, result: "updated" },
			{ old: next, next: broken, result: "skipped: Editor build failed" },
			{ old: next, next: badLockfile, result: "skipped: Dependency installation failed" },
			{ old: next, next: badServer, result: "skipped: The editor did not start" },
			{ old: next, next: newest, result: "updated" },
			{ old: newest, next, result: "went back" },
			{ old: next, next: newest, result: "updated" },
		]);
		expect(await fs.readdir(data)).toEqual(["original.txt"]);
		expect(await fs.readFile(path.join(data, "original.txt"), "utf8")).toBe("keep this file");
		// A download that fails keeps the editor and names git's reason, not its last line.
		git(clone, "remote", "set-url", "origin", path.join(root, "missing"));
		expect(await start("newest")).toMatch(/Update skipped: fatal: .*missing.* does not appear to be a git repository\. Keeping/);
		// Next's server expands the value it is given for a key that an env file sets once more, so the launcher
		// escapes it: a "$" in the folder (after a "\" on Windows) still names the same folder there.
		const priced = path.join(root, "$5 footage");
		await fs.mkdir(priced);
		await fs.writeFile(path.join(clone, "apps", "web", ".env"), 'BOPENCUT_DATA="../../../\\$5 footage"\n');
		await startWith("newest", ["--no-update"], {}, priced);
	} finally {
		// Only this test's temporary repositories are removed.
		await fs.rm(root, { recursive: true, force: true });
	}
}, 120_000);

test("--open shows an editor that is already running in the browser", async () => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "bopencut-open-test-"));
	const windows = process.platform === "win32";
	const opener = path.join(root, windows ? "opener.cmd" : "opener.sh");
	const opened = path.join(root, "opened.txt");
	await fs.writeFile(opener, windows ? '@echo %1> "%~dp0opened.txt"\r\n' : '#!/bin/sh\necho "$1" > "$(dirname "$0")/opened.txt"\n', { mode: 0o755 });
	let app = "bopcut";
	const editor = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json({ app, build: null }) });
	const launch = async (flags: string[], browser: string) => {
		const child = Bun.spawn([process.execPath, "--no-env-file", launcher, `--port=${editor.port}`, ...flags], { cwd: root, env: { ...process.env, BOPCUT_LANG: "en", BROWSER: browser }, stdout: "pipe", stderr: "pipe", windowsHide: true });
		const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
		return { stdout, stderr, exitCode };
	};
	try {
		expect((await launch([], opener)).exitCode).toBe(0);
		expect((await launch(["--open"], "none")).exitCode).toBe(0);
		// Another program on the port that was asked for is not shown as bopcut.
		app = "something";
		expect(await launch(["--open"], opener)).toMatchObject({ exitCode: 1, stderr: expect.stringContaining(`Port ${editor.port} is used by another program`) });
		app = "bopcut";
		await Bun.sleep(300);
		expect(await fs.readdir(root)).toEqual([path.basename(opener)]);
		expect(await launch(["--open"], opener)).toMatchObject({ exitCode: 0, stdout: expect.stringContaining(`bopcut is already open at http://127.0.0.1:${editor.port}/`) });
		// The version that runs has to stop before the one before it can start.
		expect(await launch(["--previous"], "none")).toMatchObject({ exitCode: 1, stderr: expect.stringContaining("bopcut is open. Close its window first") });
		for (let attempt = 0; attempt < 100 && !(await fs.stat(opened).catch(() => null)); attempt++) await Bun.sleep(50);
		expect((await fs.readFile(opened, "utf8")).trim()).toBe(`http://127.0.0.1:${editor.port}/`);
	} finally {
		await editor.stop(true);
		await fs.rm(root, { recursive: true, force: true });
	}
}, 15_000);
