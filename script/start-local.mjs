import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));
const web = "apps/web";
/** A change here makes the editor save projects in a newer way. */
const migrations = `${web}/src/services/storage/migrations`;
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
const askedPort = portOption?.slice(7) ?? process.env.BOPENCUT_PORT;
let port = Number(askedPort ?? 3000);
const update = !args.includes("--no-update") && process.env.BOPENCUT_AUTO_UPDATE !== "0";
// Waits for a newer version instead of opening the one that is here and getting the newer one behind it.
const updateNow = args.includes("--update-now");
// Starts the version before this one, when an update turns out to be bad.
const previously = args.includes("--previous");
// An icon near the clock instead of a window (Windows; elsewhere the same as --open). --console keeps the window.
// BOPCUT_TRAY names another script to run for the icon, on any system, for a test.
const tray = args.includes("--tray") && !args.includes("--console") && (process.platform === "win32" || Boolean(process.env.BOPCUT_TRAY));
const open = args.includes("--open") || args.includes("--tray");
/** This is the start behind the icon: it has no window, and what it says goes to the log. */
const hidden = tray && process.env.BOPCUT_HIDDEN === "1";
delete process.env.BOPCUT_HIDDEN;
// Builds the checked out commit, writes it as one archive to this folder and stops (.github/workflows/editor-builds.yml).
const packOption = args.find((argument) => argument.startsWith("--pack="));
const childProcesses = new Set();
let interrupted = false;
/** The editor has closed: what still runs behind it stops without a word. */
let ended = false;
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

/** bopcut's own settings in this checkout: `prebuilt` (readySource) and `language`, as `git config bopcut.prebuilt true` writes them. */
let settings = {};
function readSettings() {
	try {
		return Object.fromEntries(git(["config", "--get-regexp", "^bopcut\\."]).split("\n").map((line) => /^bopcut\.(\S+) ?(.*)$/.exec(line)?.slice(1) ?? []));
	} catch {
		return {}; // None set.
	}
}

/** What a person reads here, in English or Indonesian: BOPCUT_LANG, the installer's choice, or the computer's language. Reasons from git and builds stay in English. */
function words(en, id) {
	const language = process.env.BOPCUT_LANG || settings.language || process.env.LANG || Intl.DateTimeFormat().resolvedOptions().locale;
	return /^id\b|^id_/.test(language) ? id : en;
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

/** Downloads origin/main, showing git's progress while it runs unless `quiet`. A stalled connection (under 1 KB/s for a minute) gives up early. */
async function fetchMain({ quiet = false } = {}) {
	const stall = ["-c", "http.lowSpeedLimit=1024", "-c", "http.lowSpeedTime=60"];
	// Not detached: closing the terminal stops the download with the launcher.
	const fetching = child("git", [...stall, "fetch", "--quiet", "--progress", "origin", "main"], {
		cwd: repo, env: gitEnv, stdio: ["ignore", "inherit", "pipe"], detached: false,
	});
	let output = "";
	fetching.process.stderr.on("data", (chunk) => {
		if (!quiet) process.stderr.write(chunk);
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

/**
 * Starts a program that goes on when this one ends. On Windows a program ends with the one that started it, except one
 * that cmd's `start` started; /b keeps it in the same hidden console. `wait`: what is returned ends when the program does.
 */
function startFree(command, commandArgs, { wait = false, ...options }) {
	if (processPlatform !== "win32") return spawn(command, commandArgs, { ...options, detached: true });
	const line = [command, ...commandArgs].map((value) => `"${value}"`).join(" ");
	return spawn("cmd.exe", ["/d", "/s", "/c", `"start "" /b ${wait ? "/wait " : ""}${line}"`], { ...options, windowsHide: true, windowsVerbatimArguments: true });
}

/** Resolves once a program that only hands something over has ended; throws when it could not. */
const handedOver = (starting) => new Promise((resolve, reject) => {
	starting.once("error", reject);
	if (processPlatform !== "win32") starting.once("spawn", resolve);
	starting.once("exit", (code) => code ? reject(new Error(`The start in the background failed (${code})`)) : resolve());
});

/** Starts this launcher again without a window (`hidden`), writing to the log. This one can then end, and its window with it. */
async function startHidden(state) {
	const log = await fs.open(path.join(state, "bopcut.log"), "a");
	try {
		await handedOver(startFree(process.execPath, [...runtimeFlags, fileURLToPath(import.meta.url), ...args], {
			cwd: repo, env: { ...process.env, BOPCUT_HIDDEN: "1" }, stdio: ["ignore", log.fd, log.fd],
		}));
	} finally {
		await log.close();
	}
}

/** Starts bopcut in a window, as before there was an icon: this computer does not let the icon's script run, or the start failed before there was one. */
async function startInWindow() {
	if (processPlatform !== "win32") return;
	const starter = path.join(repo, "script", "bopcut.cmd");
	const flags = args.filter((argument) => argument !== "--tray").join(" ");
	const starting = spawn("cmd.exe", ["/d", "/s", "/c", `"start "bopcut" cmd.exe /d /c call "${starter}" --console ${flags}"`], {
		cwd: repo, stdio: "ignore", windowsHide: true, windowsVerbatimArguments: true,
	});
	await handedOver(starting);
}

/** The log is emptied once it is this long (bytes). */
const logLimit = 1_000_000;
async function trimLog(state) {
	const file = path.join(state, "bopcut.log");
	const size = (await fs.stat(file).catch(() => null))?.size ?? 0;
	if (size > logLimit) await fs.truncate(file).catch(() => {});
}

/** The icon near the clock (script/tray.ps1), once there is one. */
let icon = null;
/** The icon's script did not run: bopcut stops and starts in a window. */
let noIcon = false;
/**
 * Shows the icon. Closed by something else, it comes back, a few times; when it cannot, bopcut stops, since nobody could
 * stop it any more. `shown` resolves once it is there (true) or will not be (false).
 */
function showIcon(state) {
	const script = process.env.BOPCUT_TRAY;
	const [command, commandArgs] = script
		? [process.execPath, [...runtimeFlags, script]]
		: [path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
			["-NoProfile", "-ExecutionPolicy", "RemoteSigned", "-File", path.join(repo, "script", "tray.ps1")]];
	let program, url, closed = false, starts = 0, tell;
	const shown = new Promise((resolve) => { tell = resolve; });
	let everShown = false;
	const send = (message) => {
		if (!closed && program.stdin.writable) program.stdin.write(`${JSON.stringify(message)}\n`);
	};
	const begin = () => {
		starts++;
		const mine = program = startFree(command, commandArgs, { wait: true, cwd: repo, stdio: ["pipe", "pipe", "inherit"] });
		let over = false;
		const lost = () => {
			if (over) return;
			over = true;
			clearTimeout(late);
			mine.stdin.end();
			if (closed || interrupted) return tell(false);
			if (everShown && starts < 4) return begin();
			if (everShown) console.error("The icon near the clock could not be shown again, so bopcut stops.");
			else {
				console.error("The icon near the clock could not be shown. Starting in a window instead.");
				noIcon = true;
			}
			stop();
			tell(false);
		};
		const late = setTimeout(lost, 30_000);
		for (const stream of [mine.stdin, mine.stdout]) stream.on("error", () => {});
		mine.once("error", lost);
		mine.once("exit", lost);
		let text = "";
		mine.stdout.on("data", (chunk) => {
			const lines = (text + chunk).split(/\r?\n/);
			text = lines.pop();
			for (const line of lines) {
				if (over) return;
				if (line === "shown") {
					clearTimeout(late);
					everShown = true;
					tell(true);
				} else if (line === "open") void openEditor();
				else if (line === "stop") stop();
			}
		});
		send({
			open: words("Open bopcut", "Buka bopcut"), log: words("Show log", "Lihat log"), stop: words("Stop bopcut", "Hentikan bopcut"), close: words("Close", "Tutup"),
			wait: words("bopcut is starting. Your browser opens when it is ready.", "bopcut sedang disiapkan. Browser terbuka sendiri kalau sudah siap."),
			launcher: process.pid, logFile: path.join(state, "bopcut.log"), starting: path.join(state, "starting"),
			// The script opens the browser itself, unless another program is named for it (openEditor).
			openHere: !process.env.BROWSER,
		});
		if (url) send({ url });
	};
	begin();
	return {
		shown,
		say: (text) => send({ say: text }),
		ready: () => {
			url = `http://${host}:${port}/`;
			send({ url });
		},
		/** Leaves the icon there with the reason, after this launcher has ended. */
		fail: (text) => send({ failed: text }),
		close: () => {
			closed = true;
			program.stdin.end();
		},
	};
}

/** Something the person has to know, also when no window shows it. */
function warn(text) {
	console.warn(text);
	icon?.say(text);
}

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

const listening = (number = port) => new Promise((resolve) => {
	const socket = net.createServer();
	socket.once("error", () => resolve(true));
	socket.listen(number, host, () => socket.close(() => resolve(false)));
});

/** Which program has a port: "bopcut", "other", or null for none. */
async function whoHas(number) {
	if (!await listening(number)) return null;
	try {
		const text = await (await fetch(`http://${host}:${number}/api/health`, { signal: AbortSignal.timeout(3000) })).text();
		// An older bopcut only says OK.
		return text === "OK" || JSON.parse(text).app === "bopcut" ? "bopcut" : "other";
	} catch {
		return "other";
	}
}

/**
 * The port for this start, unless one was asked for: 3000, or the one used last time. When another program has it, the
 * next free one from 3000 on, kept for the next starts (keepPort): the browser keeps the editor's settings per address.
 * Answers whether bopcut runs there already, and which port was busy.
 */
async function choosePort(state) {
	const file = path.join(state, "port");
	const last = Number(await fs.readFile(file, "utf8").catch(() => ""));
	if (askedPort === undefined && last > 3000 && last <= 3010) port = last;
	const who = await whoHas(port);
	if (who !== "other") return { running: who === "bopcut" };
	if (askedPort !== undefined) throw new Error(words(`Port ${port} is used by another program. Close it, or choose another port with --port=NUMBER`, `Port ${port} dipakai program lain. Tutup program itu, atau pilih port lain dengan --port=ANGKA`));
	const busy = port;
	for (let number = 3000; number <= 3010; number++) {
		const found = number === busy ? "other" : await whoHas(number);
		if (found === "other") continue;
		port = number;
		return { running: found === "bopcut", busy };
	}
	throw new Error(words("Ports 3000 to 3010 are all in use. Choose another one with --port=NUMBER", "Port 3000 sampai 3010 terpakai semua. Pilih port lain dengan --port=ANGKA"));
}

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
	return { ...env, HOSTNAME: host, PORT: String(port), BOPCUT_BUILD: /[\\/]builds[\\/]([0-9a-f]{40})[\\/]/.exec(server)?.[1] };
}

/** What stands in a new build's place: the one that did not start, or what a virus scanner or a cleaner left of it. */
const clearBuild = (build) => fs.rm(build, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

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

/** Only once the editor runs there: a bopcut that was slow to answer looks like another program for a moment. */
async function keepPort(state, busy) {
	await fs.writeFile(path.join(state, "port"), String(port)).catch((error) => console.warn(`Could not keep the port: ${error.message}`));
	const url = `http://${host}:${port}/`;
	warn(words(`Another program uses port ${busy}, so bopcut opens at ${url} from now on. Agents set up with the old address need this one.`, `Port ${busy} dipakai program lain, jadi mulai sekarang bopcut terbuka di ${url}. Agen yang disetel dengan alamat lama butuh alamat ini.`));
}

/** Whether a launcher still runs under this number. After a restart of the computer another program can have it. */
function isLauncher(pid) {
	try {
		process.kill(pid, 0);
	} catch (error) {
		if (error.code === "ESRCH") return false;
	}
	try {
		const [command, flags] = processPlatform === "win32" ? ["tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"]] : ["ps", ["-p", String(pid), "-o", "comm="]];
		return /\b(bun|node)\b/i.test(execFileSync(command, flags, { encoding: "utf8", windowsHide: true, timeout: 10_000, stdio: ["ignore", "pipe", "ignore"] }));
	} catch {
		return true;
	}
}

/** Whether a file was written since the computer started. A lock from before then (it lost power) has no owner, whichever program has its number now. A minute's room for a clock that was set. */
async function sinceBoot(file) {
	const stat = await fs.stat(file).catch(() => null);
	return !stat || stat.mtimeMs > Date.now() - os.uptime() * 1000 - 60_000;
}

/** Another start holds the lock. `port`: where its editor opens, when it says so. */
class AlreadyStarting extends Error {
	constructor(otherPort) {
		super("Another local editor is running or starting");
		this.port = otherPort;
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
		await fs.writeFile(path.join(claim, owner), String(port));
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
				if (!pid || (await sinceBoot(path.join(lock, name)) && isLauncher(Number(pid)))) throw new AlreadyStarting(Number(await fs.readFile(path.join(lock, name), "utf8").catch(() => "")) || port);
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

/** The lock, or null when another window's editor is open: a second double-click while the first start still works waits here and ends with it. */
async function lockOrWait(state) {
	for (let told = false; ;) {
		try {
			return await lockStartup(state);
		} catch (error) {
			if (!(error instanceof AlreadyStarting) || interrupted) throw error;
			if (await whoHas(error.port) === "bopcut") {
				port = error.port;
				// The window that started it opens the browser itself.
				if (!told) await showRunning();
				return null;
			}
			if (!told) console.log(words("bopcut is already starting in another window, and opens in the browser from there. This window closes by itself.", "bopcut sedang disiapkan di jendela lain, dan akan terbuka di browser dari sana. Jendela ini menutup sendiri."));
			told = true;
		}
		await new Promise((resolve) => setTimeout(resolve, 1000));
	}
}

async function showRunning() {
	console.log(words(`bopcut is already open at http://${host}:${port}/. It looks for updates the next time it starts.`, `bopcut sudah terbuka di http://${host}:${port}/. Pembaruan dicek saat dijalankan lagi.`));
	if (open) await openEditor();
}

/** Removes the builds nobody starts any more. `waiting`: the one for the next start. */
async function pruneBuilds(state, current, { previous, waiting } = {}) {
	const directory = path.join(state, "builds");
	const previousFile = path.join(state, "previous-build");
	try {
		const expected = path.join(await fs.realpath(path.dirname(state)), path.basename(state), "builds");
		if (await fs.realpath(directory) !== expected) throw new Error("The build cache path has changed");
		if (previous) await fs.writeFile(previousFile, previous);
		else previous = await fs.readFile(previousFile, "utf8").catch(() => "");
		for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
			const name = entry.name;
			if (!entry.isDirectory() || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(name) || name === current || name === previous || name === waiting) continue;
			const obsolete = path.join(expected, name);
			if (await fs.realpath(obsolete) === obsolete) await fs.rm(obsolete, { recursive: true, force: true });
		}
	} catch (error) {
		console.warn(`Could not clean the local build cache: ${error.message}`);
	}
}

/**
 * Puts a copy where Next left a link to a package. A link into the checkout breaks when the checkout changes, and any
 * link at all keeps a downloaded build from unpacking on Windows, which lets only administrators and developers make them.
 */
async function copyTracedAliases(directory, source, output) {
	if (!await exists(directory)) return;
	for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
		const file = path.join(directory, entry.name);
		if (entry.isDirectory()) {
			await copyTracedAliases(file, source, output);
		} else if (entry.isSymbolicLink()) {
			const link = await fs.readlink(file);
			const target = path.resolve(directory, link);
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

/** This start built an editor: the checkout it was built in stays for the next build. */
let builtHere = false;

/** Removes a folder and all in it. A link goes itself, a junction of Windows too: the folder it leads to is never entered. */
async function removeTree(directory) {
	for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
		const file = path.join(directory, entry.name);
		if (entry.isDirectory()) await removeTree(file);
		else await fs.unlink(file);
	}
	await fs.rmdir(directory);
}

/**
 * Clears the checkout and packages of an earlier build, about 1.4 GB, from a copy that downloads its editors. It gets
 * another name first: closing bopcut halfway leaves no half checkout in its place, and the next start goes on.
 */
async function clearSource(state) {
	const source = path.join(state, "source");
	const old = path.join(state, "source-old");
	try {
		if (await exists(old)) await removeTree(old);
		if (!(await fs.lstat(source).catch(() => null))?.isDirectory()) return;
		// A later build installs its packages again.
		await fs.rm(path.join(state, "installed-commit"), { force: true });
		await renameWithRetry(source, old);
		await removeTree(old);
	} catch (error) {
		console.warn(`Could not clear the files of an earlier build: ${error.message}`);
	}
}

// CI builds every commit of main for the common computers and publishes it, so nobody has to build it again: a start
// then downloads about 35 MB instead of installing and building with 2 GB of files.
/** Where ready builds come from (readySource), or null: this checkout builds its own. */
let downloads = null;
/** How long after a start the files of an earlier build are cleared (ms). */
const clearAfter = Number(process.env.BOPCUT_CLEAR_AFTER_MS ?? 60_000);
/** How long after a start a newer version is looked for (ms). */
const prepareAfter = Number(process.env.BOPCUT_PREPARE_AFTER_MS ?? 15_000);
/** The folder of the build this start downloaded. */
let downloaded = null;
const archiveName = (commit) => `bopcut-${commit}-${process.platform}-${process.arch}.tar.gz`;
// Windows has its own tar; the one that comes with Git takes "C:" for the name of another computer.
const tar = process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";

/** Where the repository this checkout came from publishes its builds (null: not on GitHub). BOPCUT_BUILDS_URL names another place. */
function buildsUrl() {
	if (process.env.BOPCUT_BUILDS_URL) return process.env.BOPCUT_BUILDS_URL.replace(/\/+$/, "");
	let origin;
	try {
		origin = git(["remote", "get-url", "origin"]);
	} catch {
		return null;
	}
	const name = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(origin)?.[1];
	return name ? `https://github.com/${name}/releases/download/editor-builds` : null;
}

/**
 * The first name in the person's env files that changes what is built in (NEXT_PUBLIC_ values): a build made elsewhere
 * lacks that. The installer starts them as a copy of .env.example, which lists every such name with its default. One it
 * does not list is left from an older copy: the editor no longer reads it.
 */
async function changedBuiltIn() {
	const read = (name) => fs.readFile(path.join(repo, web, name), "utf8").catch(() => "");
	const builtIn = (text) => [...text.matchAll(/^\s*(?:export\s+)?(NEXT_PUBLIC_\w+)\s*=\s*["']?(.*?)["']?\s*$/gm)].map(([, key, value]) => [key, value]);
	const defaults = new Map(builtIn(await read(".env.example")));
	return (await Promise.all(envFiles.map(read))).flatMap(builtIn).find(([key, value]) => defaults.has(key) && defaults.get(key) !== value)?.[0];
}

/**
 * Ready builds are used once they are asked for: by the installer in the copy it makes (git config bopcut.prebuilt true),
 * or with BOPCUT_PREBUILT=1. 0 turns them off again.
 */
async function readySource() {
	const asked = process.env.BOPCUT_PREBUILT || settings.prebuilt;
	if (packOption || (asked !== "1" && asked !== "true")) return null;
	const changed = await changedBuiltIn();
	if (!changed) return buildsUrl();
	console.log(words(`${changed} in your .env file is built into the editor, so this copy builds its own instead of downloading it.`,
		`${changed} di file .env kamu ikut dibangun ke dalam editor, jadi salinan ini membangun editornya sendiri, bukan mengunduhnya.`));
	return null;
}

/** A small text published beside the builds that has to match `pattern`, or null when it is not there (yet). */
async function published(name, pattern) {
	const response = await fetch(`${downloads}/${name}`, { signal: AbortSignal.timeout(15_000) });
	const text = await response.text();
	if (response.status === 404) return null;
	const found = pattern.exec(text)?.[0];
	if (!response.ok || !found) throw new Error(`the download page answered ${response.status}`);
	return found;
}

/** The checksum of a commit's build for this computer, or null when there is none (yet). */
const readyChecksum = (commit) => published(`${archiveName(commit)}.sha256`, /^[0-9a-f]{64}\b/);

const notReady = () => words("the new version is not ready to download yet", "versi barunya belum siap diunduh");

/** Whether one commit led to another. */
function before(older, newer) {
	try {
		return git(["merge-base", older, newer]) === older;
	} catch {
		return false; // A commit this checkout does not have.
	}
}

/** The newest commit after `current`, up to `next`, that can be downloaded: the last one may have come minutes ago. */
async function newestReady(current, next) {
	if (await readyChecksum(next)) return next;
	const newest = await published("newest.txt", /^[0-9a-f]{40}\b/);
	if (!newest || newest === current || !before(current, newest) || !before(newest, next)) throw new Error(notReady());
	return newest;
}

/** Downloads `url` to `file`, saying how far it is unless `quiet`; returns the sha256 of what came. A connection silent for a minute gives up. */
async function download(url, file, { quiet = false } = {}) {
	const stalled = new AbortController();
	let timer;
	const alive = () => {
		clearTimeout(timer);
		timer = setTimeout(() => stalled.abort(new Error("the download stalled")), 60_000);
	};
	const output = await fs.open(file, "w");
	try {
		alive();
		const response = await fetch(url, { signal: stalled.signal });
		if (!response.ok || !response.body) throw new Error(`the download answered ${response.status}`);
		const total = Number(response.headers.get("content-length"));
		const hash = createHash("sha256");
		const megabytes = (bytes) => Math.round(bytes / 1e6);
		let got = 0, told = 0;
		for await (const chunk of response.body) {
			if (interrupted || ended) throw new Error("Startup interrupted");
			alive();
			hash.update(chunk);
			await output.appendFile(chunk);
			got += chunk.length;
			if (!quiet && total && got / total >= told + 0.25) {
				told = Math.floor((got / total) * 4) / 4;
				console.log(words(`Downloading the editor: ${megabytes(got)} of ${megabytes(total)} MB`, `Mengunduh editor: ${megabytes(got)} dari ${megabytes(total)} MB`));
			}
		}
		return hash.digest("hex");
	} finally {
		clearTimeout(timer);
		await output.close();
	}
}

/** Downloads and unpacks the published build of a commit. Its server file, or null when there is none for this computer (yet). It takes the place of the one here. */
async function readyBuild(state, commit, { quiet = false } = {}) {
	const checksum = await readyChecksum(commit);
	if (!checksum) return null;
	const builds = path.join(state, "builds");
	await fs.mkdir(builds, { recursive: true });
	// What a start that was stopped left.
	for (const name of await fs.readdir(builds)) if (/\.(partial|tar\.gz)$/.test(name)) await fs.rm(path.join(builds, name), { recursive: true, force: true });
	const archive = path.join(builds, `${commit}.tar.gz`);
	const partial = path.join(builds, `${commit}.partial`);
	try {
		if (await download(`${downloads}/${archiveName(commit)}`, archive, { quiet }) !== checksum) throw new Error("the download arrived damaged");
		await fs.mkdir(partial);
		await run(tar, ["-xzf", archive, "-C", partial], { label: "Unpacking the editor" });
		if (!await serverFile(partial)) throw new Error("the download holds no editor");
		await clearBuild(path.join(builds, commit));
		await renameWithRetry(partial, path.join(builds, commit));
		downloaded = path.join(builds, commit);
	} finally {
		await fs.rm(archive, { force: true });
		await fs.rm(partial, { recursive: true, force: true });
	}
	return serverFile(path.join(builds, commit));
}

/**
 * Lets Windows keep a downloaded build compressed: 107 MB of files then take about 40 on the disk, and open as fast.
 * Takes seconds, at low priority beside the editor that runs already; what is in use or stopped halfway stays as it was.
 */
function compress(build) {
	if (process.platform !== "win32") return;
	const compact = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "compact.exe");
	try {
		const { process: compressing, done } = child(compact, ["/c", `/s:${build}`, "/exe:lzx", "/i", "/q"], { cwd: os.tmpdir(), stdio: "ignore" });
		done.catch(() => {});
		compressing.unref();
		os.setPriority(compressing.pid, os.constants.priority.PRIORITY_LOW);
	} catch { /* The build works as it is. */ }
}

/** Writes a commit's build to `folder` as the archive a start downloads, with its checksum. */
async function packBuild(state, commit, folder) {
	await fs.mkdir(folder, { recursive: true });
	const file = path.join(folder, archiveName(commit));
	await run(tar, ["-czf", file, "--exclude", ".env*", "-C", path.join(state, "builds", commit), "."], { label: "Packing the editor" });
	const hash = createHash("sha256");
	for await (const chunk of createReadStream(file)) hash.update(chunk);
	await fs.writeFile(`${file}.sha256`, `${hash.digest("hex")}  ${path.basename(file)}\n`);
	console.log(`Packed ${file} (${((await fs.stat(file)).size / 1e6).toFixed(1)} MB)`);
}

/** The server of a commit: built before, downloaded, or built here. `forUpdate`: one that should be downloaded and cannot be waits for a later start. */
async function buildCommit(state, commit, { forUpdate = false } = {}) {
	const builds = path.join(state, "builds");
	const build = path.join(builds, commit);
	const source = path.join(state, "source");
	const existing = await serverFile(build);
	if (existing) {
		// Also what an earlier launcher left behind.
		await clearBuildOutput(path.join(source, web));
		return existing;
	}
	if (downloads) {
		try {
			const ready = await readyBuild(state, commit);
			if (ready) return ready;
			if (forUpdate) throw new Error(notReady());
		} catch (error) {
			if (interrupted || forUpdate) throw error;
			console.warn(`Could not download the editor: ${error.message}. Building it here, which takes longer.`);
		}
	}
	builtHere = true;
	if (await exists(path.join(source, ".git"))) {
		// The source checkout is always detached. A hard reset also completes one stopped halfway, as when the
		// window was closed while it was written; files it ignores, such as node_modules, stay. The lock a
		// stopped git leaves would refuse every later reset; one launcher runs at a time (lockStartup).
		await fs.rm(git(["rev-parse", "--path-format=absolute", "--git-path", "index.lock"], source), { force: true });
		git(["reset", "--quiet", "--hard", commit], source, checkoutLimit);
	} else {
		// Forced: git still counts the checkout that clearSource removed.
		git(["worktree", "add", "--force", "--detach", source, commit], repo, checkoutLimit);
	}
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
	await clearBuild(build);
	await renameWithRetry(output, build);
	await clearBuildOutput(app);
	return path.join(build, path.relative(output, server));
}

/** A commit written down for the next start: `next-build`, downloaded and waiting, or `failed-build`, whose editor did not start. */
async function notedCommit(state, name) {
	return /^[0-9a-f]{40}(?=\s*$)/.exec(await fs.readFile(path.join(state, name), "utf8").catch(() => ""))?.[0] ?? null;
}

/** Throws when this checkout cannot go on to `next` by itself. Answers its branch. */
function updatable(current, next) {
	if (git(["status", "--porcelain"])) throw new Error("the checkout has local changes");
	const branch = git(["branch", "--show-current"]);
	if (branch && branch !== "main") throw new Error("the checked out branch is not main");
	if (!before(current, next)) throw new Error("origin/main is not a fast-forward");
	return branch;
}

/**
 * Moves the checkout from one version to another. git writes many files for it: one that is stopped halfway (a power
 * cut, a full disk) leaves some of each version and its lock, which would refuse every later update. The note tells
 * the next start to complete it.
 */
async function moveCheckout(state, from, to, args) {
	const note = path.join(state, "moving-checkout");
	await fs.writeFile(note, `${from} ${to}`);
	try {
		git(args, repo, checkoutLimit);
	} catch (error) {
		// git refused before it changed anything: the changes in the way are the person's.
		if (/overwritten/.test(error.message)) await fs.rm(note, { force: true });
		throw error;
	}
	await fs.rm(note, { force: true });
}

/** Completes a move of the checkout that was stopped halfway. Nothing in it was the person's own: moves start from a clean checkout. */
async function completeMove(state) {
	const note = path.join(state, "moving-checkout");
	const [from, to] = (await fs.readFile(note, "utf8").catch(() => "")).split(" ");
	if (!/^[0-9a-f]{40}$/.test(from ?? "") || !/^[0-9a-f]{40}$/.test(to ?? "")) return;
	try {
		if ([from, to].includes(git(["rev-parse", "HEAD"]))) {
			await fs.rm(git(["rev-parse", "--path-format=absolute", "--git-path", "index.lock"]), { force: true });
			if (git(["status", "--porcelain"])) git(["reset", "--quiet", "--hard", to], repo, checkoutLimit);
		}
		await fs.rm(note, { force: true });
	} catch (error) {
		console.warn(words(`Could not complete the last update: ${error.message}. bopcut tries again the next time it starts.`, `Pembaruan terakhir belum bisa diselesaikan: ${error.message}. bopcut mencoba lagi saat dijalankan lagi.`));
	}
}

/**
 * Starts the version in use. One that was downloaded and no longer starts, such as after a virus scanner took one of
 * its files, is downloaded again; if that does not help, the newest version is fetched for the next start.
 */
async function startCurrent(state, current) {
	const server = await buildCommit(state, current);
	try {
		return await startServer(server);
	} catch (error) {
		if (interrupted || !downloads || builtHere) throw error;
		if (!downloaded) {
			console.log(words("The editor did not start. Downloading it again.", "Editor tidak mau jalan. Mengunduhnya lagi."));
			try {
				const fresh = await readyBuild(state, current);
				if (fresh) return await startServer(fresh);
			} catch (reason) {
				if (interrupted) throw error;
				console.warn(reason.message);
			}
		}
		if (!interrupted) await prepareUpdate(state);
		throw error;
	}
}

/** The version an earlier start downloaded for this one, or `current`. */
async function waitingBuild(state, current) {
	const next = await notedCommit(state, "next-build");
	if (!next || next === await notedCommit(state, "failed-build") || !before(current, next)) return current;
	return await serverFile(path.join(state, "builds", next)) ? next : current;
}

/** Gets the newest version while the editor is open, for the next start. */
async function prepareUpdate(state) {
	let current;
	try {
		current = git(["rev-parse", "HEAD"]);
		await fetchMain({ quiet: true });
		const newest = git(["rev-parse", "FETCH_HEAD"]);
		if (newest === current) return;
		const next = await newestReady(current, newest);
		if (next === await notedCommit(state, "failed-build")) return;
		updatable(current, next);
		const build = path.join(state, "builds", next);
		if (!await serverFile(build)) {
			if (!await readyBuild(state, next, { quiet: true })) return;
			compress(build);
		}
		await fs.writeFile(path.join(state, "next-build"), next);
		await pruneBuilds(state, current, { waiting: next });
		console.log(words("A new version is ready. bopcut uses it the next time you start it.", "Versi baru sudah siap. bopcut memakainya saat dijalankan lagi."));
	} catch (error) {
		// The newest version is still being built: a later start gets it.
		if (interrupted || ended || error.message === notReady()) return;
		console.warn(words(`Could not get the new version: ${error.message}. bopcut tries again the next time it starts.`, `Versi baru belum bisa diambil: ${error.message}. bopcut mencoba lagi saat dijalankan lagi.`));
		await record(current, current, `skipped: ${error.message}`);
	}
}

/** For --previous: starts the build before this one and takes the checkout back to it. The version left behind is not taken again; a later one is. */
async function goBack(state) {
	const current = git(["rev-parse", "HEAD"]);
	const previous = await notedCommit(state, "previous-build");
	const server = previous && previous !== current && before(previous, current) && await serverFile(path.join(state, "builds", previous));
	if (!server) throw new Error(words("There is no earlier version to go back to. bopcut keeps one after an update.", "Belum ada versi sebelumnya. bopcut menyimpannya setelah pembaruan."));
	const branch = updatable(previous, current);
	// Commits of the person's own would leave the branch.
	if (!before(current, git(["rev-parse", "origin/main"]))) throw new Error("the checkout has commits of its own");
	const newerProjects = git(["diff", "--name-only", previous, current, "--", migrations]);
	if (await listening()) throw new Error(`Port ${port} is in use`);
	const running = await startServer(server);
	try {
		await moveCheckout(state, current, previous, branch ? ["reset", "--quiet", "--keep", previous] : ["switch", "--quiet", "--detach", previous]);
		await fs.writeFile(path.join(state, "failed-build"), current);
	} catch (error) {
		stopChild(running.process);
		await running.done.catch(() => {});
		throw error;
	}
	console.log(words(
		`Back to the version before, ${previous.slice(0, 12)}. bopcut stays on it until there is a version newer than ${current.slice(0, 12)}.`,
		`Kembali ke versi sebelumnya, ${previous.slice(0, 12)}. bopcut tetap memakainya sampai ada versi yang lebih baru dari ${current.slice(0, 12)}.`,
	));
	if (newerProjects) {
		warn(words(
			"Projects you opened in the newer version may not open in this one. They are safe, and open again after the next update.",
			"Proyek yang sudah dibuka di versi yang lebih baru mungkin tidak bisa dibuka di sini. Proyeknya aman, dan bisa dibuka lagi setelah pembaruan berikutnya.",
		));
	}
	await record(current, previous, "went back");
	await pruneBuilds(state, previous);
	return running;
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
	// Up to two minutes while its process lives: a slow disk, with a virus scanner reading every file, can need them.
	const healthy = (async () => {
		for (const until = Date.now() + 120_000; Date.now() < until && running.process.exitCode === null && running.process.signalCode === null && !interrupted;) {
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
	const failed = () => console.warn(words(`Could not open the browser. Open ${url} yourself.`, `Browser tidak terbuka sendiri. Buka ${url} sendiri, ya.`));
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
	if (!Number.isInteger(port) || port < 1 || port > 65535 || args.some((arg) => arg !== "--no-update" && arg !== "--update-now" && arg !== "--previous" && arg !== "--open" && arg !== "--tray" && arg !== "--console" && arg !== portOption && arg !== packOption)) {
		throw new Error("Use start-local.mjs [--no-update | --update-now | --previous] [--open | --tray | --console] [--port=NUMBER]");
	}
	if (packOption) {
		const state = path.join(await gitFolder(), "bopencut-local");
		const commit = git(["rev-parse", "HEAD"]);
		await fs.mkdir(state, { recursive: true });
		await buildCommit(state, commit);
		await packBuild(state, commit, path.resolve(packOption.slice(7)));
		return 0;
	}
	const state = path.join(await gitFolder(), "bopencut-local");
	await fs.mkdir(state, { recursive: true });
	settings = readSettings();
	const { running: already, busy } = await choosePort(state);
	const closeFirst = () => new Error(words("bopcut is open. Stop it first: right-click its icon near the clock, or close its window. Then start the previous version again.", "bopcut sedang jalan. Hentikan dulu: klik kanan ikonnya di dekat jam, atau tutup jendelanya. Lalu jalankan versi sebelumnya lagi."));
	if (already) {
		if (previously) throw closeFirst();
		await showRunning();
		return 0;
	}
	if (tray && !hidden) {
		await startHidden(state);
		return 0;
	}
	if (hidden) console.log(`\n${new Date().toLocaleString("sv")} bopcut starts.`);
	else if (open) {
		console.log(words(
			"bopcut is starting. Keep this window open while you edit, and close it to stop bopcut.\nA click inside this window pauses bopcut. If its title starts with Select, press Enter.\n",
			"bopcut sedang dijalankan. Biarkan jendela ini terbuka selama mengedit, dan tutup untuk menghentikan bopcut.\nKlik di dalam jendela ini menjeda bopcut. Kalau judulnya diawali Select, tekan Enter.\n",
		));
	}
	const release = await lockOrWait(state);
	if (!release) {
		if (previously) throw closeFirst();
		return 0;
	}
	let running;
	let slow;
	try {
		if (hidden) {
			await trimLog(state);
			setInterval(() => void trimLog(state), 600_000).unref();
			icon = showIcon(state);
		}
		await completeMove(state);
		const current = git(["rev-parse", "HEAD"]);
		// A normal start needs no word: the browser opens. One that takes longer does.
		if (icon && !await serverFile(path.join(state, "builds", current))) {
			icon.say(words("bopcut is getting its editor ready, which takes a few minutes the first time. Your browser opens by itself.", "bopcut sedang menyiapkan editornya. Yang pertama butuh beberapa menit. Browser terbuka sendiri kalau sudah siap."));
		} else if (icon) {
			slow = setTimeout(() => icon.say(words("bopcut is still starting. Your browser opens by itself.", "bopcut masih disiapkan. Browser terbuka sendiri kalau sudah siap.")), 8000);
		}
		let next = current;
		downloads = await readySource();
		// With an editor here already, nobody waits for a download: it is for the next start.
		const later = update && !updateNow && downloads !== null && await serverFile(path.join(state, "builds", current)) !== null;
		// Going back can take the icon's script away, so it has to be running by then. Without it, the window goes back.
		if (previously && icon && !await icon.shown) return 0;
		if (previously) running = await goBack(state);
		else if (update) {
			try {
				if (later) next = await waitingBuild(state, current);
				else {
					await fetchMain();
					next = git(["rev-parse", "FETCH_HEAD"]);
				}
				if (next !== current) {
					if (downloads && !later) next = await newestReady(current, next);
				}
				// One that did not start, or that the person went back from. --update-now tries it again.
				if (!updateNow && next === await notedCommit(state, "failed-build")) next = current;
				if (next !== current) {
					const branch = updatable(current, next);
					const server = await buildCommit(state, next, { forUpdate: true });
					if (await listening()) throw new Error(`port ${port} became busy`);
					try {
						running = await startServer(server);
					} catch (error) {
						// Not tried again at every start: the next version comes instead.
						if (!interrupted) await fs.writeFile(path.join(state, "failed-build"), next);
						throw error;
					}
					try {
						if (git(["status", "--porcelain"]) || git(["rev-parse", "HEAD"]) !== current) throw new Error("the checkout changed during the build");
						if (git(["diff", "--name-only", current, next, "--", migrations])) {
							warn(words(
								"This update saves projects in a newer way. Update bopcut on your other computers too, before you open these projects there.",
								"Pembaruan ini menyimpan proyek dengan cara yang lebih baru. Perbarui juga bopcut di komputermu yang lain sebelum membuka proyek ini di sana.",
							));
						}
						await moveCheckout(state, current, next, branch ? ["merge", "--ff-only", next] : ["switch", "--detach", next]);
					} catch (error) {
						stopChild(running.process);
						await running.done.catch(() => {});
						running = undefined;
						throw error;
					}
					console.log(words(`Updated bopcut to ${next.slice(0, 12)}. If something broke, start it with --previous to go back.`, `bopcut diperbarui ke ${next.slice(0, 12)}. Kalau ada yang rusak, jalankan dengan --previous untuk kembali ke versi sebelumnya.`));
					await record(current, next, "updated");
				}
			} catch (error) {
				if (interrupted) throw error;
				console.warn(words(`Update skipped: ${error.message}. Keeping ${current.slice(0, 12)}.`, `Pembaruan dilewati: ${error.message}. Tetap memakai ${current.slice(0, 12)}.`));
				try {
					const previous = await serverFile(path.join(state, "builds", current));
					if (previous) await runtimeEnv(previous);
				} catch { /* Use the default log location if the previous server is unavailable. */ }
				await record(current, next, `skipped: ${error.message}`);
			}
		}
		if (!running) {
			if (await listening()) throw new Error(`Port ${port} is in use`);
			running = await startCurrent(state, current);
			await pruneBuilds(state, current, { waiting: later ? await waitingBuild(state, current) : undefined });
		} else if (!previously) {
			await pruneBuilds(state, next, { previous: current });
		}
		if (busy) await keepPort(state, busy);
		console.log(words(`Open http://${host}:${port}/`, `Buka http://${host}:${port}/`));
		if (downloaded) compress(downloaded);
		// Once the editor has opened, which needs the disk more.
		if (downloads && !builtHere) setTimeout(() => void clearSource(state), clearAfter).unref();
		clearTimeout(slow);
		if (icon) {
			icon.ready();
			// Without the icon this start ends, and the one in a window opens the browser.
			void icon.shown.then(async (there) => {
				if (!there || interrupted) return;
				await openEditor();
				const told = path.join(state, "icon-shown");
				if (await exists(told)) return;
				icon.say(words("bopcut is in your browser. Its icon is here near the clock, maybe behind the ^ arrow: click it to open bopcut again, right-click it to stop.", "bopcut ada di browser. Ikonnya di sini, di dekat jam, mungkin di balik panah ^: klik untuk membuka lagi, klik kanan untuk menghentikan."));
				await fs.writeFile(told, "").catch(() => {});
			});
		} else if (open) void openEditor();
		// Once the page is there: a slow computer first shows the editor.
		if (later) setTimeout(() => void prepareUpdate(state), prepareAfter).unref();
		return await running.done;
	} finally {
		ended = true;
		clearTimeout(slow);
		for (const left of childProcesses) stopChild(left);
		await release();
	}
}

function stop() {
	interrupted = true;
	for (const running of childProcesses) stopChild(running);
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
// The terminal window was closed (macOS, Linux): the editor has its own process group and would go on without one,
// and the next start would find it open and never look for an update.
if (processPlatform !== "win32") process.once("SIGHUP", stop);
/** Without a window, a start that failed is told by the icon, or by a window when there is no icon. */
async function tellFailure(reason) {
	if (!hidden) return;
	if (!icon || !await icon.shown) return startInWindow();
	icon.fail(previously ? reason : words(`${reason} Click here to see why. If starting it again does not help, run the installer again.`, `${reason} Klik di sini untuk melihat sebabnya. Kalau dijalankan lagi tidak membantu, jalankan pemasangnya lagi.`));
}
try {
	const status = await main();
	process.exitCode = interrupted ? 0 : status;
	// The editor ended by itself while the icon was there.
	if (icon && !interrupted) {
		console.error(`The editor ended by itself (${status}).`);
		await tellFailure(words("bopcut stopped by itself.", "bopcut berhenti sendiri."));
	}
} catch (error) {
	const stopped = interrupted;
	stop();
	if (!stopped) console.error(error.message);
	process.exitCode = stopped ? 0 : 1;
	if (!stopped) await tellFailure(previously ? error.message : words("bopcut did not start.", "bopcut gagal dijalankan.")).catch((reason) => console.error(reason.message));
}
if (noIcon) await startInWindow().catch((reason) => console.error(reason.message));
icon?.close();
// The editor has ended. Something left open, such as an idle connection, must not keep this window open after it.
setTimeout(() => process.exit(), 1000).unref();
