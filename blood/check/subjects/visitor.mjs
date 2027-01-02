// A new person on the website: an empty browser, and the folder that app/pack-web.mjs made (SITE), served by a host that
// knows nothing but files. From the first page to a video on the disk. SITE_UNDER is the same folder made for "/try/".
// FILM is a video of 6 seconds (run.mjs).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { equal, sameColor } from "../lib/checks.mjs";
import { lastingBrowser, website } from "../lib/lasting.mjs";

export const seconds = 240;

export default async function (_, check) {
	if (!process.env.SITE || !process.env.SITE_UNDER) {
		await check("the folder for a website", () => {
			throw Error("SITE and SITE_UNDER are not set: see check/run.mjs");
		});
		return;
	}
	const site = await website();
	const browser = await lastingBrowser("visitor");
	const page = await browser.blank();
	const { tab } = page;
	const film = fs.readFileSync(process.env.FILM);
	const line = () => tab.locator("#line").textContent();
	const inEditor = (clips) => page.until((clips) => window.editor?.here && editor.report()?.clips === clips, `the editor with ${clips} clips`, 30000, clips);
	/** Lets go of a file over the page, as a person with a mouse does. */
	const drop = (name, type, bytes) =>
		tab.evaluate(
			async ([name, type, data]) => {
				const dataTransfer = new DataTransfer();
				dataTransfer.items.add(new File([await (await fetch(`data:;base64,${data}`)).blob()], name, { type }));
				for (const kind of ["dragover", "drop"]) document.body.dispatchEvent(new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer }));
			},
			[name, type, bytes.toString("base64")],
		);
	const paste = async (text) => {
		await tab.evaluate((text) => navigator.clipboard.writeText(text), text);
		await page.key("Control+v");
	};
	const plays = (path) => {
		const said = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", "-show_entries", "stream=codec_name:format=duration", path]));
		if (Math.abs(said.format.duration - 6) > 0.1) throw Error(`${said.format.duration} s long`);
		const wrong = execFileSync("ffmpeg", ["-v", "error", "-i", path, "-f", "null", "-"], { stdio: ["ignore", "ignore", "pipe"] }) ?? "";
		if (String(wrong)) throw Error(String(wrong));
		return said.streams.map((one) => one.codec_name).join(" and ");
	};

	await check("the first page says what this is, asks for no tools and offers a place for a video", async () => {
		await tab.goto(site.first);
		await tab.locator("#none").waitFor();
		await tab.locator("#about").waitFor();
		equal(await tab.locator("#about").textContent(), "A video editor that runs in this browser. Your files stay on this device.", "what it says");
		equal(await tab.locator("#none span").textContent(), "Drop a video here", "where to drop");
		equal(await tab.locator("#needs").isVisible(), false, "a question for tools");
		await page.look("first");
		return `${site.asked.length} files, ${Math.round(site.asked.reduce((sum, { bytes }) => sum + bytes, 0) / 1000)} KB`;
	});
	await check("a pasted link is answered in one sentence", async () => {
		await browser.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(site.first).origin });
		await paste("https://example.com/watch?v=1");
		await page.until(() => document.querySelector("#line").textContent, "the sentence");
		equal(await line(), "Links work in the installed version.", "the sentence");
		equal(tab.url(), site.first, "the page");
	});
	await check("a file of no kind it knows says so, and nothing is kept of it", async () => {
		await drop("notes.txt", "text/plain", Buffer.from("notes"));
		await page.until(() => document.querySelector("#line").textContent.startsWith("Can't open"), "why");
		equal(await line(), "Can't open notes.txt: this kind of file is not supported", "why");
		equal(await tab.evaluate(async () => (await import(document.querySelector("#tools-style").href.replace("tools.css", "alone/ask.js"))).ask("list").then((all) => all.length)), 0, "projects");
	});
	await check("a video dropped there is on the timeline of a new project, and plays", async () => {
		const began = Date.now();
		await drop("beach.mp4", "video/mp4", film);
		await tab.waitForURL(/web\/\?here=here-/, { timeout: 15000 });
		await inEditor(1);
		const opened = Date.now() - began;
		equal(await tab.locator('.kept[data-key="where"] .label').textContent(), "Saved in this browser only", "what is said of where it is");
		equal(await tab.locator("#bin .tile").count(), 1, "files in the bin");
		sameColor(await (await page.stillAt(1, "red"))(16, 160), [254, 0, 0], "the picture at 1 s", 24);
		await page.go(0);
		await page.wait(1000);
		await page.look("dropped");
		await page.key("Space");
		await page.until(() => editor.report().playhead > 120000, "a second of playing", 15000);
		await page.key("Space");
		return `${opened} ms until it is there, ${Math.round(site.asked.reduce((sum, { bytes }) => sum + bytes, 0) / 1e5) / 10} MB fetched`;
	});
	await check("a reload has it once, not twice", async () => {
		await tab.evaluate(() => editor.here.settled());
		await tab.reload();
		await inEditor(1);
		await page.wait(1000);
		equal((await page.report()).clips, 1, "clips");
		equal(await tab.locator("#bin .tile").count(), 1, "files in the bin");
	});
	await check("a link pasted in the editor is answered in the same sentence", async () => {
		await paste("https://example.com/watch?v=1");
		await page.until(() => editor.texts().some(({ text }) => text === "Links work in the installed version."), "the sentence");
	});
	await check("it is cut with a press on the ruler and one on Split", async () => {
		await page.readZoom();
		await page.seek(2000);
		await page.press("Split", "#bar");
		await page.until(() => editor.report().clips === 2, "two clips");
	});
	await check("the export is a file in the downloads, can be played, and the page says where it is", async () => {
		// Two presses: Export, and Export in the window. Browsers without a window for a place put it into the downloads.
		await tab.evaluate(() => {
			window.picker = window.showSaveFilePicker;
			window.showSaveFilePicker = undefined;
		});
		await page.press("Export", "#head");
		await page.until(() => /^About/.test(document.querySelector("#export footer .line")?.textContent), "the plan", 40000);
		await page.look("export");
		const download = tab.waitForEvent("download", { timeout: 120000 });
		await tab.locator("#export .go").click();
		const codecs = plays(await (await download).path());
		await page.until(() => /^Done: .+\.mp4, .+, in your downloads/.test(document.querySelector("#export footer .line").textContent), "where it is", 10000);
		await page.look("exported");
		return codecs;
	});
	await check("a long film is written to the browser's own disk and not into the memory, and is a download like the others", async () => {
		const room = (from) =>
			tab.evaluate(async (from) => {
				const { large } = await import(new URL("./export-room.js", document.querySelector('script[type="module"][src]').src).href);
				large.from = from;
				const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("exports", { create: true });
				const there = [];
				for await (const [name, file] of folder.entries()) there.push([name, (await file.getFile()).size]);
				return there;
			}, from);
		// Left by a page that was closed in the middle, two days ago; it goes before the room is measured.
		await tab.evaluate(async () => {
			const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("exports", { create: true });
			const writer = await (await folder.getFileHandle(`${Date.now() - 2 * 24 * 3600e3}-old.mp4`, { create: true })).createWritable();
			await writer.write(new Uint8Array(1e6));
			await writer.close();
			const { estimate } = navigator.storage;
			window.estimated = [];
			navigator.storage.estimate = async () => {
				const names = [];
				for await (const name of folder.keys()) names.push(name);
				window.estimated.push(names.length);
				return estimate.call(navigator.storage);
			};
		});
		// Any film is a long one now.
		equal((await room(0)).length, 1, "files before");
		await page.press("Export again", "#export");
		await tab.locator('#export select[aria-label="Size"]').selectOption("540");
		await page.until(() => /^About/.test(document.querySelector("#export footer .line")?.textContent), "the plan", 40000);
		const download = tab.waitForEvent("download", { timeout: 120000 });
		await tab.locator("#export .go").click();
		const codecs = plays(await (await download).path());
		await page.until(() => /^Done: .+\.mp4, .+, in your downloads/.test(document.querySelector("#export footer .line").textContent), "where it is", 10000);
		const there = await room(150e6);
		equal(there.length === 1 && there[0][1] > 10000 && !there[0][0].includes("old"), true, `${JSON.stringify(there)}: the file on the disk`);
		equal(await tab.evaluate(() => window.estimated.includes(0)), true, "no file is left when the room is measured");
		return codecs;
	});
	await check("where the browser asks for a place, the file goes there and the page says so", async () => {
		// The window of the browser itself can't be pressed by a check: a place in the browser's own files stands for it.
		await tab.evaluate(() => (window.showSaveFilePicker = async () => (await navigator.storage.getDirectory()).getFileHandle("trip.mp4", { create: true })));
		await page.press("Export again", "#export");
		// Smaller: without a graphics card the full size takes a minute and a half.
		await tab.locator('#export select[aria-label="Size"]').selectOption("540");
		await page.until(() => /^About/.test(document.querySelector("#export footer .line")?.textContent), "the plan", 40000);
		await tab.locator("#export .go").click();
		await page.until(() => /^Done: trip\.mp4, .+, in the folder you chose/.test(document.querySelector("#export footer .line").textContent), "where it is", 120000);
		const long = await tab.evaluate(async () => {
			const folder = await navigator.storage.getDirectory();
			const video = Object.assign(document.createElement("video"), { muted: true, src: URL.createObjectURL(await (await folder.getFileHandle("trip.mp4")).getFile()) });
			await video.play();
			const { duration } = video;
			video.pause();
			await folder.removeEntry("trip.mp4");
			window.showSaveFilePicker = window.picker;
			return duration;
		});
		equal(Math.abs(long - 6) < 0.1, true, `${long} s that can be played`);
		await page.key("Escape");
	});
	await check("what only the installed version can do says so", async () => {
		await page.press("Text", "#tabs");
		await page.press("Add captions", "#bin");
		await page.until(() => editor.texts().some(({ text }) => text === "Captions from speech work in the installed version."), "the sentence");
		for (const name of ["Sounds", "Shapes", "Effects", "Scenes", "3D", "Media"]) {
			await page.press(name, "#tabs");
			await page.wait(400);
		}
	});
	await check("the first page has the project now with its picture, and says where it is", async () => {
		// The picture is drawn when nobody has touched the page for ten seconds.
		const began = Date.now();
		while ((await tab.evaluate(() => editor.here.picture.has())) === null) {
			if (Date.now() - began > 40000) throw Error("no picture was made");
			await page.wait(500);
		}
		await tab.goto(site.first);
		await tab.locator("li a").waitFor();
		equal((await tab.locator("#where").textContent()).startsWith("Your projects are only in this browser, on this device."), true, "where they are");
		await page.until(() => document.querySelector("li img")?.naturalWidth > 0, "its picture");
		await page.look("list");
		await tab.locator("li a").click();
		await inEditor(2);
	});
	await check("a project file dropped on the first page opens too", async () => {
		const download = tab.waitForEvent("download");
		await tab.evaluate(() => editor.here.saveFile());
		const file = fs.readFileSync(await (await download).path());
		await tab.goto(site.first);
		await tab.locator("li a").waitFor();
		await drop("trip.bopcut", "", file);
		await tab.waitForURL(/web\/\?here=here-/, { timeout: 15000 });
		await inEditor(2);
		sameColor(await (await page.stillAt(3, "green"))(16, 160), [0, 255, 0], "the picture at 3 s", 24);
		await tab.goto(site.first);
		await tab.locator("li a").nth(1).waitFor();
		equal(await tab.locator("li").count(), 2, "projects");
	});
	await check("what is dropped beside a project file waits in its bin, and a second project file is named", async () => {
		const download = tab.waitForEvent("download");
		await tab.locator("li a").first().click();
		await inEditor(2);
		await tab.evaluate(() => editor.here.saveFile());
		const file = fs.readFileSync(await (await download).path()).toString("base64");
		await tab.goto(site.first);
		await tab.locator("li a").first().waitFor();
		await tab.evaluate(async (data) => {
			const whole = await (await fetch(`data:;base64,${data}`)).blob();
			const dataTransfer = new DataTransfer();
			const dot = new OffscreenCanvas(64, 64);
			dot.getContext("2d").fillRect(0, 0, 64, 64);
			dataTransfer.items.add(new File([await dot.convertToBlob()], "dot.png", { type: "image/png" }));
			dataTransfer.items.add(new File([whole], "trip.bopcut"));
			dataTransfer.items.add(new File([whole], "again.bopcut"));
			document.body.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
		}, file);
		await tab.waitForURL(/web\/\?here=here-/, { timeout: 15000 });
		await inEditor(2);
		await page.until(() => [...document.querySelectorAll("#bin .tile")].some((tile) => tile.textContent.includes("dot.png")), "the picture in the bin", 10000);
		await page.until(() => /again\.bopcut/.test(document.querySelector("#note")?.textContent), "a word about the second one", 5000);
	});
	await check("New project is an empty one", async () => {
		// Who presses it before the page is ready gets a new one too, and not the one of last time.
		equal(/id="new" href="web\/\?lang=/.test(await (await fetch(site.first)).text()), true, "the button leads to a new project from the start");
		await tab.goto(site.first);
		await tab.locator("#new").click();
		await inEditor(0);
		equal((await tab.evaluate(() => editor.here.list())).length, 3, "projects before anything is done in it");
	});
	await check("fonts come in under the name they have, and are there after a reload", async () => {
		const folder = "/usr/share/fonts";
		const found = fs.readdirSync(folder, { recursive: true }).find((name) => /LiberationSans-BoldItalic\.ttf$/.test(name));
		if (!found) throw Error(`no font to try in ${folder}`);
		const faces = () => tab.evaluate(() => [...document.fonts].filter(({ family }) => /Liberation Sans|poster/.test(family)).map(({ family, weight, style }) => `${family.replaceAll('"', "")} ${weight} ${style}`).sort().join());
		await page.press("Media", "#tabs");
		const chooser = tab.waitForEvent("filechooser");
		await page.press("Import", "#bin");
		await (await chooser).setFiles([
			{ name: "bold.ttf", mimeType: "font/ttf", buffer: fs.readFileSync(`${folder}/${found}`) },
			{ name: "poster.woff2", mimeType: "font/woff2", buffer: fs.readFileSync(new URL("../../web/fonts/anton-400-latin.woff2", import.meta.url)) },
			{ name: "bad.ttf", mimeType: "font/ttf", buffer: Buffer.from("this is no font at all") },
		]);
		await page.until(() => editor.texts().some(({ text }) => text === "2 of 3 files added. 1 could not be opened. bad.ttf: it is no font"), "why the third did not come");
		equal(await tab.locator("#bin .tile .letters").count(), 2, "fonts in the bin");
		// The name of a .woff2 can't be read here: it is that of the file.
		equal(await faces(), "Liberation Sans 700 italic,poster 400 normal", "the fonts of the page");
		await page.press("Text", "#tabs");
		await page.press("Add title", "#bin");
		await page.press("Media", "#tabs");
		await tab.locator('#bin .tile[aria-label^="poster.woff2"]').dblclick();
		await page.until(() => editor.projectText().includes('"fontFamily":"poster"'), "the font on the title");
		await page.look("fonts");
		await tab.evaluate(() => editor.here.settled());
		await tab.reload();
		await inEditor(1);
		equal(await faces(), "Liberation Sans 700 italic,poster 400 normal", "the fonts after a reload");
	});
	await check("the first page looks right in both languages, wide and narrow", async () => {
		for (const lang of ["en", "id"]) {
			await tab.evaluate((lang) => localStorage.setItem("editor.settings", JSON.stringify({ lang })), lang);
			for (const width of [1100, 400]) {
				await tab.setViewportSize({ width, height: 720 });
				await tab.goto(site.first);
				await tab.locator("li a").nth(1).waitFor();
				await tab.locator("#where").waitFor();
				await page.look(`list-${lang}-${width}`);
				equal(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "the page is as wide as the window");
				await tab.evaluate(() => {
					document.querySelector("ul").replaceChildren();
					document.getElementById("none").hidden = false;
				});
				await page.look(`first-${lang}-${width}`);
			}
		}
		await tab.setViewportSize({ width: 1100, height: 720 });
	});
	await check("the host sends what the page needs, and keeps only files whose address changes", async () => {
		await tab.goto(site.address);
		equal(await tab.evaluate(() => crossOriginIsolated), true, "whether the page may use several threads");
		const about = async (path) => {
			const { status, headers } = await fetch(new URL(path, site.first), { redirect: "manual" });
			return [status, headers.get("cache-control")].join(" ");
		};
		equal(await about(""), "200 no-cache", "the first page");
		equal(await about("web/"), "200 no-cache", "the editor");
		equal(await about("web/index.html"), "308 no-cache", "its other address");
		const script = await tab.evaluate(() => document.querySelector('script[src$="main.js"]').src);
		equal(await about(script), "200 public, max-age=31536000, immutable", "a script");
		equal(await about("tools"), "404 no-cache", "what is not there");
		equal(await about("notices/"), "200 no-cache", "the licences");
	});
	await check("nothing was asked that is not there, and nothing was sent", async () => {
		// The one of the check before this.
		const wrong = site.asked.filter(({ status, method, pathname }) => (status >= 400 && pathname !== "/tools") || method !== "GET");
		equal([...new Set(wrong.map(({ status, method, pathname }) => `${status} ${method} ${pathname}`))].join(", "), "", "what went wrong");
	});
	await check("no errors in the tab", () => page.noErrors());
	site.close();

	await check("the same folder works under a path", async () => {
		const deeper = await website({ folder: process.env.SITE_UNDER, under: "try/" });
		try {
			await tab.goto(deeper.first);
			// The part of the page that keeps the projects comes after the rest, and with it the place to drop something.
			await tab.locator("#about").waitFor();
			await drop("beach.mp4", "video/mp4", film);
			await tab.waitForURL(/\/try\/web\/\?here=here-/, { timeout: 15000 });
			await inEditor(1);
			equal(await tab.evaluate(() => crossOriginIsolated), true, "whether the page may use several threads");
			equal(deeper.asked.filter(({ status }) => status >= 400).map(({ pathname }) => pathname).join(), "", "what was not there");
		} finally {
			deeper.close();
		}
	});
	await browser.end();
}
