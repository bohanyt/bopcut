// Draws the check frames with the player in Chrome, from the cells `reel` would write, and checks three things:
// the picture against the answer worked out in plain numbers (check/gpu/expect.mjs), a preview against an
// export of the same frame byte for byte, and that a frame shown again makes nothing new.
//
//   SCRATCH=<a folder outside the repository> [PLAYWRIGHT=<playwright-core's index.mjs>] [PORT=3128] node run.mjs
//
// CHROME_ARGS and CHROME_TRIES are those of check/gpu/run.mjs, and the switches that worked there are taken
// from SCRATCH/chrome-args.txt. The pictures go to SCRATCH/player/<frame>.png.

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

async function open() {
	const from = process.env.PLAYWRIGHT;
	const { chromium } = await import(from ? pathToFileURL(from).href : "playwright-core");
	const kept = path.join(scratch, "chrome-args.txt");
	const tries = fs.existsSync(kept) ? [fs.readFileSync(kept, "utf8").trim()] : (process.env.CHROME_TRIES ?? process.env.CHROME_ARGS ?? "").split("|").map((s) => s.trim());
	for (const [at, extra] of tries.entries()) {
		const chrome = await chromium.launch({ channel: "chrome", headless: true, args: ["--enable-unsafe-webgpu", ...extra.split(" ").filter(Boolean)] });
		const page = await chrome.newPage();
		const said = [];
		page.on("console", (m) => said.push(m.text()));
		page.on("pageerror", (e) => said.push(String(e)));
		await page.goto(`http://127.0.0.1:${port}/check/player/page.html`);
		await page.waitForFunction(() => window.playerCheck?.ready, null, { timeout: 60000 });
		const state = await page.evaluate(() => ({ error: window.playerCheck.error, none: window.playerCheck.none, faults: window.playerCheck.faults, card: window.playerCheck.card, format: window.playerCheck.format }));
		if (state.none && at < tries.length - 1) {
			await chrome.close();
			continue;
		}
		console.log(`card: ${state.card}; the canvas holds ${state.format}; switches: "${extra}"`);
		if (state.error || state.faults) {
			console.error(state.error ?? state.faults);
			console.error(said.join("\n"));
			await chrome.close();
			process.exit(1);
		}
		return { chrome, page, said };
	}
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
const { chrome, page, said } = await open();
let failed = false;
const fail = (text) => {
	failed = true;
	console.log(`FAILS: ${text}`);
};
try {
	fs.mkdirSync(path.join(scratch, "player"), { recursive: true });
	const pictures = new Map();
	console.log("| frame | drawn at | against the answer | worst | preview and export differ by | left out |");
	console.log("|---|---|---|---|---|---|");
	for (const f of all) {
		const cells = Buffer.from(f.cells.buffer, f.cells.byteOffset, f.cells.byteLength).toString("base64");
		const out = await page.evaluate(([c, w, h]) => window.playerCheck.draw(c, w, h), [cells, f.width, f.height]);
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
		if (out.canvases !== 0 || out.read !== 0) fail(`${f.name}: a preview and an export are not the same bytes (canvas against canvas ${out.canvases}, canvas against the bytes read ${out.read})`);
		console.log(`| ${f.name} | ${f.width}x${f.height} | ${against} | ${worst} | ${out.canvases + out.read} bytes | ${out.left.sources} sources, ${out.left.spaces} spaces |`);
	}
	const whole = pictures.get("sample");
	const half = pictures.get("sample-half");
	if (whole && half) {
		const score = psnr(half, halved(whole));
		console.log(`the sample at half the size against the whole one made half as large: ${score.db.toFixed(1)} dB`);
		if (score.db < LEAST.half) fail(`the half-size sample is under ${LEAST.half} dB`);
	}
	const first = all[0];
	const steady = await page.evaluate(([c, w, h]) => window.playerCheck.steady(c, w, h, 60), [Buffer.from(first.cells.buffer, first.cells.byteOffset, first.cells.byteLength).toString("base64"), first.width, first.height]);
	console.log(`the sample shown again: the first frame made ${steady.first.made} pictures, the second ${steady.second.made}; the 60 after them made ${steady.made} pictures and ${steady.joined} objects; ${steady.last.passes} passes a frame`);
	if (steady.made !== 0 || steady.joined !== 0) fail("a frame shown again makes something new");
	const errors = await page.evaluate(() => window.playerCheck.errors ?? []);
	if (errors.length) fail([...new Set(errors)].slice(0, 12).join("\n"));
} catch (e) {
	failed = true;
	console.error(String(e?.stack ?? e).slice(0, 3000));
	console.error(said.slice(-20).join("\n"));
} finally {
	await chrome.close();
	server.close();
}
process.exit(failed ? 1 : 0);
