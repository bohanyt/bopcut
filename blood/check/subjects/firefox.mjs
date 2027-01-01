// What a person's work does in Firefox on the website (SITE): the same steps as in kept.mjs, as far as they can be
// checked there. It is no browser the editor promises to work in; web/alone/README.md says what does not.
import { equal } from "../lib/checks.mjs";
import { lastingBrowser, website } from "../lib/lasting.mjs";

export const seconds = 200;

export default async function (_, check) {
	const site = await website();
	const browser = await lastingBrowser("firefox", "firefox");
	let page = null;
	const back = async (count) => {
		await page.until(() => window.editor?.here, "the page", 30000);
		await page.until((count) => editor.report()?.clips === count, `${count} clips`, 15000, count);
	};
	await check("the editor opens", async () => {
		page = await browser.tab(site.address);
		await page.look("open");
		return page.tab.evaluate(() => `Firefox ${/Firefox\/([\d.]+)/.exec(navigator.userAgent)?.[1]}, WebGPU ${navigator.gpu ? "there" : "missing"}, shares nothing with others: ${crossOriginIsolated}`);
	});
	if (page) {
		await check("a video comes in and is cut", async () => {
			await page.press("Media", "#tabs");
			const chooser = page.tab.waitForEvent("filechooser");
			await page.press("Import", "#bin");
			await (await chooser).setFiles(process.env.FILM);
			await page.tab.locator("#bin .tile", { hasText: "colors.mp4" }).first().dblclick({ timeout: 15000 });
			await page.tab.locator("#trimmer").waitFor({ timeout: 20000 });
			await page.press("Add all", "#trimmer");
			await page.until(() => editor.report().clips === 1, "the clip", 10000);
			await page.press("Text", "#tabs");
			await page.press("Add title", "#bin");
			await page.tab.evaluate(() => editor.here.settled());
			equal(await page.tab.locator('.kept:not([data-key="where"])').count(), 0, "what the page complains of");
			await page.look("video");
		});
		await check("it is there after a reload right after an edit", async () => {
			await page.press("Add title", "#bin");
			await page.tab.reload();
			await back(3);
			equal(await page.tab.locator("#bin .tile").count(), 1, "files");
			equal(await page.tab.locator('.kept:not([data-key="where"])').count(), 0, "what the page complains of");
		});
		await check("the video can be read from what was kept", () =>
			page.tab.evaluate(async () => {
				const { media } = await import(document.querySelector('script[src$="main.js"]').src.replace("main.js", "media.js"));
				const video = Object.assign(document.createElement("video"), { muted: true, src: media.all()[0].url });
				await video.play();
				video.pause();
				return `${video.duration} s`;
			}),
		);
		await check("a second tab says where the project is open", async () => {
			const other = await browser.tab(page.tab.url());
			await other.until(() => document.querySelector('.kept[data-key="open"]'), "what it says", 10000);
			equal(await other.tab.locator('.kept[data-key="open"] .side').textContent(), "It is open in another tab. Go on there.", "what it says");
			await other.tab.close();
		});
		await check("the preview shows the film", async () => {
			const seen = await page.tab.evaluate(() => (editor.picture() ? "a picture" : [...document.querySelectorAll("#error, #status, .room")].map((one) => one.textContent.trim()).filter(Boolean).join(" | ").slice(0, 300)));
			equal(seen, "a picture", "what stands there");
		});
		await check("it is there after the browser was closed", async () => {
			const address = page.tab.url();
			await page.tab.evaluate(() => editor.here.settled());
			await browser.close();
			await browser.start();
			page = await browser.tab(address);
			await back(3);
		});
		await check("no errors in the tab", () => page.noErrors());
	}
	await browser.end();
	site.close();
}
