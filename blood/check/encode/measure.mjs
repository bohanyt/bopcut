// Exports a made-up film of 8 seconds in 1440x2560 both ways, by the encoder of this computer's graphics card and by the
// browser as before, and prints for each: seconds, processor time, size, and how near it is to the pictures that went in.
//
//   node blood/check/encode/measure.mjs
//
// From the folder of the repository. It takes about two minutes: leave the computer alone. Nothing is installed or fetched,
// and nothing stays. When it says that no encoder works, it says why. Another FFmpeg, or the folder of a packed editor:
//
//   node blood/check/encode/measure.mjs C:\somewhere\ffmpeg.exe C:\somewhere\bopcut-next
//
// Without Node, the one of a packed editor does it: C:\somewhere\bopcut-next\app\node.exe blood/check/encode/measure.mjs
//
// It wants Chrome or Edge, an FFmpeg (that of the editor, else the one on the PATH), and mediabunny, which reads and writes
// files of film: from an installed or packed editor, or from the `node_modules` of a checkout.
// FPS=30, SECONDS=4, SIZE=1080x1920 and MBIT=20 change the film, TURNS=3 how often each way is measured; BROWSER_ARGS are more
// switches for the browser. STAND_IN=1 puts card.mjs in the place of a card, to check this file on a computer without one.
import { execFile, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { cpus, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { dataFolder } from "../../app/place.js";
import { usePaths } from "../../app/tools.js";
import { ownBrowser } from "../../server/films.js";

const windows = process.platform === "win32";
const env = process.env;
const blood = fileURLToPath(new URL("../../", import.meta.url));
const stop = (why) => {
	console.log(`It could not be measured: ${why}`);
	process.exit(1);
};

/** What was named: an FFmpeg, or the folder of a packed editor. */
const editors = [];
for (const named of process.argv.slice(2).map((one) => resolve(one))) {
	if (!existsSync(named)) stop(`there is no ${named}`);
	if (statSync(named).isDirectory()) editors.push(named);
	else env.BLOOD_FFMPEG = named;
}
// The same FFmpeg is found as by the editor.
usePaths(dataFolder());
const ffmpeg = () => env.BLOOD_FFMPEG || "ffmpeg";
let version = "";
try {
	[, version] = /version (\S+)/.exec(execFileSync(ffmpeg(), ["-version"], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] })) ?? ["", "of no known version"];
} catch {
	stop("no FFmpeg was found. Name one behind this command");
}
const browser = ownBrowser();
if (!browser.length) stop("no Chrome or Edge was found. Name one in BLOOD_BROWSER");
env.PACKAGES ||= packagesHere() ?? stop("mediabunny is nowhere. Name the folder of a packed editor behind this command");

/** A `node_modules` with mediabunny: of an editor, packed or installed, or of this repository, also from a worktree of it. */
function packagesHere() {
	if (env.LOCALAPPDATA) editors.push(join(env.LOCALAPPDATA, "Programs", "bopcut-next"));
	// Started with the Node of a packed editor.
	editors.push(join(dirname(process.execPath), ".."));
	const places = editors.flatMap((folder) => {
		const versions = join(folder, "versions");
		return existsSync(versions) ? readdirSync(versions).map((name) => join(versions, name, "blood")) : [];
	});
	places.push(blood, join(blood, "web", "sources"), join(blood, ".."));
	try {
		const git = execFileSync("git", ["-C", blood, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }).trim();
		places.push(dirname(git));
	} catch {
		// No checkout, or no Git.
	}
	return places.map((place) => join(place, "node_modules")).find((folder) => existsSync(join(folder, "mediabunny", "dist", "bundles", "mediabunny.mjs")));
}

const scratch = mkdtempSync(join(tmpdir(), "encoder-"));
env.SCRATCH = scratch;
mkdirSync(join(scratch, "out"));
env.PORT ??= await new Promise((done) => {
	const free = createServer().listen(0, "127.0.0.1", () => {
		const { port } = free.address();
		free.close(() => done(String(port)));
	});
});

const { serve } = await import("../sources/lib.mjs");
const { Encodes } = await import("../../server/encode/encode.js");
const { cardHere } = await import("../../server/small.js");
const { openHidden } = await import("../../server/hidden.js");
const { upgradeWith } = await import("./lib.mjs");

const [width, height] = (env.SIZE ?? "1440x2560").split("x").map(Number);
const [fps, seconds, turns] = [Number(env.FPS ?? 60), Number(env.SECONDS ?? 8), Number(env.TURNS ?? 2)];
const film = { width, height, fps, seconds, bitrate: Number(env.MBIT ?? 40) * 1e6 };

/** Milliseconds of processor time that FFmpeg says it took: it is over before anybody could look. */
let encoder = 0;
const standIn = env.STAND_IN ? fileURLToPath(new URL("card.mjs", import.meta.url)) : null;
const run = (program, words, how) => {
	const child = spawn(standIn ? process.execPath : program, [...(standIn ? [standIn] : []), ...words].flatMap((word, i, all) => (word === "error" && all[i - 1] === "-v" ? ["info", "-benchmark"] : [word])), how);
	let said = "";
	child.stderr.on("data", (part) => {
		said = (said + part).slice(-4000);
		const [, user, system] = /bench: utime=([\d.]+)s stime=([\d.]+)s/.exec(said) ?? [];
		if (!user) return;
		encoder = (Number(user) + Number(system)) * 1000;
	});
	return child;
};
/** Why an encoder that was tried does not work: a newer FFmpeg wants a newer driver, for one. */
const tried = [];
const tell = (why) => tried.push(why);
const encodes = new Encodes({ card: () => (standIn ? "h264_nvenc" : cardHere({ ffmpeg: ffmpeg(), tell })), ffmpeg, run });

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

/** How many pictures a film has, and the colours of 9 by 16 spots of each, without grain. */
async function looked(name) {
	const { stdout } = await ask(ffmpeg(), ["-v", "error", "-nostdin", "-i", join(scratch, "out", name), "-an", "-vf", "scale=9:16:flags=area:in_color_matrix=bt709,format=rgb24", "-fps_mode", "passthrough", "-f", "rawvideo", "-"], { windowsHide: true, encoding: "buffer", maxBuffer: 1 << 28 });
	return { frames: stdout.length / (9 * 16 * 3), colours: stdout };
}

const number = (value, places = 1) => value.toFixed(places);
let code = 0;
try {
	console.log(`${width}x${height}, ${fps} pictures a second, ${seconds} s, ${film.bitrate / 1e6} Mbit/s asked for; ${cpus().length} threads of ${cpus()[0].model.trim()}; FFmpeg ${version}`);
	// Everything is loaded and tried once before it counts.
	const first = await does("film", { ...film, seconds: 1, way: "card", name: "first.mp4" });
	if (first.failure) throw Error(first.failure);
	for (const why of tried.splice(0)) console.log(`… not used: ${why}`);
	if (standIn && !first.by) throw Error(`The stand-in was not used: ${first.console.join(" ")}`);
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
	const seen = await Promise.all(best.map(({ way }) => looked(`${way}.mp4`)));
	for (const [i, { frames }] of seen.entries()) if (frames !== Math.round(fps * seconds)) throw Error(`The film of ${best[i].who} has ${frames} pictures, not ${Math.round(fps * seconds)}.`);
	if (first.by) {
		const apart = seen[0].colours.reduce((most, value, i) => Math.max(most, Math.abs(value - seen[1].colours[i])), 0);
		console.log(`Each has all ${seen[0].frames} pictures. No spot of one differs by more than ${apart} of 255 in colour from the other film.${apart > 8 ? " THAT IS TOO MUCH." : ""}`);
		if (apart > 8) code = 1;
		const [card, own] = best;
		console.log(`The card's encoder takes ${number((card.made.ms / own.made.ms) * 100, 0)} % of the time and ${number((card.all / own.all) * 100, 0)} % of the processor time of the browser's.`);
	} else console.log(`No encoder of a graphics card was used. ${first.console.join(" ")}`);
} catch (error) {
	for (const why of tried.splice(0)) console.log(`… not used: ${why}`);
	console.log(`It could not be measured: ${error.message}`);
	code = 1;
} finally {
	await clear();
}
process.exit(code);
