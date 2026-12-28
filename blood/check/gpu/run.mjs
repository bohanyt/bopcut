// Runs the drawing checks' page in Chrome and keeps what it draws.
//
//   SCRATCH=<a folder outside the repository> [PLAYWRIGHT=<playwright-core's index.mjs>] [PORT=3127] \
//     node run.mjs draw [name starts with] | speed | steady | speed steady
//
// CHROME_ARGS adds switches to Chrome, such as --force_high_performance_gpu on a laptop with two cards.
// `draw` writes each case as SCRATCH/mine/<case>.png, and at half the size as SCRATCH/half/<case>.png. It skips
// a case whose picture is newer than the drawer's code, and stops after 75 seconds: run it again for the rest.
// `compare.mjs` then reads those pictures; it needs no browser.

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CANVAS, CASES, effect, mask } from "./cases.mjs";
import { encode } from "./png.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const scratch = process.env.SCRATCH;
const port = Number(process.env.PORT ?? 3127);
const started = Date.now();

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
	const chrome = await chromium.launch({ channel: "chrome", headless: true, args: ["--enable-unsafe-webgpu", ...(process.env.CHROME_ARGS ?? "").split(" ").filter(Boolean)] });
	const page = await chrome.newPage();
	const said = [];
	page.on("console", (m) => said.push(m.text()));
	page.on("pageerror", (e) => said.push(String(e)));
	await page.goto(`http://127.0.0.1:${port}/check/gpu/page.html`);
	await page.waitForFunction(() => window.gpuCheck?.ready, null, { timeout: 30000 });
	const state = await page.evaluate(() => ({ error: window.gpuCheck.error, faults: window.gpuCheck.faults, card: window.gpuCheck.card, clock: window.gpuCheck.clock }));
	console.log(`card: ${state.card}; clock on the card: ${state.clock}`);
	if (state.error || state.faults) {
		console.error(state.error ?? state.faults);
		console.error(said.join("\n"));
		await chrome.close();
		process.exit(1);
	}
	return { chrome, page, said };
}

/** The newest change to what decides how a case looks. */
function newestSource() {
	let newest = 0;
	for (const folder of [path.join(root, "web/gpu"), here])
		for (const name of fs.readdirSync(folder)) {
			if (!/\.(m?js)$/.test(name) || /^(run|compare|references|expect|fit)\.mjs$/.test(name)) continue;
			newest = Math.max(newest, fs.statSync(path.join(folder, name)).mtimeMs);
		}
	return newest;
}

const SPEED = {
	width: 1080,
	height: 1920,
	background: [0, 0, 0, 1],
	items: [
		{ layer: { source: { twice: "scene" }, size: [1080, 1920], blend: "normal", looks: [{ x: 0, y: 0, turn: 0, scaleX: 1, scaleY: 1, opacity: 1, effects: [], masks: [] }] } },
		{
			layer: {
				source: { twice: "under" },
				size: [1080, 1920],
				blend: "normal",
				looks: [{ x: 0, y: 0, turn: 0, scaleX: 1, scaleY: 1, opacity: 1, effects: [effect("blur", { intensity: 15 })], masks: [mask("ellipse", { feather: 20 })] }],
			},
		},
		{ layer: { source: "card", size: [1080, 648], blend: "normal", looks: [{ x: 100, y: -300, turn: 20, scaleX: 0.6, scaleY: 0.6, opacity: 0.8, effects: [], masks: [] }] } },
		{ layer: { source: { twice: "shapes" }, size: [1080, 1920], blend: "screen", looks: [{ x: 0, y: 0, turn: 0, scaleX: 1, scaleY: 1, opacity: 1, effects: [], masks: [] }] } },
	],
};

const commands = process.argv.slice(2);
if (!scratch || !commands.length || !["draw", "speed", "steady"].includes(commands[0])) {
	console.error("Set SCRATCH. draw [name starts with] | speed | steady");
	process.exit(2);
}

const server = await serve();
const { chrome, page, said } = await open();
let failed = false;
try {
	if (commands[0] === "draw") {
		const prefix = process.argv[3] ?? "";
		const newest = newestSource();
		for (const folder of ["mine", "half"]) fs.mkdirSync(path.join(scratch, folder), { recursive: true });
		let drawn = 0;
		let left = 0;
		for (const c of CASES) {
			if (!c.name.startsWith(prefix)) continue;
			const file = path.join(scratch, "mine", `${c.name}.png`);
			if (fs.existsSync(file) && fs.statSync(file).mtimeMs > newest) continue;
			if (Date.now() - started > 75000) {
				left++;
				continue;
			}
			for (const [folder, by] of [
				["half", 2],
				["mine", 1],
			]) {
				const out = await page.evaluate(([name, w, h]) => window.gpuCheck.draw(name, w, h), [c.name, CANVAS.width / by, CANVAS.height / by]);
				const data = new Uint8ClampedArray(Buffer.from(out.data, "base64"));
				fs.writeFileSync(path.join(scratch, folder, `${c.name}.png`), encode({ width: out.width, height: out.height, data }, 1));
			}
			drawn++;
		}
		console.log(`${drawn} cases drawn, ${left} left for the next run`);
	}
	if (commands.includes("speed")) {
		for (const [name, frame, w, h] of [
			["four layers, a blur and a mask at 1080x1920", SPEED, 1080, 1920],
			["the same at 540x960", SPEED, 540, 960],
			["one layer at 1080x1920", { ...SPEED, items: SPEED.items.slice(0, 1) }, 1080, 1920],
		]) {
			const t = await page.evaluate(([f, width, height]) => window.gpuCheck.time(f, width, height, 40), [frame, w, h]);
			console.log(`${name}: ${t.middle.toFixed(3)} ms on the card (least ${t.least.toFixed(3)}, most ${t.most.toFixed(3)}, ${t.exact ? "by the card's clock" : "until the card was done"}), ${t.stats.passes} passes`);
		}
	}
	if (commands.includes("steady")) {
		const steady = await page.evaluate(([f]) => window.gpuCheck.steady(f, 1080, 1920, 60), [SPEED]);
		console.log(`first frame made ${steady.first.made} pictures; the 60 after it made ${steady.made}; ${steady.pipelines} pipelines; holds ${steady.last.pictures} pictures, ${(steady.last.bytes / 1048576).toFixed(1)} MB`);
		if (steady.made !== 0) failed = true;
		const rest = { ...SPEED, items: [{ layer: { ...SPEED.items[0].layer, looks: [{ ...SPEED.items[0].layer.looks[0], effects: [effect("blur", { intensity: 0 }), effect("color-adjust", {}), effect("zoom", { amount: 100 })] }] } }] };
		const plain = await page.evaluate(([f]) => window.gpuCheck.steady(f, 1080, 1920, 2), [{ ...SPEED, items: SPEED.items.slice(0, 1) }]);
		const resting = await page.evaluate(([f]) => window.gpuCheck.steady(f, 1080, 1920, 2), [rest]);
		console.log(`effects at rest: ${resting.last.passes} passes, without them ${plain.last.passes}`);
		if (resting.last.passes !== plain.last.passes) failed = true;
		const lost = await page.evaluate(() => window.gpuCheck.lose("mask-card"));
		console.log(`lost device: told "${lost.told}", refused to draw ${lost.refused}, same picture after rebuilding ${lost.same}`);
		if (!lost.told || !lost.refused || !lost.same) failed = true;
	}
	const errors = await page.evaluate(() => window.gpuCheck.errors ?? []);
	if (errors.length) {
		failed = true;
		console.error([...new Set(errors)].slice(0, 12).join("\n"));
	}
} catch (e) {
	failed = true;
	console.error(String(e?.stack ?? e).slice(0, 3000));
	console.error(said.slice(-20).join("\n"));
} finally {
	await chrome.close();
	server.close();
}
process.exit(failed ? 1 : 0);
