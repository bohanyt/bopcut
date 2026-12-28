// The effects as nodes of Web Audio in Chrome: mixed at once they are what the arrays give, and played they are
// what is mixed at once.
//   PLAYWRIGHT=<playwright-core's index.mjs> node blood/check/sound/page-run.mjs

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { check, finish, within } from "./lib.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const TYPES = { ".html": "text/html", ".js": "text/javascript" };
const server = http.createServer((request, response) => {
	const file = path.join(root, new URL(request.url, "http://localhost").pathname);
	const known = TYPES[path.extname(file)];
	if (!known || !file.startsWith(root + path.sep) || !fs.existsSync(file)) return response.writeHead(404).end();
	response.writeHead(200, { "content-type": known }).end(fs.readFileSync(file));
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));

const driver = process.env.PLAYWRIGHT;
const { chromium } = await import(driver ? pathToFileURL(driver).href : "playwright-core");
const chrome = await chromium.launch({ channel: "chrome", headless: true, args: ["--autoplay-policy=no-user-gesture-required"] });
const page = await chrome.newPage();
page.on("console", (message) => console.log(`page: ${message.text()}`));
page.on("pageerror", (error) => check("the page has no fault", false, String(error)));
try {
	await page.goto(`http://127.0.0.1:${server.address().port}/check/sound/page.html`);
	await page.waitForFunction(() => window.check?.ready, null, { timeout: 10000 });
	const all = { gateOn: true, eqLowCut: true, eqMid1Db: -3, eqHighDb: 2, compOn: true, compThreshold: -30, compMakeup: 4, satOn: true, deessOn: true, audioEffect: "radio", audioEffectAmount: 30, revOn: true, limitOn: true };
	const each = {
		gate: { gateOn: true },
		equalizer: { eqLowCut: true, eqMid2Db: 6 },
		compressor: { compOn: true, compStyle: "punchy" },
		saturation: { satOn: true, satStyle: "tube", satTone: 40 },
		"de-esser": { deessOn: true, deessThreshold: -40 },
		muffled: { audioEffect: "muffled" },
		echo: { audioEffect: "echo" },
		radio: { audioEffect: "radio" },
		robot: { audioEffect: "robot" },
		reverb: { revOn: true, revType: "hall" },
		limiter: { limitOn: true, limitCeiling: -12 },
		"all eight": all,
		"all eight in another order": { ...all, audioChain: "limit,rev,eq,comp" },
		nothing: {},
	};
	for (const [name, settings] of Object.entries(each)) {
		const out = await page.evaluate((s) => window.check.offline(s), settings);
		check(`${name}: the node is the arrays`, out.apart < 1e-6 && out.loud > 0.001, `${out.apart.toExponential(1)} apart, ${out.ms.toFixed(1)} ms for a second`);
	}
	const echo = await page.evaluate((s) => window.check.ends(s), { audioEffect: "echo", audioEffectAmount: 100 });
	check("an echo stops with its clip", echo.after === 0 && echo.last === 0, JSON.stringify(echo));
	const reverb = await page.evaluate((s) => window.check.ends(s), { revOn: true, revDecay: 1, revMix: 50 });
	check("a reverb rings on until it has faded", reverb.after > 0.001 && reverb.last === 0, JSON.stringify(reverb));
	const live = await page.evaluate(([s, seconds]) => window.check.live(s, seconds), [all, 3]);
	check("played it is what is mixed at once", live.worst < 1e-6 && live.compared > 140000, `${live.compared} samples, ${live.worst.toExponential(1)} apart`);
	check("the meter speaks while it plays", !!live.meters, JSON.stringify(live.meters));
	check("the loudness of the mix while it plays", live.loudness[0] > -40 && live.loudness[0] < 0 && live.loudness[1] > -20 && live.loudness[1] < 6 && live.loudness[2] === null, JSON.stringify(live.loudness));
	within("other settings are heard while it plays", live.heard, 0.5, 1.1);
	check("a clip that ends while it plays is silent", live.silent === 0, String(live.silent));
} catch (error) {
	check("the page answers", false, String(error?.stack ?? error).slice(0, 1500));
} finally {
	await chrome.close();
	server.close();
}
finish();
