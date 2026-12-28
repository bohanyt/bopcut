// Draws the check frames with the player in Chrome, from the cells `reel` would write, and checks three things:
// the picture against the answer worked out in plain numbers (check/gpu/expect.mjs), a preview against an
// export of the same frame byte for byte, and that a frame shown again makes nothing new.
//
//   SCRATCH=<a folder outside the repository> [PLAYWRIGHT=<playwright-core's index.mjs>] [PORT=3128] node run.mjs
//
// CHROME_ARGS and CHROME_TRIES are those of check/gpu/run.mjs; the switches that worked there, in
// SCRATCH/chrome-args.txt, are tried first. Before the frames it asks the page what this browser can do with a
// canvas at all (`?probe`), and takes the first switches with which a canvas's texture can be copied back.
// The pictures go to SCRATCH/player/<frame>.png.

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expected } from "../gpu/expect.mjs";
import { encode } from "../gpu/png.mjs";
import { forAnswer, frames } from "./frames.mjs";

/** The least PSNR in decibels: the player's picture against the worked-out answer, and a half-size one against the whole made half as large. */
const LEAST = { answer: 40, half: 35 };

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const scratch = process.env.SCRATCH;
const port = Number(process.env.PORT ?? 3128);
if (!scratch) {
	console.error("Set SCRATCH to a folder outside the repository.");
	process.exit(2);
}

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript" };
function serve() {
	const server = http.createServer((request, response) => {
		const { pathname } = new URL(request.url, "http://localhost");
		const file = path.join(root, decodeURIComponent(pathname));
		if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
			response.writeHead(404).end();
			return;
		}
		response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
		fs.createReadStream(file).pipe(response);
	});
	return new Promise((done, fail) => server.once("error", fail).listen(port, "127.0.0.1", () => done(server)));
}

/** Chrome with these switches and the check page in it, or nothing where that gives no WebGPU. */
async function launch(extra, query = "") {
	const from = process.env.PLAYWRIGHT;
	const { chromium } = await import(from ? pathToFileURL(from).href : "playwright-core");
	const chrome = await chromium.launch({ channel: "chrome", headless: true, args: ["--enable-unsafe-webgpu", ...extra.split(" ").filter(Boolean)] });
	const page = await chrome.newPage();
	const said = [];
	page.on("console", (m) => said.push(m.text()));
	page.on("pageerror", (e) => said.push(String(e)));
	await page.goto(`http://127.0.0.1:${port}/check/player/page.html${query}`);
	await page.waitForFunction(() => window.playerCheck?.ready, null, { timeout: 120000 });
	const state = await page.evaluate(() => ({ error: window.playerCheck.error, none: window.playerCheck.none, faults: window.playerCheck.faults, card: window.playerCheck.card, format: window.playerCheck.format, probe: window.playerCheck.probe }));
	if (state.none) {
		await chrome.close();
		return null;
	}
	return { chrome, page, said, state };
}

/**
 * Which switches to draw with, and how a canvas can be read back with them: "copy", its texture copied to a
 * buffer; "flat", the canvas drawn on a 2D one; or "none". The switches the drawer's check kept come first.
 */
async function choose() {
	const kept = path.join(scratch, "chrome-args.txt");
	const tries = [...(fs.existsSync(kept) ? [fs.readFileSync(kept, "utf8")] : []), ...(process.env.CHROME_TRIES ?? process.env.CHROME_ARGS ?? "").split("|")].map((s) => s.trim().replace(/\s+/g, " "));
	const seen = [];
	for (const extra of tries.filter((t, i) => tries.indexOf(t) === i)) {
		let got = null;
		try {
			got = await launch(extra, "?probe");
		} catch (e) {
			console.log(`switches "${extra}": ${String(e?.message ?? e).split("\n")[0]}`);
			continue;
		}
		if (!got) {
			console.log(`switches "${extra}": no WebGPU`);
			continue;
		}
		await got.chrome.close();
		const probe = got.state.probe ?? [];
		const works = (how) => probe.filter((p) => p.how === how).every((p) => p.ok);
		const how = works("copied to a buffer") ? "copy" : works("drawn on a 2D canvas") ? "flat" : "none";
		console.log(`switches "${extra}" (${got.state.card}): a canvas can be read back by: ${how}`);
		for (const p of probe) if (!p.ok || how === "none") console.log(`  a canvas ${p.where}, ${p.how}: ${p.said}`);
		seen.push({ extra, how });
		if (how === "copy") break;
	}
	return seen.find((s) => s.how === "copy") ?? seen.find((s) => s.how === "flat") ?? seen[0] ?? null;
}

async function open(extra) {
	const got = await launch(extra);
	if (!got) throw new Error(`no WebGPU with the switches "${extra}"`);
	const { state } = got;
	if (state.error || state.faults) {
		console.error(state.error ?? state.faults);
		console.error(got.said.join("\n"));
		await got.chrome.close();
		throw new Error("the page did not start");
	}
	return got;
}

/** PSNR of two pictures of one size, over colour and opacity, and the largest difference. */
function psnr(a, b) {
	let sum = 0;
	let worst = 0;
	for (let i = 0; i < a.data.length; i++) {
		const d = Math.abs(a.data[i] - b.data[i]);
		sum += d * d;
		if (d > worst) worst = d;
	}
	return { db: sum === 0 ? 99 : Math.min(99, 10 * Math.log10((255 * 255 * a.data.length) / sum)), worst };
}

/** A picture half as large: each pixel the mean of four, on colours multiplied by their opacity. */
function halved(p) {
	const [w, h] = [p.width >> 1, p.height >> 1];
	const data = new Uint8ClampedArray(w * h * 4);
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			const sum = [0, 0, 0, 0];
			for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
				const i = ((2 * y + dy) * p.width + 2 * x + dx) * 4;
				const a = p.data[i + 3] / 255;
				for (let c = 0; c < 3; c++) sum[c] += p.data[i + c] * a;
				sum[3] += p.data[i + 3];
			}
			const o = (y * w + x) * 4;
			for (let c = 0; c < 3; c++) data[o + c] = sum[3] > 0 ? Math.round((sum[c] * 255) / sum[3]) : 0;
			data[o + 3] = Math.round(sum[3] / 4);
		}
	return { width: w, height: h, data };
}

const all = frames();
const server = await serve();
let failed = false;
const fail = (text) => {
	failed = true;
	console.log(`FAILS: ${text}`);
};
const cellsOf = (f) => Buffer.from(f.cells.buffer, f.cells.byteOffset, f.cells.byteLength).toString("base64");
let now = null;
try {
	const chosen = await choose();
	if (!chosen) throw new Error("no switches give this Chrome WebGPU");
	let { extra, how } = chosen;
	now = await open(extra);
	console.log(`card: ${now.state.card}; the canvas holds ${now.state.format}; switches: "${extra}"; a canvas is read back by: ${how}`);
	if (how === "none") fail("no canvas can be read back in this browser: a preview and an export are not compared");
	if (how === "flat") console.log("a canvas is read back through a 2D canvas, where the browser divides by the opacity: there one step of difference from the bytes read is the browser's rounding");

	/** Draws a frame; when the page or the device does not live through it, once more in a new browser without the watchdog of the card's process. */
	const draw = async (f, way) => {
		for (let round = 0; ; round++) {
			try {
				return await now.page.evaluate(([c, w, h, k]) => window.playerCheck.draw(c, w, h, k), [cellsOf(f), f.width, f.height, way]);
			} catch (e) {
				console.log(`${f.name}: ${String(e?.message ?? e).split("\n")[0]}`);
				await now.chrome.close().catch(() => {});
				if (round === 0 && !extra.includes("--disable-gpu-watchdog")) {
					extra = `${extra} --disable-gpu-watchdog`;
					console.log(`from here on with the switches "${extra}"`);
				}
				now = await open(extra);
				if (round > 0) return null;
			}
		}
	};

	fs.mkdirSync(path.join(scratch, "player"), { recursive: true });
	const pictures = new Map();
	let broken = 0;
	console.log("| frame | drawn at | against the answer | worst | preview and export differ by | left out |");
	console.log("|---|---|---|---|---|---|");
	// The small ones first: a frame that is too much for this card then does not hide the others.
	for (const f of [...all].sort((a, b) => a.width * a.height - b.width * b.height)) {
		const out = await draw(f, how);
		if (!out) {
			fail(`${f.name} was not drawn`);
			continue;
		}
		const picture = { width: out.width, height: out.height, data: new Uint8ClampedArray(Buffer.from(out.data, "base64")) };
		pictures.set(f.name, picture);
		fs.writeFileSync(path.join(scratch, "player", `${f.name}.png`), encode(picture, 1));
		let against = "-";
		let worst = "-";
		if (f.answer) {
			const answer = expected({ frame: forAnswer(f.wanted, f.width / f.plain.width) });
			if (!answer) fail(`${f.name} has no answer`);
			else {
				const score = psnr(picture, answer);
				against = score.db.toFixed(1);
				worst = String(score.worst);
				if (score.db < LEAST.answer) fail(`${f.name} is ${against} dB from its answer, under ${LEAST.answer}`);
			}
		}
		if (out.errors?.length) fail(`${f.name}: ${out.errors.join("\n")}`);
		let same = "not compared";
		if (out.failed) {
			fail(`${f.name}: its canvases were not read back: ${out.failed}`);
			// A device may be gone with it: the next frame gets a new browser, and after two of these no canvas is tried.
			await now.chrome.close().catch(() => {});
			now = await open(extra);
			if (++broken >= 2) how = "none";
		} else if (out.canvases) {
			const most = Math.max(out.canvases.most, out.read.most);
			same = `${out.canvases.count} bytes between the canvases, ${out.read.count} from the bytes read${most ? `, at most by ${most}` : ""}`;
			const allowed = how === "flat" ? 1 : 0;
			if (out.canvases.count !== 0 || out.read.most > allowed) fail(`${f.name}: a preview and an export are not the same bytes (${same})`);
		}
		console.log(`| ${f.name} | ${f.width}x${f.height} | ${against} | ${worst} | ${same} | ${out.left.sources} sources, ${out.left.spaces} spaces |`);
	}
	const whole = pictures.get("sample");
	const half = pictures.get("sample-half");
	if (whole && half) {
		const score = psnr(half, halved(whole));
		console.log(`the sample at half the size against the whole one made half as large: ${score.db.toFixed(1)} dB`);
		if (score.db < LEAST.half) fail(`the half-size sample is under ${LEAST.half} dB`);
	}
	// Shown again at the size of a preview: the whole size is the drawer's own check (check/gpu, `steady`).
	const again = all.find((f) => f.name === "sample-half") ?? all[0];
	const steady = await now.page.evaluate(([c, w, h]) => window.playerCheck.steady(c, w, h, 60), [cellsOf(again), again.width, again.height]);
	console.log(`${again.name} shown again: the first frame made ${steady.first.made} pictures, the second ${steady.second.made}; the 60 after them made ${steady.made} pictures and ${steady.joined} objects; ${steady.last.passes} passes a frame`);
	if (steady.made !== 0 || steady.joined !== 0) fail("a frame shown again makes something new");
	const errors = await now.page.evaluate(() => window.playerCheck.errors ?? []);
	if (errors.length) fail([...new Set(errors)].slice(0, 12).join("\n"));
} catch (e) {
	failed = true;
	console.error(String(e?.stack ?? e).slice(0, 3000));
	console.error((now?.said ?? []).slice(-20).join("\n"));
} finally {
	await now?.chrome.close().catch(() => {});
	server.close();
}
process.exit(failed ? 1 : 0);
