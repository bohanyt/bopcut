// The editor as nothing but files of a website: a person brings a video in, cuts it, adds a title and gets an MP4, and
// the page never asks a server for anything else. FILM is a video of 6 seconds (run.mjs).
import { execFileSync } from "node:child_process";
import { equal } from "../lib/checks.mjs";
import { website } from "../lib/lasting.mjs";
import { project, scene, track } from "../lib/project.mjs";

export const seconds = 240;

const EMPTY = project("Alone", [scene("s", "Main scene", [], track("m", "Main track", "video", []), [], { isMain: true })]);

export default async function (first, check) {
	const page = await first.another({ film: true });
	const { tab } = page;
	const site = await website();
	await page.open(site.address, null);
	const asked = new Set();
	tab.on("request", (request) => {
		const { protocol, origin, pathname } = new URL(request.url());
		const isFile = request.method() === "GET" && /^\/(web|files-\w+)\//.test(pathname);
		// A `blob:` address has the origin of the page, and is a file in its memory.
		if (/^https?:$/.test(protocol) && !isFile) asked.add(`${request.method()} ${origin}${pathname}`);
	});
	const clips = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements.length);

	await check("without a server a video comes in, is cut and gets a title", async () => {
		await page.openProject(EMPTY);
		await page.press("Media", "#tabs");
		const chooser = tab.waitForEvent("filechooser");
		await page.press("Import", "#bin");
		await (await chooser).setFiles(process.env.FILM);
		await tab.locator("#bin .tile", { hasText: "colors.mp4" }).first().dblclick();
		await tab.locator("#trimmer").waitFor({ timeout: 20000 });
		await page.press("Add all", "#trimmer");
		await page.until(() => editor.report().clips === 1, "the clip", 10000);
		await page.press("Text", "#tabs");
		equal(await tab.locator("#trimmer").isVisible(), false, "the window of the file, once the person goes on");
		await page.seek(2000);
		await page.key("s");
		equal(await clips(), 2, "clips after the cut");
		await page.press("Add title", "#bin");
		await page.wait();
		equal((await page.report()).clips, 3, "clips with the title");
		await page.look("alone");
	});

	await check("without a server the same file brought in again is kept once", async () => {
		await page.press("Media", "#tabs");
		const chooser = tab.waitForEvent("filechooser");
		await page.press("Import", "#bin");
		await (await chooser).setFiles(process.env.FILM);
		await page.until(() => document.querySelector("#note")?.textContent === "Already in Media, so that one is used: colors.mp4", "that it is there already", 20000);
		equal(await tab.locator("#bin .tile", { hasText: "colors" }).count(), 1, "tiles of it");
	});

	await check("without a server it is exported", async () => {
		await tab.evaluate(() => {
			window.showSaveFilePicker = undefined;
		});
		await page.press("Export", "#head");
		await page.until(() => /^About/.test(document.querySelector("#export footer .line")?.textContent), "the plan", 40000);
		await tab.locator('#export select[aria-label="Size"]').selectOption("540");
		const download = tab.waitForEvent("download", { timeout: 150000 });
		await tab.locator("#export .go").click();
		const file = await download.catch(async () => {
			throw Error(`no file. The window says "${await tab.textContent("#export footer .line")}"`);
		});
		const said = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", "-show_entries", "stream=codec_name:format=duration", await file.path()]));
		if (Math.abs(said.format.duration - 6) > 0.1) throw Error(`${said.format.duration} s long`);
		await page.wait(1500);
		await page.key("Escape");
		return said.streams.map((one) => one.codec_name).join(" and ");
	});

	await check("nothing was asked of a server", () => {
		if (asked.size) throw Error([...asked].join(", "));
	});
	await check("no errors in the tab", () => page.noErrors());
	await page.close();
	site.close();
}
