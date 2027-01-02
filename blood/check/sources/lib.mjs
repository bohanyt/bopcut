// What the checks of `web/sources` share: a server that hands out the folder `blood` and made-up media in
// ranges, Chrome, and pictures written as PNG.
//
//   SCRATCH    a folder outside the repository: pictures and made-up media go there
//   PLAYWRIGHT playwright-core's index.mjs, when it is not installed beside this
//   PACKAGES   a node_modules folder with `mediabunny` in it (the page asks for it by name)
//   PORT       3129

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, "../..");
export const scratch = process.env.SCRATCH;
export const port = Number(process.env.PORT ?? 3129);
if (!scratch) {
	console.error("Set SCRATCH to a folder outside the repository.");
	process.exit(2);
}

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".mp4": "video/mp4", ".webm": "video/webm", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml", ".wav": "audio/wav", ".json": "application/json", ".wasm": "application/wasm" };

/**
 * Serves `blood/` at `/`, the folder SCRATCH at `/scratch/` and the file-reading package at `/packages/`.
 * A request with `Range` gets that part only, and a `PUT` to `/scratch/out/<name>` writes that file. `asked` counts, for each path, the requests and the bytes read
 * for them until the asker hung up. `before(request, response)` may answer first, and then says true.
 */
export function serve({ before = null } = {}) {
	const asked = new Map();
	const packages = process.env.PACKAGES;
	const server = http.createServer(async (request, response) => {
		if (await before?.(request, response)) return;
		const { pathname } = new URL(request.url, "http://localhost");
		const name = decodeURIComponent(pathname);
		let file = path.join(root, name);
		let base = root;
		if (name.startsWith("/scratch/")) {
			base = scratch;
			file = path.join(scratch, name.slice(9));
		} else if (name.startsWith("/packages/") && packages) {
			base = packages;
			file = path.join(packages, name.slice(10));
		}
		// A check hands over a file it made: it is kept in SCRATCH/out, where the checks after it can read it.
		if (request.method === "PUT" && /^\/scratch\/out\/[\w.-]+$/.test(name)) {
			fs.mkdirSync(path.join(scratch, "out"), { recursive: true });
			// A long film is half a gigabyte: it goes to the disk as it comes.
			request.pipe(fs.createWriteStream(file)).on("finish", () => response.writeHead(204).end());
			return;
		}
		if (!path.resolve(file).startsWith(path.resolve(base) + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
			response.writeHead(404).end();
			return;
		}
		const { size, mtimeMs } = fs.statSync(file);
		// As the server of the editor does it: a part of other bytes than the first ones is refused.
		const tag = `"${size}-${Math.round(mtimeMs)}"`;
		if (request.headers["if-match"] && request.headers["if-match"] !== tag) {
			response.writeHead(412).end();
			return;
		}
		const head = { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-store", "accept-ranges": "bytes", etag: tag };
		const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? "");
		const count = asked.get(name) ?? { requests: 0, bytes: 0, size };
		asked.set(name, count);
		count.requests++;
		if (range && (range[1] !== "" || range[2] !== "")) {
			const from = range[1] === "" ? Math.max(0, size - Number(range[2])) : Number(range[1]);
			const to = range[1] === "" || range[2] === "" ? size - 1 : Math.min(size - 1, Number(range[2]));
			if (from > to || from >= size) {
				response.writeHead(416, { "content-range": `bytes */${size}` }).end();
				return;
			}
			response.writeHead(206, { ...head, "content-range": `bytes ${from}-${to}/${size}`, "content-length": to - from + 1 });
			if (request.method === "HEAD") response.end();
			else sent(fs.createReadStream(file, { start: from, end: to }), response, count);
			return;
		}
		response.writeHead(200, { ...head, "content-length": size });
		if (request.method === "HEAD") response.end();
		else sent(fs.createReadStream(file), response, count);
	});
	return new Promise((done, fail) => server.once("error", fail).listen(port, "127.0.0.1", () => done({ server, asked, address: `http://127.0.0.1:${port}` })));
}

/** Sends a file, and counts the bytes that went out: who asks for "the rest" often hangs up after a part. */
function sent(stream, response, count) {
	stream.on("data", (chunk) => {
		if (!response.destroyed) count.bytes += chunk.length;
	});
	response.on("close", () => stream.destroy());
	stream.pipe(response);
}

/** Chrome with a page of the checks in it. `launch` goes to the driver as it is. `gpu` asks for the software graphics card the drawer's checks use. */
export async function open(page, { gpu = false, launch = {} } = {}) {
	const from = process.env.PLAYWRIGHT;
	const { chromium } = await import(from ? pathToFileURL(from).href : "playwright-core");
	// Text without coloured edges, so that the same text is the same pixels wherever it is drawn.
	const args = ["--autoplay-policy=no-user-gesture-required", "--disable-lcd-text"];
	if (gpu) args.push("--enable-unsafe-webgpu", ...(process.env.CHROME_ARGS ?? "--enable-features=Vulkan --use-angle=swiftshader --use-webgpu-adapter=swiftshader --ignore-gpu-blocklist").split(" ").filter(Boolean));
	const chrome = await chromium.launch({ channel: "chrome", headless: true, args, ...launch });
	const tab = await chrome.newPage();
	const said = [];
	tab.on("console", (m) => said.push(m.text()));
	tab.on("pageerror", (e) => said.push(String(e)));
	await tab.goto(`http://127.0.0.1:${port}/check/sources/${page}`);
	await tab.waitForFunction(() => window.check?.ready, null, { timeout: 120000 });
	const error = await tab.evaluate(() => window.check.error ?? null);
	if (error) {
		await chrome.close();
		throw new Error(`${error}\n${said.join("\n")}`);
	}
	return { chrome, tab, said };
}

/** Whether a process was begun by this check, also by way of others: another check beside it has a browser too. */
function isOurs(pid) {
	for (let one = Number(pid); one > 1; one = Number(/^PPid:\s+(\d+)/m.exec(fs.readFileSync(`/proc/${one}/status`, "utf8"))[1])) if (one === process.pid) return true;
	return false;
}

/**
 * What Chrome holds now, in megabytes: `heap` of the page's objects after a clean-up, `bytes` of its arrays, `page` and `card` the whole
 * memory of the page's process (`own` and `shared` are parts of it) and of the one that draws, where the system says so (Linux).
 */
export async function memoryOf(tab, { purged = false } = {}) {
	tab.gauge ??= await tab.context().newCDPSession(tab);
	// The browser keeps freed memory at hand; told that the computer runs short of it, it gives that back.
	if (purged) {
		await tab.gauge.send("HeapProfiler.collectGarbage");
		await tab.gauge.send("Memory.simulatePressureNotification", { level: "critical" });
		await new Promise((done) => setTimeout(done, 1500));
	}
	await tab.gauge.send("HeapProfiler.collectGarbage");
	const { usedSize, backingStorageSize = 0 } = await tab.gauge.send("Runtime.getHeapUsage");
	const out = { heap: Math.round(usedSize / 1e4) / 100, bytes: Math.round(backingStorageSize / 1e4) / 100, page: 0, own: 0, shared: 0, card: 0 };
	if (process.platform !== "linux") return out;
	for (const pid of fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
		try {
			const kind = /--type=(renderer|gpu-process)/.exec(fs.readFileSync(`/proc/${pid}/cmdline`, "utf8"))?.[1];
			if (!kind || !isOurs(pid)) continue;
			const status = fs.readFileSync(`/proc/${pid}/status`, "utf8");
			const of = (name) => Number(new RegExp(`${name}:\\s+(\\d+)`).exec(status)?.[1] ?? 0) / 1000;
			const size = of("VmRSS");
			// A page kept ready for the next address is a second one: the larger is ours.
			if (kind === "renderer" && size > out.page) Object.assign(out, { page: Math.round(size), own: Math.round(of("RssAnon")), shared: Math.round(of("RssShmem")) });
			else if (kind === "gpu-process") out.card += Math.round(size);
		} catch {
			// it ended meanwhile
		}
	}
	return out;
}

/**
 * How many objects of each kind the page still reaches, after a clean-up. `kinds` are expressions of the page, such
 * as `AudioContext`. Of an ArrayBuffer it counts the megabytes.
 */
export async function reached(tab, kinds) {
	tab.gauge ??= await tab.context().newCDPSession(tab);
	const send = (what, x) => tab.gauge.send(what, x);
	const out = {};
	for (const kind of kinds) {
		const { result, exceptionDetails } = await send("Runtime.evaluate", { expression: `(${kind}).prototype`, objectGroup: "count" });
		if (exceptionDetails) throw Error(`no such kind: ${kind}`);
		const { objects } = await send("Runtime.queryObjects", { prototypeObjectId: result.objectId, objectGroup: "count" });
		const said = await send("Runtime.callFunctionOn", { objectId: objects.objectId, functionDeclaration: "function (isBytes) { return isBytes ? this.reduce((sum, one) => sum + one.byteLength, 0) / 1e6 : this.length; }", arguments: [{ value: kind === "ArrayBuffer" }], returnByValue: true });
		out[kind.split(".").pop()] = said.result.value;
		await send("Runtime.releaseObjectGroup", { objectGroup: "count" });
	}
	return out;
}

/** Writes base64 bytes to SCRATCH/sources/<folder>/<name>. */
export function keep(folder, name, base64) {
	const dir = path.join(scratch, "sources", folder);
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(path.join(dir, name), Buffer.from(base64, "base64"));
}

/** Collects what fails, prints as it goes, and says at the end whether anything did. */
export function tally() {
	let failed = 0;
	return {
		ok(text) {
			console.log(`ok     ${text}`);
		},
		fail(text) {
			failed++;
			console.log(`FAILS  ${text}`);
		},
		check(isRight, text, detail = "") {
			if (isRight) console.log(`ok     ${text}${detail ? `: ${detail}` : ""}`);
			else {
				failed++;
				console.log(`FAILS  ${text}${detail ? `: ${detail}` : ""}`);
			}
		},
		get failed() {
			return failed;
		},
	};
}

/** How many frames `numbered` has. */
export const LONG = 4020;
/** Makes `media/<name>`: 134 seconds, each frame with its number in twelve bars, and one that stands alone every `gap`. */
export function numbered(name, gap, { width = 192, height = 32, from = null } = {}) {
	const media = path.join(scratch, "media");
	const what = from ? ["-i", path.join(media, from)] : ["-f", "lavfi", "-i", "color=black:s=192x32:r=30:d=134,format=gray,geq=lum='255*mod(floor(N/pow(2,floor(X*12/W))),2)'"];
	execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", ...what, "-vf", `scale=${width}:${height}:flags=neighbor`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "10", "-pix_fmt", "yuv420p", "-g", String(gap), "-keyint_min", String(gap), "-sc_threshold", "0", "-bf", "2", path.join(media, name)], { windowsHide: true });
	return name;
}

/**
 * Which of the pictures `[second, n]` of a film that played show a moment more than `near` pictures of the film away from
 * theirs, by `of(second)`, the number a second should have. A computer that needs long for one shows what was right when it
 * began, and its decoder is asked with one picture and answers with the next: the time of the last two counts too, but for
 * what is usual.
 */
export const offFrom = (pictures, of, near = 2) =>
	pictures.flatMap(([at, n], i) => {
		const held = Math.max(0, at - (pictures[Math.max(0, i - 2)]?.[0] ?? at) - 2 / 30);
		for (let was = at; was >= at - held - 1e-6; was -= 1 / 60) if (Math.abs(n - of(Math.max(0, was))) <= near) return [];
		return [i];
	});
