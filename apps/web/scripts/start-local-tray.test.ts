import { expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const launcher = fileURLToPath(new URL("../../../script/start-local.mjs", import.meta.url));
const windows = process.platform === "win32";
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();

/** Stands in for script/tray.ps1: notes what the launcher tells it, and does what the test puts in do.txt. */
const TRAY = `import { appendFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { createInterface } from "node:readline";
const file = (name) => new URL(name, import.meta.url);
const note = (value) => appendFileSync(file("told.jsonl"), JSON.stringify(value) + "\\n");
if (existsSync(file("blocked"))) process.exit(1);
let failed = false;
createInterface({ input: process.stdin }).on("line", (line) => {
	note(JSON.parse(line));
	failed ||= "failed" in JSON.parse(line);
}).on("close", () => { note({ ended: failed ? "failed" : "stopped" }); process.exit(); });
console.log("shown");
setInterval(() => {
	if (!existsSync(file("do.txt"))) return;
	const word = readFileSync(file("do.txt"), "utf8");
	rmSync(file("do.txt"));
	if (word === "die") process.exit(1);
	console.log(word);
}, 50);`;

const SERVER = `const server = require("node:http").createServer((req, res) => {
	res.end(JSON.stringify({ app: "bopcut" }));
	if (req.url === "/stop") setTimeout(() => process.exit(0), 100);
});
server.listen(Number(process.env.PORT), process.env.HOSTNAME);`;

test("--tray leaves bopcut behind an icon that opens, stops and explains it", async () => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "bopcut-tray-"));
	const clone = path.join(root, "a copy (b&c)");
	const state = path.join(clone, ".git", "bopencut-local");
	const file = (name: string) => path.join(root, name);
	const read = (name: string) => fs.readFile(file(name), "utf8").catch(() => "");
	await fs.mkdir(path.join(clone, "script"), { recursive: true });
	await fs.copyFile(launcher, path.join(clone, "script", "start-local.mjs"));
	// What starts in a window when there is no icon.
	await fs.writeFile(path.join(clone, "script", "bopcut.cmd"), '@echo %*> "%~dp0..\\..\\window.txt"\r\n');
	await fs.writeFile(path.join(clone, ".gitignore"), "workspace/\n");
	git(clone, "init", "-b", "main");
	git(clone, "config", "user.name", "Test");
	git(clone, "config", "user.email", "test@example.test");
	git(clone, "add", ".");
	git(clone, "commit", "-m", "Launcher");
	const build = path.join(state, "builds", git(clone, "rev-parse", "HEAD"), "apps", "web");
	await fs.mkdir(build, { recursive: true });
	await fs.writeFile(path.join(build, "server.js"), SERVER);
	await fs.writeFile(file("tray.mjs"), TRAY);
	const opener = file(windows ? "opener.cmd" : "opener.sh");
	await fs.writeFile(opener, windows ? '@echo %1>> "%~dp0opened.txt"\r\n' : '#!/bin/sh\necho "$1" >> "$(dirname "$0")/opened.txt"\n', { mode: 0o755 });
	const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
	const { port } = probe;
	await probe.stop(true);
	const url = `http://127.0.0.1:${port}/`;

	type Told = { launcher?: number; open?: string; url?: string; say?: string; failed?: string; ended?: string };
	const told = async () => (await read("told.jsonl")).split("\n").filter(Boolean).map((line) => JSON.parse(line) as Told);
	const opened = async () => (await read("opened.txt")).trim().split(/\s+/).filter(Boolean);
	const answers = () => fetch(url, { headers: { connection: "close" }, signal: AbortSignal.timeout(1000) }).then(() => true, () => false);
	const until = async (what: string, met: () => Promise<boolean>) => {
		for (let attempt = 0; attempt < 400; attempt++) {
			if (await met()) return;
			await Bun.sleep(50);
		}
		throw new Error(`Not in time: ${what}\n${JSON.stringify(await told())}\n${await fs.readFile(path.join(state, "bopcut.log"), "utf8").catch(() => "")}`);
	};
	/** As the shortcut does: this process ends while bopcut goes on. */
	const start = async () => {
		const env = { ...process.env, BOPCUT_LANG: "en", BOPCUT_TRAY: file("tray.mjs"), BROWSER: opener };
		const child = Bun.spawn([process.execPath, "--no-env-file", "script/start-local.mjs", "--tray", "--no-update", `--port=${port}`], { cwd: clone, env, stdout: "pipe", stderr: "pipe", windowsHide: true });
		const [error, exitCode] = await Promise.all([new Response(child.stderr).text(), child.exited]);
		expect({ error, exitCode }).toEqual({ error: "", exitCode: 0 });
	};
	const forget = () => Promise.all(["told.jsonl", "opened.txt"].map((name) => fs.rm(file(name), { force: true })));
	const act = (word: string) => fs.writeFile(file("do.txt"), word);
	const free = async () => !(await fs.readdir(state)).includes("starting");
	try {
		await start();
		await until("the first word about the icon", async () => (await told()).some(({ say }) => say?.includes("near the clock")));
		expect(await answers()).toBe(true);
		expect(await opened()).toEqual([url]);
		expect((await told())[0]).toMatchObject({ open: "Open bopcut", stop: "Stop bopcut", openHere: false, logFile: path.join(state, "bopcut.log") });
		expect((await told())[1]).toEqual({ url });
		// A second double-click opens it again, without another icon.
		await start();
		await until("the second opening", async () => (await opened()).length === 2);
		expect((await told()).filter(({ open }) => open)).toHaveLength(1);
		await act("open");
		await until("opening from the icon", async () => (await opened()).length === 3);
		// An icon that something closed comes back, and knows where bopcut is.
		await act("die");
		await until("the icon again", async () => (await told()).filter((line) => line.url).length === 2);
		expect(await answers()).toBe(true);
		await act("stop");
		await until("the icon to go", async () => (await told()).at(-1)?.ended === "stopped");
		expect(await answers()).toBe(false);
		expect(await free()).toBe(true);

		// A normal start says nothing: the browser opens.
		await forget();
		await start();
		await until("the browser", async () => (await opened()).length === 1);
		expect((await told()).filter(({ say, failed }) => say ?? failed)).toEqual([]);
		// The editor ends by itself: the icon says so, and the next start is free.
		await fetch(`${url}stop`, { headers: { connection: "close" } });
		await until("the reason", async () => (await told()).at(-1)?.ended === "failed");
		expect((await told()).at(-2)?.failed).toStartWith("bopcut stopped by itself. Click here to see why.");
		expect(await free()).toBe(true);

		// So does a start that fails.
		await forget();
		await fs.writeFile(path.join(build, "server.js"), "process.exit(1);");
		await start();
		await until("the failed start", async () => (await told()).at(-1)?.ended === "failed");
		expect((await told()).at(-2)?.failed).toStartWith("bopcut did not start.");
		expect(await fs.readFile(path.join(state, "bopcut.log"), "utf8")).toContain("The editor did not start");
		expect(await opened()).toEqual([]);

		// The first start has to get an editor, and says so before it does. This copy has nothing to build one from.
		await forget();
		await fs.rename(path.join(state, "builds"), file("builds"));
		await start();
		await until("the first start's end", async () => (await told()).at(-1)?.ended === "failed");
		expect((await told())[1]?.say).toStartWith("bopcut is getting its editor ready");
		await fs.rm(path.join(state, "builds"), { recursive: true, force: true });
		await fs.rename(file("builds"), path.join(state, "builds"));

		// No icon on this computer: nothing goes on unseen, and on Windows it starts in a window.
		await forget();
		await fs.writeFile(path.join(build, "server.js"), SERVER);
		await fs.writeFile(file("blocked"), "");
		await start();
		await until("the end without an icon", async () => (await fs.readFile(path.join(state, "bopcut.log"), "utf8")).includes("could not be shown") && await free());
		expect(await answers()).toBe(false);
		if (windows) {
			await until("the window", async () => (await read("window.txt")).trim() !== "");
			expect((await read("window.txt")).trim()).toBe(`--console --no-update --port=${port}`);
		}
		expect(await opened()).toEqual([]);
	} finally {
		const last = (await told()).findLast((line) => line.launcher)?.launcher;
		if (await answers() && last) {
			await act("stop");
			await Bun.sleep(1500);
		}
		await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
	}
}, 60_000);

test("bopcut.cmd starts the icon, and the window only when asked or when that fails", async () => {
	const starter = await fs.readFile(fileURLToPath(new URL("../../../script/bopcut.cmd", import.meta.url)), "utf8");
	const last = starter.trimEnd().split(/\r?\n/).at(-1);
	expect(last).toStartWith('call "%~dp0start-local.cmd" --tray %* || (if defined BOPCUT_CONSOLE ');
	expect(last).toContain('else start "bopcut" cmd.exe /d /c call "%~f0" --console %*)');
	if (!windows) return;
	// Also in a folder with signs that cmd reads as its own.
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "bopcut-starter-"));
	try {
		const script = path.join(root, "a (b&c)");
		await fs.mkdir(script);
		await fs.writeFile(path.join(script, "bopcut.cmd"), starter);
		await fs.writeFile(path.join(script, "start-local.cmd"), '@if not defined BOPCUT_CONSOLE exit /b 1\r\n@echo %*> "%~dp0..\\window.txt"\r\n');
		const child = spawnSync("cmd.exe", ["/d", "/s", "/c", `""${path.join(script, "bopcut.cmd")}" --no-update"`], { cwd: root, encoding: "utf8", windowsHide: true, windowsVerbatimArguments: true, timeout: 10_000 });
		expect(child.stderr).toBe("");
		let written = "";
		for (let attempt = 0; attempt < 200 && !written; attempt++) {
			written = (await fs.readFile(path.join(root, "window.txt"), "utf8").catch(() => "")).trim();
			await Bun.sleep(50);
		}
		expect(written).toBe("--tray --console --no-update");
	} finally {
		await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
	}
}, 20_000);

test("the icon's script only does what it says: nothing encoded, fetched or started with Windows", async () => {
	const script = await fs.readFile(fileURLToPath(new URL("../../../script/tray.ps1", import.meta.url)), "utf8");
	expect(script).not.toMatch(/Invoke-|DownloadFile|DownloadString|WebClient|http|FromBase64|EncodedCommand|TypeDefinition|DllImport|CurrentVersion\\Run|Startup|\$env:TEMP/i);
	// Windows PowerShell reads a file without a byte order mark in the computer's own code page.
	expect([...script].every((letter) => letter.charCodeAt(0) < 128)).toBe(true);
});
