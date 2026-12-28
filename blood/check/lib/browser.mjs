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
	// Text without coloured edges, so that the same text is the same pixels wherever it is drawn.
	const args = ["--autoplay-policy=no-user-gesture-required", "--disable-lcd-text"];
	if (!withoutGpu) args.push("--enable-unsafe-webgpu");
	const chrome = await chromium.launch({
		channel: "chrome",
		headless: true,
		args,
	});
	const browser = {
		/**
		 * `sharpness` is the pixels per point of the screen, `project` what the page opens with, and
		 * `prepare` runs in the page before anything else. `chrome` is who lays out the toolbar, menus
		 * and dialogs: "page", or the toolkit.
		 */
		async newPage(
			name,
			{ sharpness = 1, project, prepare, chrome: way = process.env.CHROME_WAY } = {},
		) {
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
			if (prepare) await tab.addInitScript(prepare);
			const page = new EditorPage(tab, eye, `${pictures}/${name}`);
			page.another = (options) => browser.newPage(name, options);
			await page.open(way ? `${address}?chrome=${way}` : address, project);
			return page;
		},
		close: () => chrome.close(),
	};
	return browser;
}
