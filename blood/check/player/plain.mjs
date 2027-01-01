// Plain frames on a 2D canvas against the same ones from the drawer: whether they are taken for plain, how alike the
// two pictures are, and how long each took.
//
//   [PLAYWRIGHT=<playwright-core's index.mjs>] [CHROME_ARGS="--use-webgpu-adapter=swiftshader …"] [PORT=3128] node plain.mjs

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Decibels: two ways to draw the same differ at the edges of what is turned or made smaller. */
const LEAST = 36;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const port = Number(process.env.PORT ?? 3128);
const args = process.env.CHROME_ARGS ?? "--enable-features=Vulkan --use-angle=swiftshader --use-webgpu-adapter=swiftshader --ignore-gpu-blocklist";

const server = http.createServer((request, response) => {
	const file = path.join(root, decodeURIComponent(new URL(request.url, "http://localhost").pathname));
	if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return void response.writeHead(404).end();
	response.writeHead(200, { "content-type": file.endsWith(".html") ? "text/html" : "text/javascript" });
	fs.createReadStream(file).pipe(response);
});
await new Promise((done) => server.listen(port, "127.0.0.1", done));
const { chromium } = await import(process.env.PLAYWRIGHT ? pathToFileURL(process.env.PLAYWRIGHT).href : "playwright-core");
const chrome = await chromium.launch({ channel: "chrome", headless: true, args: ["--enable-unsafe-webgpu", ...args.split(" ").filter(Boolean)] });
let failed = 0;
const check = (isRight, what) => {
	if (!isRight) failed++;
	console.log(`${isRight ? "ok   " : "FAILS"}  ${what}`);
};
try {
	const page = await chrome.newPage();
	page.on("pageerror", (error) => console.log(String(error)));
	await page.goto(`http://127.0.0.1:${port}/check/player/plain.html`);
	await page.waitForFunction(() => window.plainCheck, null, { timeout: 240000 });
	const { rows, error, none, isProgram, info } = await page.evaluate(() => window.plainCheck);
	if (error || none) throw Error(error ?? "no WebGPU in this browser");
	check(isProgram, `a program that draws is known as one: ${info}`);
	for (const { name, size, isPlain, can, db, shader, plain } of rows) {
		if (!isPlain || !can) check(can === isPlain, `${size}  ${name}: ${can ? "plain" : "not plain"}`);
		else check(db >= LEAST, `${size}  ${name}: ${db.toFixed(1)} dB; ${shader.toFixed(0)} ms by the shader, ${plain.toFixed(0)} ms plainly`);
	}
} catch (error) {
	failed++;
	console.error(String(error?.stack ?? error).slice(0, 2000));
} finally {
	await chrome.close();
	server.close();
}
process.exit(failed ? 1 : 0);
