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
	const args = [
		"--autoplay-policy=no-user-gesture-required",
		"--disable-lcd-text",
		// A microphone that beeps every second.
		"--use-fake-device-for-media-stream",
		"--use-fake-ui-for-media-stream",
	];
	if (!withoutGpu) args.push("--enable-unsafe-webgpu", ...(process.env.CHROME_ARGS ?? "").split(" ").filter(Boolean));
	const chrome = await chromium.launch({
		channel: "chrome",
		headless: true,
		args,
	});
	const browser = {
		/**
		 * `sharpness` is the pixels per point of the screen, `project` what the page opens with, and
		 * `prepare` runs in the page before anything else. With `film` the preview draws the film; else it
		 * plays the files, as made-up ones have no bytes to read.
		 */
		async newPage(name, { sharpness = 1, project, prepare, film = false } = {}) {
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
			if (!film)
				await tab.addInitScript(() => {
					window.plainPreview = true;
				});
			if (prepare) await tab.addInitScript(prepare);
			const page = new EditorPage(tab, eye, `${pictures}/${name}`);
			page.another = (options) => browser.newPage(name, options);
			await page.open(address, project);
			return page;
		},
		close: () => chrome.close(),
	};
	return browser;
}
