// Files that come into a project of the server while others come: a list of them that arrives late, and several that the
// server has to make into another kind first.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { equal } from "../lib/checks.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { tone, wav } from "../lib/sounds.mjs";

export const seconds = 90;

const empty = JSON.stringify(project("Arrivals", [scene("s", "Main scene", [], track("t1", "Video", "video", []), [], { isMain: true })]));

export default async function (first, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const page = await first.another({ project: null });
	const { tab } = page;
	const id = `arrivals-${Date.now().toString(36)}`;
	const inBin = (name) => tab.locator(`#bin .tile[aria-label^="${name}"]`);

	await check("a list of files that arrives late takes no newer file away", async () => {
		await steps.make(id, empty);
		equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await page.settle();
		let go = null;
		let asked = 0;
		await tab.route(`**/media/${id}`, async (route) => {
			if (route.request().method() !== "GET" || asked++) return route.continue();
			// The server answered before the file came, and the answer was long on its way.
			const answer = await route.fetch();
			await new Promise((done) => (go = done));
			await route.fulfill({ response: answer });
		});
		// The person comes back to the window.
		await tab.evaluate(() => window.dispatchEvent(new Event("focus")));
		for (let i = 0; i < 100 && !go; i++) await page.wait(50);
		steps.footage("Late", { "late.wav": wav(2, tone(0.3, 330)) });
		await steps.edit(id, [{ do: "media.add", path: `${steps.root}/Late/late.wav` }]);
		await inBin("late.wav").waitFor({ timeout: 8000 });
		const late = tab.waitForResponse((response) => response.url().endsWith(`/media/${id}`));
		go();
		await late;
		await page.wait(500);
		equal(await inBin("late.wav").count(), 1, "the file in the bin");
		await tab.unroute(`**/media/${id}`);
	});

	await check("a list of files that does not come takes nothing from the one that was asked for before", async () => {
		let go = null;
		let asked = 0;
		await tab.route(`**/media/${id}`, async (route) => {
			if (route.request().method() !== "GET") return route.continue();
			if (++asked > 1) return route.abort();
			const answer = await route.fetch();
			await new Promise((done) => (go = done));
			await route.fulfill({ response: answer });
		});
		steps.footage("Late", { "alone.wav": wav(2, tone(0.3, 220)) });
		await steps.edit(id, [{ do: "media.add", path: `${steps.root}/Late/alone.wav` }]);
		for (let i = 0; i < 100 && !go; i++) await page.wait(50);
		await tab.evaluate(() => window.dispatchEvent(new Event("focus")));
		for (let i = 0; i < 100 && asked < 2; i++) await page.wait(50);
		await page.wait(200);
		go();
		await inBin("alone.wav").waitFor({ timeout: 5000 });
		page.errors = page.errors.filter((one) => !one.includes("net::ERR_FAILED"));
		await tab.unroute(`**/media/${id}`);
	});

	await check("files that are made into another kind come one after the other, and leave the page its way to the server", async () => {
		const folder = fs.mkdtempSync(path.join(os.tmpdir(), "arrivals-"));
		try {
			const film = path.join(folder, "old.avi");
			execFileSync(process.env.BLOOD_FFMPEG ?? "ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=s=320x180:d=1:r=25", "-c:v", "mpeg4", film]);
			await tab.evaluate(() => {
				const { open, send } = XMLHttpRequest.prototype;
				window.making = { under: 0, most: 0 };
				XMLHttpRequest.prototype.open = function (how, where) {
					this.isMade = String(where).includes("remake=1");
					open.call(this, how, where);
				};
				XMLHttpRequest.prototype.send = function (what) {
					if (this.isMade) {
						making.most = Math.max(making.most, ++making.under);
						this.addEventListener("readystatechange", () => this.readyState === 4 && making.under--);
					}
					send.call(this, what);
				};
			});
			await tab.evaluate((bytes) => {
				const all = new DataTransfer();
				for (let n = 1; n < 8; n++) all.items.add(new File([new Uint8Array([...bytes, n])], `old ${n}.avi`, { type: "video/x-msvideo" }));
				document.getElementById("preview").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: all }));
			}, [...fs.readFileSync(film)]);
			for (let n = 1; n < 8; n++) await inBin(`old ${n}.mp4`).waitFor({ timeout: 30000 });
			equal(JSON.stringify(await tab.evaluate(() => making)), '{"under":0,"most":1}', "files that are made at the same time");
		} finally {
			fs.rmSync(folder, { recursive: true, force: true });
		}
	});

	await check("those that wait come into the project they were given to, also when the page opens another one", async () => {
		const [from, to] = [`${id}-from`, `${id}-to`];
		for (const one of [from, to]) await steps.make(one, empty);
		const film = path.join(os.tmpdir(), `${id}.avi`);
		execFileSync(process.env.BLOOD_FFMPEG ?? "ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=320x180:d=1:r=25", "-c:v", "mpeg4", film]);
		try {
			equal(await tab.evaluate((id) => editor.openShared(id), from), true, "opened");
			await page.settle();
			let go = null;
			await tab.route(/remake=1/, async (route) => {
				if (!go) await new Promise((done) => (go = done));
				await route.continue();
			});
			await tab.evaluate((bytes) => {
				const all = new DataTransfer();
				for (let n = 1; n < 4; n++) all.items.add(new File([new Uint8Array([...bytes, n])], `turn ${n}.avi`, { type: "video/x-msvideo" }));
				document.getElementById("preview").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: all }));
			}, [...fs.readFileSync(film)]);
			for (let i = 0; i < 100 && !go; i++) await page.wait(50);
			equal(await tab.evaluate((id) => editor.openShared(id), to), true, "the other one opened");
			go();
			const there = (one) => tab.evaluate((id) => fetch(`../media/${id}`).then((answer) => answer.json()).then(({ files }) => files.map(({ name }) => name).sort().join()), one);
			for (let i = 0; i < 100 && (await there(from)).split(",").length < 3; i++) await page.wait(100);
			equal(await there(from), "turn 1.mp4,turn 2.mp4,turn 3.mp4", "the files of the first project");
			equal(await there(to), "", "those of the other one");
			await tab.unroute(/remake=1/);
		} finally {
			fs.rmSync(film, { force: true });
		}
	});
	await check("no errors in the tab", () => page.noErrors());
	await page.close();
}
