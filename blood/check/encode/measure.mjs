// Exports a made-up film of 8 seconds in 1440x2560 both ways, by the encoder of this computer's graphics card and by the
// browser as before, and prints the seconds, the processor time, the size, and how near each is to the pictures that went in:
//
//   node blood/check/encode/measure.mjs
//
// It wants Chrome or Edge, and an FFmpeg: the one on the PATH, that of the editor, or BLOOD_FFMPEG. The reader of media files is
// taken from `web/vendor`, or from the folder PACKAGES, or fetched by npm into the temporary folder. FPS=30, SECONDS=4,
// SIZE=1080x1920 and MBIT=20 change the film, TURNS=3 how often each way is measured; BROWSER_ARGS are more switches for the browser.
// Nothing stays on the computer. Leave it alone for the two minutes it takes: other programs count in the seconds.
import { execFile, execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { cpus, homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const windows = process.platform === "win32";
const env = process.env;
const scratch = mkdtempSync(join(tmpdir(), "encoder-"));
env.SCRATCH = scratch;
mkdirSync(join(scratch, "out"));
env.PORT ??= await new Promise((done) => {
	const free = createServer().listen(0, "127.0.0.1", () => {
		const { port } = free.address();
		free.close(() => done(String(port)));
	});
});
// The FFmpeg that the editor fetched for itself is as good as one of the computer.
if (windows && env.LOCALAPPDATA) env.PATH = [env.PATH ?? env.Path, join(env.LOCALAPPDATA, "bopcut-next", "tools")].join(delimiter);
else env.PATH = [env.PATH, join(homedir(), ".local", "share", "bopcut-next", "tools")].join(delimiter);
if (!env.PACKAGES) {
	const packages = join(scratch, "packages");
	const bundle = join(packages, "mediabunny", "dist", "bundles");
	const vendor = fileURLToPath(new URL("../../web/vendor/mediabunny.mjs", import.meta.url));
	if (existsSync(vendor)) {
		mkdirSync(bundle, { recursive: true });
		copyFileSync(vendor, join(bundle, "mediabunny.mjs"));
	} else {
		const { dependencies } = JSON.parse(readFileSync(new URL("../../web/sources/package.json", import.meta.url), "utf8"));
		execFileSync(windows ? "npm.cmd" : "npm", ["install", "--silent", "--ignore-scripts", "--prefix", scratch, `mediabunny@${dependencies.mediabunny}`], { stdio: "inherit", shell: windows });
	}
	env.PACKAGES = existsSync(packages) ? packages : join(scratch, "node_modules");
}

const { serve } = await import("../sources/lib.mjs");
const { Encodes } = await import("../../server/encode/encode.js");
const { cardHere } = await import("../../server/small.js");
const { openHidden } = await import("../../server/hidden.js");
const { ownBrowser } = await import("../../server/films.js");
const { upgradeWith } = await import("./lib.mjs");

const [width, height] = (env.SIZE ?? "1440x2560").split("x").map(Number);
const [fps, seconds, turns] = [Number(env.FPS ?? 60), Number(env.SECONDS ?? 8), Number(env.TURNS ?? 2)];
const film = { width, height, fps, seconds, bitrate: Number(env.MBIT ?? 40) * 1e6 };
const ffmpeg = () => env.BLOOD_FFMPEG || "ffmpeg";

/** Milliseconds of processor time that FFmpeg says it took: it is over before anybody could look. */
let encoder = 0;
const run = (program, words, how) => {
	const child = spawn(program, words.flatMap((word, i) => (word === "error" && words[i - 1] === "-v" ? ["info", "-benchmark"] : [word])), how);
	let said = "";
	child.stderr.on("data", (part) => {
		said = (said + part).slice(-4000);
		const [, user, system] = /bench: utime=([\d.]+)s stime=([\d.]+)s/.exec(said) ?? [];
		if (!user) return;
		encoder = (Number(user) + Number(system)) * 1000;
	});
	return child;
};
const encodes = new Encodes({ card: () => cardHere({ ffmpeg: ffmpeg() }), ffmpeg, run });

const ask = promisify(execFile);
/** Milliseconds of processor time so far, of this program and of each process under it, by what they are. */
async function spent() {
	let all;
	if (windows) {
		const { stdout } = await ask("powershell.exe", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,KernelModeTime,UserModeTime | ConvertTo-Json -Compress"], { windowsHide: true, maxBuffer: 1 << 26 });
		all = JSON.parse(stdout).map((one) => ({ id: one.ProcessId, of: one.ParentProcessId, words: `${one.Name} ${one.CommandLine ?? ""}`, ms: (Number(one.KernelModeTime) + Number(one.UserModeTime)) / 1e4 }));
	} else {
		const { stdout } = await ask("ps", ["-eo", "pid=,ppid=,args="], { maxBuffer: 1 << 26 });
		all = stdout.trim().split("\n").flatMap((line) => {
			const [, id, of, words] = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
			try {
				const [user, system] = readFileSync(`/proc/${id}/stat`, "utf8").split(") ").at(-1).split(" ").slice(11, 13);
				return [{ id: Number(id), of: Number(of), words, ms: (Number(user) + Number(system)) * 10 }];
			} catch {
				return [];
			}
		});
	}
	const mine = new Set([process.pid]);
	for (let size = 0; size !== mine.size; ) {
		size = mine.size;
		for (const { id, of } of all) if (mine.has(of)) mine.add(id);
	}
	const out = { browser: 0, server: 0 };
	for (const { id, words, ms } of all) if (mine.has(id) && !/powershell|^ps /i.test(words)) out[id === process.pid ? "server" : "browser"] += ms;
	return out;
}

let asks = null;
let wants = () => {};
let answers = () => {};
const { server, address } = await serve({
	async before(request, response) {
		if (request.url === "/next") {
			asks = response;
			wants();
			return true;
		}
		if (request.url !== "/done") return false;
		let text = "";
		for await (const part of request) text += part;
		response.end();
		answers(JSON.parse(text));
		return true;
	},
});
const said = [];
server.on("upgrade", upgradeWith(encodes, { folder: join(scratch, "out"), ffmpeg, say: (line) => said.push(line) }));
const browser = ownBrowser();
if (!browser.length) throw Error("No Chrome or Edge was found. Name one in BLOOD_BROWSER.");
const page = await openHidden([...browser, ...(env.BROWSER_ARGS ?? "").split(" ").filter(Boolean)], `${address}/check/encode/film.html?asks`);
const gone = page.over.then((why) => {
	throw Error(`The browser ended (${why}).`);
});
gone.catch(() => {});
/** Has the page do something, and answers what came of it. */
async function does(what, how) {
	if (!asks) await Promise.race([new Promise((done) => (wants = done)), gone]);
	const to = asks;
	asks = null;
	const answer = new Promise((done) => (answers = done));
	to.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ does: what, ...how }));
	return Promise.race([answer, gone]);
}

/** Nothing of it stays, also when it is broken off. */
async function clear() {
	await page.end();
	await encodes.close();
	server.closeAllConnections();
	server.close();
	rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
for (const end of ["SIGINT", "SIGTERM"]) process.once(end, () => clear().finally(() => process.exit(1)));

const number = (value, places = 1) => value.toFixed(places);
let code = 0;
try {
	console.log(`${width}x${height}, ${fps} pictures a second, ${seconds} s, ${film.bitrate / 1e6} Mbit/s asked for; ${cpus().length} threads of ${cpus()[0].model.trim()}`);
	// Everything is loaded and tried once before it counts.
	const first = await does("film", { ...film, seconds: 1, way: "card", name: "first.mp4" });
	if (first.failure) throw Error(first.failure);
	const rows = [];
	for (const [way, who] of first.by ? [["card", first.by], ["browser", "the browser"]] : [["browser", "the browser"]])
		for (let turn = 0; turn < turns; turn++) {
			console.log(`… ${who}, ${turn + 1} of ${turns}`);
			encoder = 0;
			const before = await spent();
			const made = await does("film", { ...film, way, name: `${way}.mp4` });
			const after = await spent();
			if (made.failure) throw Error(made.failure);
			if (way === "card" && !made.by) throw Error(`The card did not last: ${said.at(-1)}`);
			const parts = { browser: after.browser - before.browser, server: after.server - before.server, FFmpeg: encoder };
			rows.push({ way, who, made, parts, all: Object.values(parts).reduce((a, b) => a + b) });
		}
	console.log("… comparing with what went in");
	const best = ["card", "browser"].flatMap((way) => rows.filter((row) => row.way === way).sort((a, b) => a.made.ms - b.made.ms).slice(0, 1));
	const { ssim, failure, why } = await does("compare", { ...film, films: best.map(({ way }) => `${way}.mp4`).join() });
	if (!ssim) throw Error(failure ?? why);
	for (const [i, { who, made, parts, all }] of best.entries())
		console.log(`${who.padEnd(12)} ${number(made.ms / 1000)} s (${number((fps * seconds * 1000) / made.ms, 0)} pictures a second), processor ${number(all / 1000)} s (${Object.entries(parts).map(([name, ms]) => `${name} ${number(ms / 1000)}`).join(", ")}; ${number(all / made.ms)} threads), ${number(made.size / 1e6)} MB, SSIM ${ssim[i].toFixed(4)}`);
	if (!first.by) console.log("No encoder of a graphics card was used: FFmpeg, the card or its driver is missing, or the browser has one of its own.");
} catch (error) {
	console.log(`It could not be measured: ${error.message}`);
	code = 1;
} finally {
	await clear();
}
process.exit(code);
