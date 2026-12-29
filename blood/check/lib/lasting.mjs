// The page as files of a website, in a browser that remembers: what a page keeps is there when the browser is started
// again. The browsers of lib/browser.mjs forget everything with each context.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromeArgs, playwright } from "./browser.mjs";
import { EditorPage } from "./page.mjs";
import { serve } from "./server.mjs";
import { serveSite } from "./site.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

/** What a subject opened. One that breaks off closes nothing, and the next one needs the port. */
let left = [];

/** Ends what the subject before left open. */
export async function clear() {
	const ends = left;
	left = [];
	for (const end of ends) await end();
}

/**
 * The page as files of a website: the folder SITE that app/pack-web.mjs made, or without it the files as they lie here.
 * `address` is the editor, `first` the first page, and `asked` every request, `{ status, method, pathname, bytes }`. The port
 * is the one after the page's.
 */
export async function website({ folder = process.env.SITE, under = "" } = {}) {
	const port = Number(process.env.PORT ?? 3118) + 1;
	const asked = [];
	const { address, close } = folder ? await serveSite(folder, port, (one) => asked.push(one)) : await serve(path.join(here, "../.."), port);
	left.push(close);
	return { first: `${address}${under}`, address: `${address}${under}web/`, asked, close };
}

/** Pictures go to `pictures/<name>-…`. `kind`: "chrome", or "firefox". */
export async function lastingBrowser(name, kind = "chrome") {
	const { chromium, firefox } = await playwright();
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lasting-"));
	const pictures = path.join(here, "../pictures");
	fs.mkdirSync(pictures, { recursive: true });
	let context = null;
	const browser = {
		async start() {
			const viewport = { width: 1100, height: 720 };
			context = kind === "firefox" ? await firefox.launchPersistentContext(folder, { headless: true, viewport }) : await chromium.launchPersistentContext(folder, { channel: "chrome", headless: true, args: chromeArgs(pictures), viewport });
		},
		/** An empty tab. */
		async blank() {
			const [eye, tab] = [await context.newPage(), await context.newPage()];
			return new EditorPage(tab, eye, `${pictures}/${name}`);
		},
		/** A tab with the editor at this address, without a project of its own. Not `isKept`: it takes the site for a server, and keeps nothing. */
		async tab(address, isKept = true) {
			const page = await browser.blank();
			const { tab } = page;
			if (!isKept)
				await tab.route(address, async (route) => {
					const response = await route.fetch();
					await route.fulfill({ response, headers: { ...response.headers(), "server-timing": "editor" } });
				});
			await page.open(address, null);
			if (isKept) await page.until(() => editor.here, "what keeps the projects");
			return page;
		},
		context: () => context,
		close: () => context.close(),
		/** The browser is gone from one moment to the next, as with a computer that loses its power. */
		async kill() {
			const gone = new Promise((done) => context.once("close", done));
			execFileSync("pkill", ["-9", "-f", folder]);
			await gone;
		},
		async end() {
			await context.close().catch(() => {});
			fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
		},
	};
	await browser.start();
	left.push(browser.end);
	return browser;
}
