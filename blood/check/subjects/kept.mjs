// Without a server the browser keeps the person's work (web/alone): after a reload, after the browser was closed, after
// it was killed in the middle of a save, and with a full disk. FILM is a video of 6 seconds (run.mjs).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { equal, sameColor } from "../lib/checks.mjs";
import { lastingBrowser, website } from "../lib/lasting.mjs";
import { big } from "../lib/project.mjs";

export const seconds = 450;

export default async function (_, check) {
	const site = await website();
	const browser = await lastingBrowser("kept");
	let page = await browser.tab(site.address);
	const clips = () => page.tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements.length);
	const title = () => page.tab.evaluate(() => JSON.parse(editor.projectText()).metadata.name);
	const settled = () => page.tab.evaluate(() => editor.here.settled());
	const cards = () => page.tab.evaluate(() => [...document.querySelectorAll('.kept:not([data-key="where"])')].map((card) => `${card.querySelector(".label").textContent}: ${card.querySelector(".side").textContent}`).join(" | "));
	// (The card about where the work is has its own checks: kept-list.mjs.)
	/** The page is there again, with its project. */
	const back = async (count) => {
		await page.until(() => window.editor?.here, "the page", 20000);
		await page.until((count) => editor.report()?.clips === count, `${count} clips`, 10000, count);
	};
	/** The editor shows the video, whose first two seconds are red and the next ones green. */
	const shows = async (name) => {
		sameColor(await (await page.stillAt(1, `${name}-red`))(16, 160), [254, 0, 0], "the picture at 1 s", 24);
		sameColor(await (await page.stillAt(3, `${name}-green`))(16, 160), [0, 255, 0], "the picture at 3 s", 24);
	};
	const plays = async () => {
		await page.go(0);
		await page.tab.evaluate(() => editor.send({ kind: "press", part: "player", key: "play" }));
		await page.until(() => editor.report().playhead > 120000, "a second of playing", 15000);
		await page.tab.evaluate(() => editor.send({ kind: "pause" }));
	};
	const exports = async () => {
		await page.tab.evaluate(() => (window.showSaveFilePicker = undefined));
		await page.press("Export", "#head");
		await page.until(() => /^About/.test(document.querySelector("#export footer .line")?.textContent), "the plan", 40000);
		await page.tab.locator('#export select[aria-label="Size"]').selectOption("540");
		const download = page.tab.waitForEvent("download", { timeout: 120000 });
		await page.tab.locator("#export .go").click();
		const said = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json", "-show_entries", "stream=codec_name:format=duration", await (await download).path()]));
		if (Math.abs(said.format.duration - 6) > 0.1) throw Error(`${said.format.duration} s long`);
		await page.wait(1000);
		await page.key("Escape");
	};
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "others-"));
	/** The same film, as another file. */
	const other = (name) => {
		const at = path.join(folder, name);
		execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-i", process.env.FILM, "-c", "copy", "-metadata", `comment=${name}`, at]);
		return at;
	};
	const bring = async (file = process.env.FILM) => {
		await page.press("Media", "#tabs");
		const chooser = page.tab.waitForEvent("filechooser");
		await page.press("Import", "#bin");
		await (await chooser).setFiles(file);
	};

	await check("a video comes in and is cut, and the address names the project", async () => {
		await bring();
		await page.tab.locator("#bin .tile", { hasText: "colors.mp4" }).first().dblclick();
		await page.tab.locator("#trimmer").waitFor({ timeout: 20000 });
		await page.press("Add all", "#trimmer");
		await page.until(() => editor.report().clips === 1, "the clip", 10000);
		await page.press("Text", "#tabs");
		await page.seek(2000);
		await page.key("s");
		equal(await clips(), 2, "clips after the cut");
		await settled();
		equal(/\?here=here-[0-9a-f-]{13}$/.test(page.tab.url()), true, `the address ${page.tab.url()} names it`);
		equal(await cards(), "", "what the page complains of");
	});
	await check("a reload right after an edit has the edit too, and the video plays and is shown", async () => {
		await page.press("Add title", "#bin");
		await page.tab.reload();
		await back(3);
		equal(await clips(), 2, "clips on the main track");
		equal(await cards(), "", "what the page complains of");
		await page.look("reloaded");
		await shows("reloaded");
		await plays();
	});
	await check("after the browser was closed it is there again, and is exported", async () => {
		await settled();
		await browser.close();
		await browser.start();
		page = await browser.tab(site.address);
		await back(3);
		await shows("closed");
		await exports();
	});
	await check("a file the browser lost is asked for, and one that is as long but another file is asked about first", async () => {
		await page.tab.evaluate(async () => {
			const id = new URLSearchParams(location.search).get("here");
			const folder = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("projects")).getDirectoryHandle(id);
			const files = await folder.getDirectoryHandle("files");
			for (const name of await Array.fromAsync(files.keys())) await files.removeEntry(name);
		});
		await page.tab.reload();
		await back(3);
		const card = page.tab.locator('.kept[data-key="gone"]');
		await card.locator(".buttons button").first().click();
		const window = page.tab.locator("#again");
		await window.waitFor();
		const chooser = page.tab.waitForEvent("filechooser");
		await window.locator("button", { hasText: "Choose file" }).click();
		await (await chooser).setFiles(other("other.mp4"));
		await window.locator("li").waitFor();
		equal(`${await window.locator("h2").textContent()} ${await window.locator(".differs").textContent()}`, "Is this colors.mp4? As long, but not the very same file", "what it asks");
		await page.look("another");
		await window.locator("li .use").click();
		await card.waitFor({ state: "detached" });
		await shows("another");
		await settled();
	});
	await check("two tabs do not write one project: the second says where it is open, and begins an empty one", async () => {
		const one = page;
		const address = page.tab.url();
		const other = await browser.tab(address);
		page = other;
		await page.until(() => document.querySelector('.kept:not([data-key="where"])'), "what the second tab says");
		equal(await cards(), "Can't open the project: It is open in another tab. Go on there.", "what it says");
		equal((await page.report()).clips, 0, "clips in the second tab");
		await page.look("second-tab");
		await page.press("Text", "#tabs");
		await page.press("Add title", "#bin");
		await settled();
		equal(page.tab.url() === address, false, "the second tab has a project of its own");
		await page.tab.close();
		page = one;
		await page.tab.bringToFront();
		await page.tab.reload();
		await back(3);
	});
	await check("a save that was cut off gives way to the one before it, and that is said", async () => {
		await settled();
		await page.tab.evaluate(async () => {
			const id = new URLSearchParams(location.search).get("here");
			const folder = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("projects")).getDirectoryHandle(id);
			let last = 0;
			for await (const name of folder.keys()) last = Math.max(last, Number(/^save-(\d+)$/.exec(name)?.[1] ?? 0));
			const text = await (await (await folder.getFileHandle(`save-${last}`)).getFile()).text();
			const half = await (await folder.getFileHandle(`save-${last + 1}`, { create: true })).createWritable();
			await half.write(text.slice(0, text.length / 2));
			await half.close();
		});
		await page.tab.reload();
		await back(3);
		await page.until(() => editor.texts().some(({ text }) => text.startsWith("The last save was cut off")), "the sentence");
	});
	await check("a full browser says so, keeps what it had, and takes the rest when there is room again", async () => {
		const quota = await browser.context().newCDPSession(page.tab);
		const { origin } = new URL(site.address);
		await quota.send("Storage.overrideQuotaForOrigin", { origin, quotaSize: 1000 });
		await page.press("Text", "#tabs");
		await page.press("Add title", "#bin");
		await settled();
		equal(await cards(), "Not saved: This browser has no room left. When you close this tab, your work is gone.", "what it says of the project");
		await page.look("full");
		await bring();
		await page.until(() => document.querySelectorAll("#bin .tile").length === 2, "the second file in the bin", 10000);
		await quota.send("Storage.overrideQuotaForOrigin", { origin });
		await page.press("Try again", ".kept");
		await settled();
		equal(await cards(), "", "what it complains of with room");
		await quota.send("Storage.overrideQuotaForOrigin", { origin, quotaSize: 1000 });
		await bring(other("third.mp4"));
		await page.until(() => document.querySelector('.kept:not([data-key="where"])'), "what it says of a file", 10000);
		await settled();
		await quota.send("Storage.overrideQuotaForOrigin", { origin });
		await page.press("Try again", ".kept");
		await settled();
		equal(await cards(), "", "what it complains of at the end");
		await page.tab.reload();
		await back(4);
		equal(await page.tab.locator("#bin .tile").count(), 3, "files in the bin");
		equal(await cards(), "", "what it complains of after the reload");
	});
	await check("no errors in the tab", () => page.noErrors());

	await check("the browser is killed while it saves a long project: a whole one is there, and nothing that was answered is lost", async () => {
		const told = [];
		for (const after of [300, 700, 1300]) {
			let answered = -1;
			await page.tab.exposeFunction("answered", (i) => void (answered = i)).catch(() => {});
			await page.tab.evaluate(async (text) => {
				await editor.openProject(text);
				(async () => {
					for (let i = 0; ; i++) {
						editor.host().run("Rename", [{ do: "setName", name: `Trip ${i}`, auto: false }], "forced");
						await editor.here.save();
						await answered(i);
					}
				})();
			}, JSON.stringify(big(3000)));
			await page.wait(after);
			while (answered < 0) await page.wait(50);
			const address = page.tab.url();
			const last = answered;
			await browser.kill();
			await browser.start();
			page = await browser.tab(address);
			await back(3000);
			const got = Number(/^Trip (\d+)$/.exec(await title())?.[1] ?? -1);
			if (got < last) throw Error(`it has the name ${got}, and ${last} was saved`);
			told.push(`${last} answered, ${got} there`);
		}
		return told.join("; ");
	});
	await check("a browser that keeps nothing says so before anything is lost", async () => {
		await browser.context().route("**/alone/worker.js", async (route) => {
			const answer = await route.fetch();
			await route.fulfill({ response: answer, body: `navigator.storage.getDirectory = () => Promise.reject(new DOMException("", "SecurityError"));\n${await answer.text()}` });
		});
		const one = page;
		page = await browser.tab(`${site.address}?lang=en`);
		equal(await cards(), "", "what it says before anything is there to lose");
		await page.press("Text", "#tabs");
		await page.press("Add title", "#bin");
		await settled();
		equal(await cards(), "Not saved: This browser keeps nothing here, as in a private window. When you close this tab, your work is gone.", "what it says");
		await page.look("refused");
		const asked = new Promise((done) => page.tab.once("dialog", (dialog) => (dialog.accept(), done(dialog.type()))));
		const gone = page.tab.waitForEvent("close", { timeout: 20000 });
		await page.tab.close({ runBeforeUnload: true });
		page = one;
		equal(await asked, "beforeunload", "what the browser asks when the tab is closed");
		// It goes a moment after the answer. Until then it counts as one of the browser's tabs, and what is asked of all of
		// them fails with "browser has been closed".
		await gone;
		await browser.context().unroute("**/alone/worker.js");
	});

	await check("saving makes neither editing nor playing slower", async () => {
		/** Renames a clip ten times a second, as a person who does not stop, and looks how long a frame takes. */
		const work = async ([isPlaying, seconds]) => {
			if (isPlaying) editor.send({ kind: "press", part: "player", key: "play" });
			const gaps = [];
			let last = await new Promise(requestAnimationFrame);
			const end = last + seconds * 1000;
			let next = last;
			for (let i = 0; last < end; ) {
				if (last >= next) {
					next += 100;
					editor.host().run("Rename", [{ do: "setName", name: `Trip ${i++}`, auto: false }], "forced");
				}
				const now = await new Promise(requestAnimationFrame);
				gaps.push(now - last);
				last = now;
			}
			if (isPlaying) editor.send({ kind: "pause" });
			return gaps;
		};
		/** The average, and what one in twenty is longer than. The average tells more: a frame is a whole number of the screen's ticks. */
		const about = (gaps) => {
			const sorted = [...gaps].sort((a, b) => a - b);
			return [gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length, sorted[Math.floor((sorted.length - 1) * 0.95)], sorted.at(-1)].map((ms) => Math.round(ms * 10) / 10);
		};
		const text = JSON.stringify(big(3000));
		// The same page that keeps nothing, in the same browser. They take turns, so that a slow moment of the computer meets both.
		const plain = await browser.tab(site.address, false);
		equal(await plain.tab.evaluate(() => !!editor.here), false, "whether the page of a server keeps anything here");
		const both = { without: plain, with: page };
		const all = { without: { editing: [], playing: [] }, with: { editing: [], playing: [] } };
		/** What the processor did in the page for it, in milliseconds: of the clock a busy computer takes as much as it likes. */
		const spent = { without: { editing: 0, playing: 0 }, with: { editing: 0, playing: 0 } };
		const measured = async (which, how, given) => {
			const [ms, gaps] = await both[which].worked(() => both[which].tab.evaluate(work, given));
			spent[which][how] += ms;
			all[which][how].push(...gaps);
		};
		for (const one of Object.values(both)) {
			await one.tab.bringToFront();
			await one.tab.evaluate((text) => editor.openProject(text), text);
			await one.wait(1500);
		}
		for (const turn of [["without", "with"], ["with", "without"]])
			for (const which of turn) {
				const { tab } = both[which];
				await tab.bringToFront();
				await measured(which, "editing", [false, 4]);
				await measured(which, "playing", [true, 6]);
			}
		await plain.tab.close();
		await page.tab.bringToFront();
		const [before, after] = [all.without, all.with].map(({ editing, playing }) => ({ editing: about(editing), playing: about(playing) }));
		const each = (which, how) => Math.round((spent[which][how] / all[which][how].length) * 10) / 10;
		await settled();
		const { read, saves } = await page.tab.evaluate(() => editor.here.cost);
		const big300 = page.tab.evaluate(async () => {
			const piece = new Uint8Array(30 << 20).fill(3);
			const file = new File(Array(10).fill(piece), "large.wav", { type: "audio/wav" });
			const began = performance.now();
			editor.here.took({ id: crypto.randomUUID(), name: file.name, what: "sound", seconds: 1 }, file);
			await editor.here.settled();
			return Math.round(performance.now() - began);
		});
		const copying = about(await page.tab.evaluate(work, [false, 3]));
		const said = `Average / 95% / worst ms between frames. Editing: ${before.editing.join(" / ")} without, ${after.editing.join(" / ")} with. Playing: ${before.playing.join(" / ")} without, ${after.playing.join(" / ")} with. While 300 MB are copied in ${await big300} ms: ${copying.join(" / ")}. ${saves} saves, ${read.toFixed(1)} ms each`;
		console.log(`        ${said}`);
		for (const how of ["editing", "playing"])
			for (const [name, was, is, most] of [["what a picture costs", each("without", how), each("with", how), each("without", how) * 1.2 + 2], ["95%", before[how][1], after[how][1], before[how][1] * 1.25 + 17]])
				if (is > most) throw Error(`${how}, ${name}: ${is} ms, and ${was} without`);
	});

	await browser.end();
	fs.rmSync(folder, { recursive: true, force: true });
	site.close();
}
