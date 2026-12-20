import { execFileSync, spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));
const web = "apps/web";
const host = "127.0.0.1";
const envFiles = [".env", ".env.local", ".env.production", ".env.production.local"];
const bun = process.versions.bun ? process.execPath : "bun";
const runtimeFlags = process.versions.bun ? ["--no-env-file"] : [];

// Next's standalone server is made for Node. On Windows some Bun versions cannot load parts of it (every page
// fails with "Expected CommonJS module to have a function wrapper"), so a recent Node runs it when the computer
// has one, and Bun only when Node cannot. BOPENCUT_SERVER_RUNTIME=bun keeps it on Bun.
const ownRuntime = { command: process.execPath, flags: runtimeFlags, name: process.versions.bun ? "Bun" : "Node" };
function serverRuntime() {
	if (!process.versions.bun || process.env.BOPENCUT_SERVER_RUNTIME === "bun") return ownRuntime;
	try {
		const version = execFileSync("node", ["--version"], {
			encoding: "utf8", windowsHide: true, timeout: 10_000, stdio: ["ignore", "pipe", "ignore"],
		}).trim();
		const [major, minor] = version.replace(/^v/, "").split(".").map(Number);
		// The oldest Node that Next 16 runs on.
		if (major > 20 || (major === 20 && minor >= 9)) return { command: "node", flags: [], name: `Node ${version}` };
	} catch { /* No Node on this computer (only node.exe counts on Windows): Bun runs the server. */ }
	return ownRuntime;
}
const args = process.argv.slice(2);
const portOption = args.find((argument) => argument.startsWith("--port="));
const port = Number(portOption?.slice(7) ?? process.env.BOPENCUT_PORT ?? 3000);
const update = !args.includes("--no-update") && process.env.BOPENCUT_AUTO_UPDATE !== "0";
const open = args.includes("--open");
const childProcesses = new Set();
let interrupted = false;
let dataRoot = process.env.BOPENCUT_DATA
	? path.resolve(repo, web, process.env.BOPENCUT_DATA)
	: path.resolve(repo, "workspace");

// Downloads and checkouts get minutes: git keeps nothing of a download it stops, so a short limit on a slow
// connection would stop the same download at every start, and a slow disk can take long to write a checkout.
// A stalled download gives up much sooner (see fetchMain).
const downloadLimit = 30 * 60_000;
const checkoutLimit = 10 * 60_000;
// English messages, so the reason picked from git's output (fatal: or error:) is found in any locale.
const gitEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };
const duration = (ms) => ms >= 60_000 ? `${ms / 60_000} minutes` : `${ms / 1000} seconds`;

/** git's reason for a failure: its fatal: or error: line, else its last line. */
function gitReason(output) {
	const lines = String(output ?? "").split(/[\r\n]+/).map((line) => line.trim()).filter(Boolean);
	return lines.find((line) => /^(fatal|error):/.test(line)) ?? lines.at(-1);
}

function git(args, cwd = repo, timeout = 30_000) {
	try {
		return execFileSync("git", args, {
			cwd, encoding: "utf8", windowsHide: true, timeout, env: gitEnv, stdio: ["ignore", "pipe", "pipe"],
		}).trim();
	} catch (error) {
		if (error.code === "ETIMEDOUT") throw new Error(`git ${args[0]} did not finish in ${duration(timeout)}`, { cause: error });
		throw new Error(gitReason(error.stderr) || `git ${args[0]} failed`, { cause: error });
	}
}

/**
 * The repository's own folder, outside the checkout. git has answered nothing here once on Windows: builds then went into
 * the checkout, which counts as a local change and stops every later update.
 */
async function gitFolder() {
	const folder = git(["rev-parse", "--absolute-git-dir"]);
	if (path.isAbsolute(folder)) return folder;
	const usual = path.join(repo, ".git");
	if ((await fs.stat(usual).catch(() => null))?.isDirectory()) return usual;
	throw new Error("git did not say where its folder is. Start again");
}

/** Downloads origin/main, showing git's progress while it runs. A stalled connection (under 1 KB/s for a minute) gives up early. */
async function fetchMain() {
	const stall = ["-c", "http.lowSpeedLimit=1024", "-c", "http.lowSpeedTime=60"];
	// Not detached: closing the terminal stops the download with the launcher.
	const fetching = child("git", [...stall, "fetch", "--quiet", "--progress", "origin", "main"], {
		cwd: repo, env: gitEnv, stdio: ["ignore", "inherit", "pipe"], detached: false,
	});
	let output = "";
	fetching.process.stderr.on("data", (chunk) => {
		process.stderr.write(chunk);
		output = (output + chunk).slice(-2000);
	});
	const drained = new Promise((resolve) => fetching.process.stderr.once("close", resolve));
	let late = false;
	const timer = setTimeout(() => {
		late = true;
		stopChild(fetching.process);
	}, downloadLimit);
	try {
		const code = await fetching.done;
		if (late) throw new Error(`the download did not finish in ${duration(downloadLimit)}`);
		if (code !== 0) {
			// The reason may still be in the pipe when git exits; a process git left behind must not hold it.
			let wait;
			await Promise.race([drained, new Promise((resolve) => { wait = setTimeout(resolve, 2000); })]);
			clearTimeout(wait);
			throw new Error(gitReason(output) ?? "git fetch failed");
		}
	} finally {
		clearTimeout(timer);
	}
}

/** Renames, tried again for a few seconds while something such as a virus scanner holds a new file (Windows). */
async function renameWithRetry(from, to) {
	for (let attempt = 1; ; attempt++) {
		try {
			return await fs.rename(from, to);
		} catch (error) {
			if (attempt >= 10 || !["EPERM", "EBUSY", "EACCES"].includes(error.code)) throw error;
			await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
		}
	}
}

async function exists(file) {
	return fs.stat(file).then(() => true, () => false);
}

function child(command, args, options) {
	if (interrupted) throw new Error("Startup interrupted");
	const process = spawn(command, args, { stdio: "inherit", detached: processPlatform !== "win32", ...options, windowsHide: true });
	childProcesses.add(process);
	const done = new Promise((resolve, reject) => {
		process.once("exit", (code) => resolve(code ?? 1));
		process.once("error", reject);
	}).finally(() => childProcesses.delete(process));
	return { process, done };
}

const processPlatform = process.platform;
function stopChild(child) {
	if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
	try {
		if (processPlatform === "win32") {
			execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: 5000 });
		} else process.kill(-child.pid, "SIGTERM");
	} catch {
		child.kill();
	}
}

async function run(command, args, { label, ...options }) {
	if (await child(command, args, options).done !== 0) throw new Error(`${label} failed`);
}

const listening = () => new Promise((resolve) => {
	const socket = net.createServer();
	socket.once("error", () => resolve(true));
	socket.listen(port, host, () => socket.close(() => resolve(false)));
});

async function syncEnv(destination, source = path.join(repo, web)) {
	for (const name of envFiles) {
		const from = path.join(source, name);
		const to = path.join(destination, name);
		if (await exists(from)) await fs.copyFile(from, to);
		else if (await exists(to)) await fs.unlink(to);
	}
}

async function runtimeEnv(server) {
	const original = path.join(repo, web);
	const env = { ...process.env, NODE_ENV: "production" };
	const folders = ["BOPENCUT_DATA", "AGENT_WORKSPACE", "AGENT_FILES_ROOT"];
	let setInFiles = [];
	if ((await Promise.all(envFiles.map((name) => exists(path.join(original, name))))).some(Boolean)) {
		// Next alone expands dotenv values. Run its loader outside the launcher so it cannot alter later builds.
		const app = createRequire(server);
		const loader = createRequire(app.resolve("next/package.json")).resolve("@next/env");
		const readFolders = `const { loadedEnvFiles } = require(process.argv[1]).loadEnvConfig(process.argv[2], false, { info() {}, error() {} });
			const folders = ${JSON.stringify(folders)};
			console.log(JSON.stringify({
				values: folders.map((key) => process.env[key]),
				setInFiles: folders.filter((key) => loadedEnvFiles.some((file) => Object.hasOwn(file.env, key))),
			}));`;
		const read = JSON.parse(execFileSync(process.execPath, [...runtimeFlags, "-e", readFolders, loader, original], {
			env, encoding: "utf8", windowsHide: true,
		}));
		for (const [index, key] of folders.entries()) if (read.values[index]) env[key] = read.values[index];
		setInFiles = read.setInFiles;
	}
	const defaultWorkspace = path.join(repo, "workspace");
	for (const key of folders) {
		env[key] = env[key] ? path.resolve(original, env[key]) : key === "AGENT_FILES_ROOT" ? env.AGENT_WORKSPACE : defaultWorkspace;
	}
	dataRoot = env.BOPENCUT_DATA;
	// The server's Next loads the same env files and expands the value it is given for a key they set once more,
	// so a `$` in such a folder ("cost $5") would name another folder. Escaped, it arrives as written.
	for (const key of setInFiles) env[key] = env[key].replaceAll("$", "\\$");
	return { ...env, HOSTNAME: host, PORT: String(port) };
}

async function serverFile(build) {
	for (const file of [path.join(build, web, "server.js"), path.join(build, "server.js")]) {
		if (await exists(file)) return file;
	}
	return null;
}

function within(root, target) {
	const relative = path.relative(root, target);
	return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function isAlive(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return error.code !== "ESRCH";
	}
}

async function removeEmptyDirectory(directory) {
	try {
		await fs.rmdir(directory);
	} catch (error) {
		if (error.code !== "ENOENT" && error.code !== "ENOTEMPTY") throw error;
	}
}

async function lockStartup(state) {
	const lock = path.join(state, "starting");
	const claim = await fs.mkdtemp(path.join(state, "starting-"));
	const owner = `owner-${process.pid}-${path.basename(claim)}`;
	try {
		await fs.writeFile(path.join(claim, owner), "");
		for (let attempt = 0; attempt < 3; attempt++) {
			try {
				await fs.rename(claim, lock);
				return async () => {
					await fs.unlink(path.join(lock, owner));
					await removeEmptyDirectory(lock);
				};
			} catch (error) {
				if (!["EEXIST", "ENOTEMPTY", "EPERM", "EACCES"].includes(error.code)) throw error;
			}
			const entries = await fs.readdir(lock).catch((error) => {
				if (error.code !== "ENOENT") throw error;
				return [];
			});
			for (const name of entries) {
				const pid = /^owner-([1-9]\d*)-starting-[\w-]+$/.exec(name)?.[1];
				if (!pid || isAlive(Number(pid))) throw new Error("Another local editor is running or starting");
				// Each claim has a unique marker. A stale claim can never unlink a newer owner.
				await fs.unlink(path.join(lock, name)).catch((error) => { if (error.code !== "ENOENT") throw error; });
			}
			await removeEmptyDirectory(lock);
		}
		throw new Error("Could not lock the local editor");
	} finally {
		await fs.unlink(path.join(claim, owner)).catch((error) => { if (error.code !== "ENOENT") throw error; });
		await removeEmptyDirectory(claim);
	}
}

async function pruneBuilds(state, current, previous) {
	const directory = path.join(state, "builds");
	const previousFile = path.join(state, "previous-build");
	try {
		const expected = path.join(await fs.realpath(path.dirname(state)), path.basename(state), "builds");
		if (await fs.realpath(directory) !== expected) throw new Error("The build cache path has changed");
		if (previous) await fs.writeFile(previousFile, previous);
		else previous = await fs.readFile(previousFile, "utf8").catch(() => "");
		for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
			const name = entry.name;
			if (!entry.isDirectory() || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(name) || name === current || name === previous) continue;
			const obsolete = path.join(expected, name);
			if (await fs.realpath(obsolete) === obsolete) await fs.rm(obsolete, { recursive: true, force: true });
		}
	} catch (error) {
		console.warn(`Could not clean the local build cache: ${error.message}`);
	}
}

async function copyTracedAliases(directory, source, output) {
	if (!await exists(directory)) return;
	for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
		const file = path.join(directory, entry.name);
		if (entry.isDirectory()) {
			await copyTracedAliases(file, source, output);
		} else if (entry.isSymbolicLink()) {
			const link = await fs.readlink(file);
			const target = path.resolve(directory, link);
			if (!path.isAbsolute(link) && within(output, target)) continue;
			if (!within(source, target)) throw new Error(`The standalone build links outside the checkout: ${entry.name}`);
			const traced = within(output, target) ? target : path.join(output, path.relative(source, target));
			await fs.unlink(file);
			await fs.cp(traced, file, { recursive: true });
		}
	}
}

/**
 * Removes what a build leaves in the source checkout once its standalone server is in builds/ (static files,
 * server output with source maps, types): tens of MB kept for nothing. Next's cache stays, for faster update builds.
 */
async function clearBuildOutput(app) {
	const output = path.join(app, ".next");
	for (const name of await fs.readdir(output).catch(() => [])) {
		if (name === "cache") continue;
		await fs.rm(path.join(output, name), { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
			.catch((error) => console.warn(`Could not remove the build's leftover ${name}: ${error.message}`));
	}
}

async function buildCommit(state, commit) {
	const builds = path.join(state, "builds");
	const build = path.join(builds, commit);
	const source = path.join(state, "source");
	const existing = await serverFile(build);
	if (existing) {
		// Also what an earlier launcher left behind.
		await clearBuildOutput(path.join(source, web));
		return existing;
	}
	if (await exists(path.join(source, ".git"))) {
		// The source checkout is always detached. A hard reset also completes one stopped halfway, as when the
		// window was closed while it was written; files it ignores, such as node_modules, stay. The lock a
		// stopped git leaves would refuse every later reset; one launcher runs at a time (lockStartup).
		await fs.rm(git(["rev-parse", "--path-format=absolute", "--git-path", "index.lock"], source), { force: true });
		git(["reset", "--quiet", "--hard", commit], source, checkoutLimit);
	} else git(["worktree", "add", "--detach", source, commit], repo, checkoutLimit);
	const installedFile = path.join(state, "installed-commit");
	const installed = await fs.readFile(installedFile, "utf8").catch(() => "");
	const dependencies = ["bun.lock", "package.json", ":(glob)**/package.json", ":(glob)rust/wasm/**/*.tgz"];
	const changed = !installed || git(["diff", "--name-only", installed, commit, "--", ...dependencies], source);
	if (changed || !await exists(path.join(source, "node_modules"))) {
		if (installed) await fs.unlink(installedFile);
		// Hoisting keeps traced dependencies from holding links to this mutable checkout.
		await run(bun, ["--no-env-file", "install", "--frozen-lockfile", "--linker=hoisted"], { cwd: source, label: "Dependency installation" });
		await fs.writeFile(installedFile, commit);
	}
	const app = path.join(source, web);
	await syncEnv(app);
	await run(bun, ["--no-env-file", "run", "build"], {
		cwd: app, label: "Editor build", env: { ...process.env, NODE_ENV: "production", BOPENCUT_STANDALONE: "1" },
	});
	const output = path.join(app, ".next", "standalone");
	const server = await serverFile(output);
	if (!server) throw new Error("The build did not produce a standalone server");
	// Turbopack's external package aliases must also survive a failed install in the source checkout.
	await copyTracedAliases(path.join(path.dirname(server), ".next", "node_modules"), source, output);
	const publicDir = path.join(app, "public");
	if (await exists(publicDir)) await fs.cp(publicDir, path.join(path.dirname(server), "public"), { recursive: true });
	const staticDir = path.join(app, ".next", "static");
	if (await exists(staticDir)) {
		// Moved, not copied: the build's copy is the only one kept.
		await fs.mkdir(path.join(path.dirname(server), ".next"), { recursive: true });
		await renameWithRetry(staticDir, path.join(path.dirname(server), ".next", "static"));
	}
	await fs.mkdir(builds, { recursive: true });
	await renameWithRetry(output, build);
	await clearBuildOutput(app);
	return path.join(build, path.relative(output, server));
}

async function startServer(server) {
	const cwd = path.dirname(server);
	const env = await runtimeEnv(server);
	await syncEnv(cwd);
	const runtime = serverRuntime();
	try {
		return await runServer(server, cwd, env, runtime);
	} catch (error) {
		if (runtime === ownRuntime || interrupted) throw error;
		console.log(`The editor did not start with ${runtime.name}. Trying ${ownRuntime.name}.`);
		return runServer(server, cwd, env, ownRuntime);
	}
}

async function runServer(server, cwd, env, runtime) {
	console.log(`Starting the editor with ${runtime.name}.`);
	const running = child(runtime.command, [...runtime.flags, server], { cwd, env });
	const healthy = (async () => {
		for (let attempt = 0; attempt < 100 && !running.process.exitCode && !interrupted; attempt++) {
			try {
				// The home page: it lists the projects (`/projects` only redirects there).
				const response = await fetch(`http://${host}:${port}/`, { redirect: "manual", signal: AbortSignal.timeout(500) });
				await response.body?.cancel();
				if (response.ok) return true;
			} catch { /* Wait for the server to start listening. */ }
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
		return false;
	})();
	try {
		if (await Promise.race([healthy, running.done.then(() => false)])) return running;
		throw new Error("The editor did not start");
	} catch (error) {
		stopChild(running.process);
		await running.done.catch(() => {});
		throw error;
	}
}

async function record(old, next, result) {
	const log = path.join(path.dirname(dataRoot), ".bopencut-updates.jsonl");
	try {
		const previous = (await fs.readFile(log, "utf8").catch(() => "")).trim().split("\n").filter(Boolean).slice(-49);
		await fs.writeFile(log, [...previous, JSON.stringify({ time: new Date().toISOString(), old, next, result })].join("\n") + "\n");
	} catch (error) {
		console.warn(`Could not write the update log: ${error.message}`);
	}
}

// Shows the editor in the person's browser. BROWSER names another program to run with the address, and "none" opens nothing.
// Resolves once the address is handed over: a launcher that exits earlier takes the program down with it on Windows.
async function openEditor() {
	const url = `http://${host}:${port}/`;
	const browser = process.env.BROWSER;
	if (browser === "none") return;
	const windows = processPlatform === "win32";
	const [command, commandArgs, shell] = browser
		? [windows ? `"${browser}"` : browser, [url], windows]
		: windows ? ["rundll32", ["url.dll,FileProtocolHandler", url], false]
			: [processPlatform === "darwin" ? "open" : "xdg-open", [url], false];
	const failed = () => console.warn(`Could not open the browser. Open ${url} yourself.`);
	try {
		const opener = spawn(command, commandArgs, { stdio: "ignore", windowsHide: true, shell, detached: !windows });
		opener.unref();
		await new Promise((resolve) => {
			const wait = setTimeout(resolve, 5000);
			const done = () => { clearTimeout(wait); resolve(); };
			opener.once("exit", done);
			opener.once("error", () => { failed(); done(); });
		});
	} catch {
		failed();
	}
}

async function main() {
	if (!Number.isInteger(port) || port < 1 || port > 65535 || args.some((arg) => arg !== "--no-update" && arg !== "--open" && arg !== portOption)) {
		throw new Error("Use start-local.mjs [--no-update] [--open] [--port=NUMBER]");
	}
	if (await listening()) {
		console.log(`The editor port ${port} is in use. Updates are checked after the editor closes.`);
		if (open) await openEditor();
		return 0;
	}
	const state = path.join(await gitFolder(), "bopencut-local");
	await fs.mkdir(state, { recursive: true });
	const release = await lockStartup(state);
	let running;
	try {
		const current = git(["rev-parse", "HEAD"]);
		let next = current;
		if (update) {
			try {
				await fetchMain();
				next = git(["rev-parse", "FETCH_HEAD"]);
				if (next !== current) {
					if (git(["status", "--porcelain"])) throw new Error("the checkout has local changes");
					const branch = git(["branch", "--show-current"]);
					if (branch && branch !== "main") throw new Error("the checked out branch is not main");
					if (git(["merge-base", current, next]) !== current) throw new Error("origin/main is not a fast-forward");
					const server = await buildCommit(state, next);
					if (await listening()) throw new Error(`port ${port} became busy`);
					running = await startServer(server);
					try {
						if (git(["status", "--porcelain"]) || git(["rev-parse", "HEAD"]) !== current) throw new Error("the checkout changed during the build");
						if (git(["diff", "--name-only", current, next, "--", `${web}/src/services/storage/migrations`])) {
							console.warn("This update changes project data migrations. Projects opened with it may require the newer editor on other machines.");
						}
						git(branch ? ["merge", "--ff-only", next] : ["switch", "--detach", next]);
					} catch (error) {
						stopChild(running.process);
						await running.done.catch(() => {});
						running = undefined;
						throw error;
					}
					console.log(`Updated bopencut to ${next.slice(0, 12)}.`);
					await record(current, next, "updated");
				}
			} catch (error) {
				if (interrupted) throw error;
				console.warn(`Update skipped: ${error.message}. Keeping ${current.slice(0, 12)}.`);
				try {
					const previous = await serverFile(path.join(state, "builds", current));
					if (previous) await runtimeEnv(previous);
				} catch { /* Use the default log location if the previous server is unavailable. */ }
				await record(current, next, `skipped: ${error.message}`);
			}
		}
		if (!running) {
			if (await listening()) throw new Error(`Port ${port} is in use`);
			running = await startServer(await buildCommit(state, current));
			await pruneBuilds(state, current);
		} else {
			await pruneBuilds(state, next, current);
		}
		console.log(`Open http://${host}:${port}/`);
		if (open) void openEditor();
		return await running.done;
	} finally {
		await release();
	}
}

function stop() {
	interrupted = true;
	for (const running of childProcesses) stopChild(running);
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
try {
	const status = await main();
	process.exitCode = interrupted ? 0 : status;
} catch (error) {
	const stopped = interrupted;
	stop();
	if (!stopped) console.error(error.message);
	process.exitCode = stopped ? 0 : 1;
}
