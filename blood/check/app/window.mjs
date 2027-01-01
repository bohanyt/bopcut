// Looks into the window of the editor (window.ps1) through the port WebView2 opens for that:
//   PLAYWRIGHT=…/index.mjs node check/app/window.mjs open|project PORT PICTURES
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

const [, , what, port, pictures] = process.argv;
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT).href);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** The page of the window, when it is there. */
async function inWindow() {
	for (let tries = 0; ; tries += 1) {
		try {
			const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 5000 });
			const page = browser.contexts().flatMap((one) => one.pages()).find((one) => /^http:\/\/127\.0\.0\.1:\d+\//.test(one.url()));
			if (page) return { browser, page };
			await browser.close();
		} catch (error) {
			if (tries > 80) throw error;
		}
		assert.ok(tries <= 80, "the window shows no page of the editor");
		await sleep(500);
	}
}

const DOES = {
	async open(page) {
		await page.waitForSelector("#new", { timeout: 30000 });
		const said = await page.evaluate(() => ({ title: document.title, lang: document.documentElement.lang, width: innerWidth, height: innerHeight, scale: devicePixelRatio, isolated: crossOriginIsolated, gpu: !!navigator.gpu, agent: navigator.userAgent }));
		console.log(JSON.stringify(said));
	},
	async project(page) {
		await page.click("#new");
		await page.click('[data-mode=""]');
		await page.waitForFunction(() => window.editor?.seat()?.online, null, { timeout: 60000 });
		console.log(`a project is open at ${new URL(page.url()).search}`);
		await page.screenshot({ path: `${pictures}/page-project.png` });
	},
};

const { browser, page } = await inWindow();
await DOES[what](page);
await browser.close();
