// The page of the first editor in a browser, for what only a person can do there.
//   DRIVER=<folder with playwright-core> EDITOR=<address>
import { createRequire } from "node:module";
import { resolve } from "node:path";

const { DRIVER, EDITOR = "http://127.0.0.1:3111" } = process.env;
let browser = null;

/** Opens a project as a person does. The runner has no graphics card, so the picture is drawn by the processor. */
export async function openPage(projectId) {
	const { chromium } = createRequire(resolve(DRIVER, "index.js"))("playwright-core");
	browser ??= await chromium.launch({ channel: "chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
	const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: "en-US" });
	const page = await context.newPage();
	page.setDefaultTimeout(8000);
	await context.addInitScript(() => localStorage.setItem("bopcut.setupSkipped", "1"));
	await page.goto(`${EDITOR}/editor/${projectId}`);
	await page.waitForFunction(() => window.agent?.ready?.().ready, null, { timeout: 90_000 });
	return { page, close: () => context.close() };
}
