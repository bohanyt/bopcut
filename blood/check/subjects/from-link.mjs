// The whole way of a video from a link: pasted, on the timeline as a small copy, the full one after it, parts of a long
// one, and exported. A program acts as if it fetched (server/tests/fake-ytdlp.mjs): the small copy is the film with its
// colors turned around, so the film that is written tells which one was in it.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { equal } from "../lib/checks.mjs";
import { project, scene, track } from "../lib/project.mjs";

const SITE = "https://videos.test";
const EMPTY = project("Trip", [scene("main", "Main", [], track("main", "Main", "video", [], { isMain: true }), [])]);

export const seconds = 320;

export default async function (first, check, { steps }) {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "from-link-")).replaceAll("\\", "/");
	const env = { FAKE_FILM: `${folder}/full.mp4`, FAKE_SMALL: `${folder}/small.mp4`, FAKE_GO: `${folder}/go` };
	// Two seconds of it: a browser without a graphics card writes ten seconds of computing for each.
	for (const [look, to] of [["scale=640:360", env.FAKE_FILM], ["negate,scale=160:90", env.FAKE_SMALL]]) execFileSync("ffmpeg", ["-v", "error", "-y", "-i", process.env.FILM, "-t", "2", "-vf", look, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", to]);
	const before = Object.fromEntries(Object.keys(env).map((name) => [name, process.env[name]]));
	Object.assign(process.env, env);
	try {
		await run(await first.another({ film: true, project: null }), check, steps, env);
	} finally {
		for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		fs.rmSync(folder, { recursive: true, force: true });
	}
}

/** What is in a file: its seconds, and the color in the middle of the picture at `second`, as "red" or "cyan" and so on. */
function seenIn(file, second = 1) {
	const long = Number(execFileSync("ffprobe", ["-v", "error", "-of", "csv=p=0", "-show_entries", "format=duration", file]));
	const pixel = execFileSync("ffmpeg", ["-v", "error", "-ss", String(second), "-i", file, "-frames:v", "1", "-vf", "crop=2:2,scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
	const names = { "100": "red", "010": "green", "001": "blue", "011": "cyan", "101": "pink", "110": "yellow" };
	return { long, color: names[[...pixel.subarray(0, 3)].map((one) => (one > 127 ? 1 : 0)).join("")] ?? [...pixel].join() };
}

async function run(page, check, steps, { FAKE_GO }) {
	const { tab } = page;
	const id = `from-link-${Date.now().toString(36)}`;
	const footer = () => tab.evaluate(() => document.querySelector("#export footer .line").textContent);
	const row = tab.locator(".coming", { hasText: "Trip" });
	const pastes = async (link) => {
		await tab.evaluate((link) => navigator.clipboard.writeText(link), link);
		await tab.evaluate(() => document.getElementById("surface").focus());
		await page.key("Control+v");
	};
	const opened = async (name) => {
		fs.rmSync(FAKE_GO, { force: true });
		// The window to choose a file is the browser's: without it the film is downloaded.
		await tab.evaluate(() => (window.showSaveFilePicker = undefined));
		await steps.make(name, JSON.stringify(EMPTY));
		equal(await tab.evaluate((id) => editor.openShared(id), name), true, "opened");
		await page.settle();
	};
	const planned = () => page.until(() => /^About/.test(document.querySelector("#export footer .line")?.textContent), "how large the file gets", 40000);
	/** The export window with the smallest size. */
	const exports = async () => {
		await page.press("Export", "#head");
		await planned();
		await tab.locator('#export select[aria-label="Size"]').selectOption("540");
		await planned();
	};
	/** The film that `does` begins. */
	const written = async (does) => {
		const download = tab.waitForEvent("download", { timeout: 120000 });
		await does();
		const file = await download.catch(async () => {
			throw Error(`no file. The window says "${await footer()}"`);
		});
		return file.path();
	};
	const buttons = async () => (await tab.locator("#export footer button:visible").allTextContents()).join();

	await check("a pasted link is on the timeline as a small copy, and the line at the edge says that the full one comes", async () => {
		await tab.context().grantPermissions(["clipboard-read", "clipboard-write"]);
		await tab.route(`${SITE}/**`, (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="336" height="188"/>' }));
		await opened(id);
		await pastes(`${SITE}/big`);
		await page.until(() => editor.report().clips === 1, "the clip", 20000);
		await row.waitFor({ timeout: 10000 });
		equal(await row.locator(".side").textContent(), "Full quality", "what comes");
		await page.look("small");
	});

	await check("an export waits for the full quality, can be told not to, and goes on with the window closed", async () => {
		await exports();
		await page.until(() => /Only a small copy is here yet/.test(document.querySelector("#export .looks")?.textContent), "what is worth a look", 10000);
		equal(await buttons(), "Export when full quality is in,Export anyway", "the buttons");
		await page.look("export-small");
		await page.press("Export when full quality is in", "#export");
		equal(await footer(), "The export starts once full quality is in", "what it says");
		equal(await buttons(), "Export now,Cancel", "the buttons while it waits");
		await page.look("export-waits");
		await page.press("Cancel", "#export");
		await planned();
		await page.press("Export when full quality is in", "#export");
		await page.key("Escape");
		equal(await tab.locator("#export").isVisible(), false, "the window");
		const file = await written(async () => fs.writeFileSync(FAKE_GO, ""));
		const seen = seenIn(file);
		equal(seen.color, "red", "the color at 1 s, as in the full one");
		if (Math.abs(seen.long - 2) > 0.1) throw Error(`${seen.long} s long`);
		await page.until(() => !document.querySelector(".coming"), "the line to go", 10000);
	});

	await check("the small copy can be kept: it is exported as it is, and the full one is a press away", async () => {
		await opened(`${id}-2`);
		await pastes(`${SITE}/big`);
		await page.until(() => editor.report().clips === 1, "the clip", 20000);
		await row.waitFor({ timeout: 10000 });
		await page.press("Stop: Trip.mp4", ".coming");
		equal(await row.count(), 0, "lines at the edge");
		await exports();
		await page.until(() => /Only a small copy is here yet/.test(document.querySelector("#export .looks")?.textContent), "what is worth a look", 10000);
		equal(await buttons(), "Export", "the buttons");
		equal(seenIn(await written(() => tab.locator("#export .go").click())).color, "cyan", "the color at 1 s, as in the small one");
		await page.until(() => document.querySelector("#export .ready h3")?.offsetParent, "the end of it", 20000);
		await page.key("Escape");
		await page.press("Media", "#tabs");
		await tab.locator('#bin .tile[aria-label^="Trip"]').click({ button: "right" });
		await page.press("Get full quality", "#tile-menu");
		await row.waitFor({ timeout: 10000 });
		fs.writeFileSync(FAKE_GO, "");
		await page.until(() => [...document.querySelectorAll(".coming .side")].some((one) => one.textContent === "Full quality is in"), "the full one", 20000);
		await page.look("full");
	});

	await check("of two small copies one that is stopped ends the wait, and one ask follows both", async () => {
		await opened(`${id}-two`);
		// A window to choose a file that only remembers what became of it.
		const remembers = () =>
			tab.evaluate(() => {
				window.chosen = [];
				window.showSaveFilePicker = async () => {
					const one = { isGone: false };
					window.chosen.push(one);
					return { getFile: async () => ({ size: 0 }), remove: async () => void (one.isGone = true) };
				};
			});
		await remembers();
		let now = 0;
		let most = 0;
		const isFull = (request) => request.method() === "POST" && /"do":"full"/.test(request.postData() ?? "");
		const begins = (request) => isFull(request) && (most = Math.max(most, ++now));
		const ends = (request) => isFull(request) && now--;
		tab.on("request", begins);
		tab.on("requestfinished", ends);
		tab.on("requestfailed", ends);
		const small = tab.locator("#bin .tile", { hasText: "Trip" });
		for (const [i, link] of ["big", "big?v=2"].entries()) {
			await pastes(`${SITE}/${link}`);
			await page.until((count) => editor.report().clips === count, "the clip", 20000, i + 1);
		}
		await page.until(() => document.querySelectorAll(".coming").length === 2, "both lines", 10000);
		await page.wait(4000);
		equal(most, 1, "asks at a time");
		const wait = "Export when full quality is in";
		const offered = (what) => page.until((what) => [...document.querySelectorAll("#export footer button")].filter((one) => one.offsetParent).map((one) => one.textContent).join() === what, `the buttons ${what}`, 10000, what);
		await page.press("Export", "#head");
		await planned();
		await offered(`${wait},Export anyway`);
		await page.press(wait, "#export");
		equal(await footer(), "The export starts once full quality is in", "what it says");
		await page.key("Escape");
		await tab.locator(".coming .signed").last().click();
		await page.until(() => document.querySelector("#note")?.textContent === "Full quality did not come, so nothing was exported", "that it waits no more", 10000);
		equal(await tab.evaluate(() => window.chosen.map(({ isGone }) => isGone).join()), "true", "the empty file that was chosen");
		equal(await tab.locator(".coming").count(), 1, "the line of the other one");
		// The other one still comes, and that is no help for this film.
		await page.press("Export", "#head");
		await planned();
		await offered("Export");
		await page.look("one-stopped");
		await page.key("Escape");
		await page.press("Media", "#tabs");
		equal(await small.count(), 2, "files");
		tab.off("request", begins);
		tab.off("requestfinished", ends);
		tab.off("requestfailed", ends);

		// What it waited with is taken away: it says so, and leaves no empty file.
		await opened(`${id}-none`);
		await remembers();
		await pastes(`${SITE}/big`);
		await page.until(() => editor.report().clips === 1, "the clip", 20000);
		await page.press("Export", "#head");
		await planned();
		await offered(`${wait},Export anyway`);
		await page.press(wait, "#export");
		await page.key("Escape");
		await tab.evaluate(() => document.getElementById("surface").focus());
		await page.key("Control+a");
		await page.key("Delete");
		await page.until(() => editor.report().clips === 0, "no clip", 5000);
		fs.writeFileSync(FAKE_GO, "");
		await page.until(() => document.querySelector("#note")?.textContent === "There is nothing to export yet. Put a clip on the timeline first", "why nothing is written", 20000);
		await page.until(() => window.chosen.length === 1 && window.chosen[0].isGone, "the empty file to go", 5000);
	});

	await check("two parts of a long video go on the timeline in their order, and into the film", async () => {
		await opened(`${id}-3`);
		await pastes(`${SITE}/long?t=1m`);
		await tab.locator("#links .rows input").first().waitFor({ timeout: 15000 });
		// Pasted over the timeline it goes there.
		equal(await tab.getByLabel("Put on the timeline").isChecked(), true, "where it goes");
		await page.press("Another part", "#links");
		const second = tab.locator("#links .rows > div").nth(1);
		await second.locator('[name="from"]').fill("0:10");
		await second.locator('[name="to"]').fill("0:16");
		await page.press("Fetch", "#links");
		await page.until(() => editor.report().clips === 2, "both clips", 20000);
		await page.settle();
		await exports();
		equal(await buttons(), "Export", "the buttons: a part comes as it is");
		const file = await written(() => tab.locator("#export .go").click());
		const { long, color } = seenIn(file, 3);
		if (Math.abs(long - 4) > 0.2) throw Error(`${long} s long`);
		equal(color, "red", "the color at 3 s, in the second part");
	});
}
