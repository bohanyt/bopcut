import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { EditorPage } from "./page.mjs";

const withoutGpu = !!process.env.NO_GPU;

async function playwright() {
	const from = process.env.PLAYWRIGHT;
	if (!from) return import("playwright-core");
	return import(fs.existsSync(from) ? pathToFileURL(from).href : from);
}

/** Starts Chrome. `newPage` opens the editor in a tab of its own and waits until it has drawn. */
export async function openBrowser(address, pictures) {
	const { chromium } = await playwright();
	fs.mkdirSync(pictures, { recursive: true });
	const args = ["--autoplay-policy=no-user-gesture-required"];
	if (!withoutGpu) args.push("--enable-unsafe-webgpu");
	const chrome = await chromium.launch({
		channel: "chrome",
		headless: true,
		args,
	});
	const browser = {
		/** `sharpness` is the pixels per point of the screen. */
		async newPage(name, sharpness = 1) {
			const context = await chrome.newContext({
				viewport: { width: 1100, height: 720 },
				deviceScaleFactor: sharpness,
			});
			const eye = await context.newPage();
			const tab = await context.newPage();
			if (withoutGpu)
				await tab.addInitScript(() =>
					Object.defineProperty(navigator, "gpu", { value: undefined }),
				);
			const page = new EditorPage(tab, eye, `${pictures}/${name}`);
			page.another = (sharpness) => browser.newPage(name, sharpness);
			await page.open(address);
			return page;
		},
		close: () => chrome.close(),
	};
	return browser;
}
