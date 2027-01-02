// A video that was cut already, divided into its shots by hand: from the menu of its clip, with the cuts to look through
// first. The film is the one that the scene changes are checked with: a camera that swings, a flash, a lamp, somebody who
// runs through, a tremble and a slow change are in it, and four cuts.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { equal } from "../lib/checks.mjs";
import { FILM, MENUS, SIDE } from "../lib/page.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { frameOf, FPS, H, scenes, W } from "../measure/films.mjs";

export const seconds = 120;

const EMPTY = project("Shots", [scene("s", "Main scene", [], track("m", "Video", "video", []), [], { isMain: true })]);
/** Up to after the slow change. */
const COUNT = 330;
const TICKS = 120000 / FPS;
const CUTS = scenes.cuts.filter((at) => at < COUNT).map((at) => at * TICKS);

async function filmed() {
	const to = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "shots-")), "trip.mp4");
	const maker = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "gray", "-s", `${W / 2}x${H / 2}`, "-r", String(FPS), "-i", "-", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-g", "60", "-bf", "2", to], { stdio: ["pipe", "inherit", "inherit"] });
	const over = new Promise((done) => maker.on("exit", done));
	for (let i = 0; i < COUNT; i++) if (!maker.stdin.write(frameOf(scenes, i, 0.5).data)) await new Promise((next) => maker.stdin.once("drain", next));
	maker.stdin.end();
	await over;
	return fs.readFileSync(to);
}

export default async function (first, check) {
	const page = await first.another({ project: EMPTY });
	const { tab } = page;
	const note = () => tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
	const settles = async (passes, what, tries = 300) => {
		for (let i = 0; i < tries; i++) {
			if (await passes()) return;
			await page.wait(100);
		}
		throw Error(`${what}. The page says "${await note()}", the card "${await tab.evaluate(() => document.querySelector("#shots")?.innerText ?? "")}"`);
	};
	const main = () => tab.evaluate(() => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements.map(({ startTime, trimStart }) => [startTime, trimStart]).sort((a, b) => a[0] - b[0]));
	const rows = () => tab.locator("#shots li").count();
	const card = tab.locator("#shots");
	const openIt = async () => {
		const { x, y, width, height } = await page.clip("trip.mp4");
		await page.openMenu(x + width / 2, y + height / 2);
		await page.press("Split into shots…", MENUS);
	};
	const bytes = await filmed();
	await tab.evaluate(
		([x, y, bytes]) => {
			const dataTransfer = new DataTransfer();
			dataTransfer.items.add(new File([Uint8Array.from(bytes)], "trip.mp4", { type: "video/mp4" }));
			const where = { clientX: x, clientY: y, bubbles: true, cancelable: true, dataTransfer };
			for (const kind of ["dragover", "drop"]) document.getElementById("surface").dispatchEvent(new DragEvent(kind, where));
		},
		[SIDE + 80, FILM, [...bytes]],
	);
	await settles(async () => (await page.report()).clips === 1, "the clip");
	await page.settle();

	await check("it can be stopped while it looks, and nothing is cut", async () => {
		await openIt();
		await card.waitFor({ state: "visible", timeout: 5000 });
		const said = await card.locator("p").innerText();
		await card.getByRole("button", { name: "Cancel", exact: true }).click();
		await settles(async () => !(await card.isVisible()), "the card stays");
		equal((await main()).length, 1, "clips");
		return said;
	});

	await check("each cut is found on its picture and marked on the clip, and nothing else is", async () => {
		await openIt();
		await settles(async () => (await rows()) > 0, "no cuts");
		equal(await card.locator("p").innerText(), `${CUTS.length} cuts found`, "the line");
		equal(await card.locator("li .time").allInnerTexts().then((all) => all.join()), CUTS.map((at) => `0:${(at / 120000).toFixed(2).padStart(5, "0")}`).join(), "the list");
		equal((await main()).length, 1, "clips before the press");
		await page.look("found");
	});

	await check("a cut can be looked at, and one that is taken out stays whole; one undo takes all back", async () => {
		await card.getByRole("button", { name: /^Show/ }).nth(1).click();
		await settles(async () => (await page.report()).playhead === CUTS[1], "the playhead");
		await card.locator("li input").nth(2).uncheck();
		await page.look("one-out");
		await card.getByRole("button", { name: `Split into ${CUTS.length} clips`, exact: true }).click();
		await settles(async () => (await main()).length === CUTS.length, "the clips");
		const kept = [0, ...CUTS.filter((_, i) => i !== 2)];
		equal(JSON.stringify(await main()), JSON.stringify(kept.map((at) => [at, at])), "where the clips are, and where in the file");
		equal(await card.isVisible(), false, "the card after it");
		equal((await page.report()).selected, CUTS.length, "all of them are selected");
		await page.look("divided");
		await tab.evaluate(() => document.getElementById("surface").focus());
		await page.key("Control+z");
		await settles(async () => (await main()).length === 1, "undo");
		await page.key("Control+Shift+z");
		await settles(async () => (await main()).length === CUTS.length, "redo");
		await page.key("Control+z");
		await settles(async () => (await main()).length === 1, "undo again");
	});

	await check("the card goes with its clip when that is deleted", async () => {
		await openIt();
		await settles(async () => (await rows()) === CUTS.length, "no cuts");
		await tab.evaluate(() => document.getElementById("surface").focus());
		await page.key("Delete");
		await settles(async () => (await page.report()).clips === 0, "the clip stays");
		await settles(async () => !(await card.isVisible()), "the card stays");
		await page.key("Control+z");
		await settles(async () => (await main()).length === 1, "undo");
		await page.settle();
	});

	await check("longer shots only, and the editor goes on beside the card", async () => {
		await openIt();
		await settles(async () => (await rows()) === CUTS.length, "no cuts");
		await card.locator("#shots-shortest").evaluate((slider) => {
			slider.value = "1";
			slider.dispatchEvent(new Event("input", { bubbles: true }));
		});
		await settles(async () => (await rows()) === CUTS.length - 1, "the cut that is too near stays");
		// Cut by hand meanwhile: the clip is shorter, and so is the list. Right after a press on a clip the card would make room for its settings.
		await page.wait(1100);
		await page.go(6);
		await tab.evaluate(() => document.getElementById("surface").focus());
		await page.key("s");
		await settles(async () => (await main()).length === 2, "the cut by hand");
		await settles(async () => (await rows()) === 2, "the list follows the clip");
		await card.getByRole("button", { name: "Cancel", exact: true }).click();
		await page.key("Control+z");
		await settles(async () => (await main()).length === 1, "undo");
	});

	await check("a cut that was taken out stays out when the clip changes under the card, and what the clip did not play before is looked for again", async () => {
		const names = () => card.locator("li .time").allInnerTexts().then((all) => all.join());
		await openIt();
		await settles(async () => (await rows()) > 0, "no cuts");
		await card.locator("#shots-shortest").evaluate((slider) => {
			slider.value = "0.5";
			slider.dispatchEvent(new Event("input", { bubbles: true }));
		});
		await settles(async () => (await rows()) === CUTS.length, "all cuts");
		await card.locator("li input").nth(2).uncheck();
		await page.wait(1100);
		// Its first three seconds go, and the rest comes forward: every cut stands elsewhere.
		await page.go(3);
		await tab.evaluate(() => document.getElementById("surface").focus());
		await page.key("q");
		await settles(async () => (await rows()) === CUTS.length - 1, `the list after the change, ${await names()}`);
		const start = (await main())[0][0];
		const later = CUTS.slice(1).map((at) => at - 3 * 120000 + start);
		equal(await names(), later.map((at) => `0:${(at / 120000).toFixed(2).padStart(5, "0")}`).join(), "where they are now");
		equal(JSON.stringify(await card.locator("li input").evaluateAll((all) => all.map((one) => one.checked))), "[true,false,true]", "which of them are ticked");
		await card.locator(".go").click();
		await settles(async () => (await main()).length === 3, "the clips");
		equal(JSON.stringify((await main()).map(([, trim]) => trim)), JSON.stringify([3 * 120000, CUTS[1], CUTS[3]]), "where in the file they begin");
		await tab.evaluate(() => document.getElementById("surface").focus());
		await page.key("Control+z");
		await settles(async () => (await main()).length === 1, "undo");
		// Looked at while it is short; then the trim is taken back, and it plays more than was seen.
		await openIt();
		await settles(async () => (await rows()) === CUTS.length - 1, "no cuts");
		await page.wait(1100);
		await tab.evaluate(() => document.getElementById("surface").focus());
		await page.key("Control+z");
		await settles(async () => /longer now/.test(await card.locator("p").innerText()), "that it is longer");
		await card.getByRole("button", { name: "Look again", exact: true }).click();
		await settles(async () => (await rows()) === CUTS.length, "the cuts of all of it");
		await card.getByRole("button", { name: "Cancel", exact: true }).click();
	});
}
