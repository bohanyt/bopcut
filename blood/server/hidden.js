// A browser without a window, for a page that works while no person is there (films.js). It has a folder of its own, so
// that the person's browser, its pages and its sign-ins are not touched. The folder says whose it is: when the server
// ended hard, the next one ends the browser that stayed and takes the folder away.
import { execFile, spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { constants, setPriority, tmpdir } from "node:os";
import { join } from "node:path";
import { stop } from "./links.js";

/** What the names of the folders begin with, and the file in them that says whose they are. */
const START = "film-";
const WHOSE = "made-by.json";
const BY = "export.video";

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const away = (folder) => rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
/** The folders of this very process. */
const own = new Set();

/** Opens `address`. Answers `{ over, end() }`; `over` resolves with why it ended by itself. */
export async function openHidden([program, ...words], address, { places = tmpdir() } = {}) {
	const folder = await mkdtemp(join(places, START));
	own.add(folder);
	const quiet = ["--headless=new", "--mute-audio", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync", "--disable-background-networking", "--disable-component-update"];
	// Nobody looks at the page, and it has to go on all the same.
	const awake = ["--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"];
	const draws = ["--enable-unsafe-webgpu", "--enable-unsafe-swiftshader", "--force_high_performance_gpu"];
	const child = spawn(program, [...words, ...quiet, ...awake, ...draws, "--window-size=1100,720", `--user-data-dir=${folder}`, address], { windowsHide: true, detached: process.platform !== "win32", stdio: "ignore" });
	const gone = new Promise((done) => {
		child.once("error", (error) => done(error.code ?? error.message));
		child.once("exit", (code, signal) => done(code ?? signal));
	});
	try {
		// The person's own work comes first.
		if (child.pid) setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
	} catch {
		// Then it runs as any other program.
	}
	await writeFile(join(folder, WHOSE), JSON.stringify({ by: BY, server: process.pid, browser: child.pid ?? 0 })).catch(() => {});
	return {
		over: gone,
		async end() {
			stop(child);
			await Promise.race([gone, wait(5000)]);
			await away(folder);
			own.delete(folder);
		},
	};
}

function isAlive(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		// It is there, and somebody else's.
		return error.code === "EPERM";
	}
}

/** The command line of a process, or null when nobody says it. */
function commandOf(pid) {
	const [program, words] =
		process.platform === "win32"
			? ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`]]
			: ["ps", ["-ww", "-o", "args=", "-p", String(pid)]];
	return new Promise((done) => execFile(program, words, { windowsHide: true, timeout: 15000 }, (error, out) => done(error ? null : out)));
}

/**
 * Ends the browsers that servers left behind which ended hard, and takes their folders away. Only what says it was made
 * here, by a server that is gone; and a process only when it runs with that very folder: its number may be another
 * program's by now. Answers how many folders went.
 */
export async function clearHidden({ places = tmpdir() } = {}) {
	let went = 0;
	for (const name of await readdir(places).catch(() => [])) {
		const folder = join(places, name);
		if (!name.startsWith(START) || own.has(folder)) continue;
		const whose = await readFile(join(folder, WHOSE), "utf8").then(JSON.parse).catch(() => null);
		if (whose?.by !== BY || !Number.isInteger(whose.server) || !Number.isInteger(whose.browser)) continue;
		if (whose.server !== process.pid && isAlive(whose.server)) continue;
		if (whose.browser > 0 && isAlive(whose.browser)) {
			const command = await commandOf(whose.browser);
			if (command === null && isAlive(whose.browser)) continue;
			if (command?.includes(name)) {
				stop({ pid: whose.browser, exitCode: null, kill: (signal) => process.kill(whose.browser, signal) });
				for (let i = 0; i < 50 && isAlive(whose.browser); i++) await wait(100);
			}
		}
		await away(folder);
		went += 1;
	}
	return went;
}
