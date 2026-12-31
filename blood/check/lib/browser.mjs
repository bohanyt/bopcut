import fs from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { EditorPage } from "./page.mjs";

const withoutGpu = !!process.env.NO_GPU;

export async function playwright() {
	const from = process.env.PLAYWRIGHT;
	if (!from) return import("playwright-core");
	return import(fs.existsSync(from) ? pathToFileURL(from).href : from);
}

/** Two seconds of a tone that swells and fades like somebody who talks, as a file. */
function microphone(path) {
	const rate = 48000;
	const wav = Buffer.alloc(44 + rate * 4);
	wav.write("RIFF", 0);
	wav.writeUInt32LE(wav.length - 8, 4);
	wav.write("WAVEfmt ", 8);
	wav.writeUInt32LE(16, 16);
	wav.writeUInt16LE(1, 20);
	wav.writeUInt16LE(1, 22);
	wav.writeUInt32LE(rate, 24);
	wav.writeUInt32LE(rate * 2, 28);
	wav.writeUInt16LE(2, 32);
	wav.writeUInt16LE(16, 34);
	wav.write("data", 36);
	wav.writeUInt32LE(wav.length - 44, 40);
	for (let i = 0; i < rate * 2; i++) wav.writeInt16LE(Math.round((6000 + 3000 * Math.sin((i / rate) * 4 * Math.PI)) * Math.sin((i / rate) * 440 * Math.PI)), 44 + i * 2);
	fs.writeFileSync(path, wav);
	return resolve(path);
}

/** What Chrome is started with. */
export function chromeArgs(pictures) {
	// Text without coloured edges, so that the same text is the same pixels wherever it is drawn.
	const args = [
		"--autoplay-policy=no-user-gesture-required",
		"--disable-lcd-text",
		// A microphone with a voice in it all the time: the browser's own only beeps, and a short take may miss that.
		"--use-fake-device-for-media-stream",
		`--use-file-for-fake-audio-capture=${microphone(`${pictures}/microphone.wav`)}`,
		"--use-fake-ui-for-media-stream",
	];
	if (!withoutGpu) args.push("--enable-unsafe-webgpu", ...(process.env.CHROME_ARGS ?? "").split(" ").filter(Boolean));
	return args;
}

/** Starts Chrome. `newPage` opens the editor in a tab of its own and waits until it has drawn. */
export async function openBrowser(address, pictures) {
	const { chromium } = await playwright();
	fs.mkdirSync(pictures, { recursive: true });
	const chrome = await chromium.launch({
		channel: "chrome",
		headless: true,
		args: chromeArgs(pictures),
	});
	const browser = {
		/**
		 * `sharpness` is the pixels per point of the screen, `project` what the page opens with, and
		 * `prepare` runs in the page before anything else. With `film` the preview draws the film; else it
		 * plays the files, as made-up ones have no bytes to read. `hand` is `[width, height]` of a screen that is
		 * touched, as on a phone or a tablet, `lang` what its browser speaks, and `light` a computer with a light theme.
		 */
		async newPage(name, { sharpness = 1, project, prepare, film = false, hand = null, lang = "en-US", light = false } = {}) {
			const context = await chrome.newContext({
				viewport: hand ? { width: hand[0], height: hand[1] } : { width: 1100, height: 720 },
				deviceScaleFactor: sharpness,
				locale: lang,
				// The looks are measured in the dark ones; the theme follows the computer.
				colorScheme: light ? "light" : "dark",
				...(hand && { hasTouch: true, isMobile: true }),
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
			// The places the checks press at are those of the plain style; the others are chosen where they are looked at.
			await tab.addInitScript(() => {
				// A page without an address of its own keeps nothing.
				if (origin !== "null" && !localStorage.getItem("editor.settings")) localStorage.setItem("editor.settings", JSON.stringify({ style: "plain", lang: navigator.language.startsWith("id") ? "id" : "en", upper: 0, bin: 0, settings: 0, given: [], taken: [] }));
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
