// A real recording without a server: BIG is a video of about 1 GB (blood.yml). How long until it is safe, what the page
// says meanwhile, and what is left when the browser dies before that.
import fs from "node:fs";
import { equal } from "../lib/checks.mjs";
import { lastingBrowser, website } from "../lib/lasting.mjs";

export const seconds = 240;

export default async function (_, check) {
	const big = process.env.BIG;
	if (!big) {
		await check("the large file", () => {
			throw Error("BIG is not set: see check/run.mjs");
		});
		return;
	}
	const { size } = fs.statSync(big);
	const site = await website();
	const browser = await lastingBrowser("large");
	const page = await browser.blank();
	const { tab } = page;
	const inEditor = () => page.until(() => window.editor?.here && editor.report()?.clips === 1, "the editor with the clip", 60000);
	const choose = async (press) => {
		const chooser = tab.waitForEvent("filechooser");
		await press();
		await (await chooser).setFiles(big);
	};
	const speed = (ms) => `${(size / 1e9).toFixed(2)} GB in ${(ms / 1000).toFixed(1)} s`;
	/** It plays from its middle on. A disk that is busy with other large files gives each part of it late: then it is waited for as long as parts come. */
	const plays = async () => {
		const goesOn = () => editor.parts.asked + editor.report().playhead;
		await page.go(100);
		await page.untilNoneComes(() => {
			const { left } = editor.picture() ?? {};
			return left && left.sources + left.spaces === 0;
		}, goesOn, "the picture in the middle", 30000);
		await tab.evaluate(() => editor.send({ kind: "press", part: "player", key: "play" }));
		await page.untilNoneComes(() => editor.report().playhead > 102 * 120000, goesOn, "two seconds of playing", 30000);
		await tab.evaluate(() => editor.send({ kind: "pause" }));
	};

	await check("put on the first page it is safe when the editor opens, and the page counts until then", async () => {
		await tab.goto(site.first);
		await tab.locator("#none").waitFor();
		await tab.evaluate(() => {
			window.said = [];
			new MutationObserver(() => window.said.push(document.getElementById("line").textContent)).observe(document.getElementById("line"), { childList: true, characterData: true, subtree: true });
			addEventListener("pagehide", () => sessionStorage.setItem("said", JSON.stringify(window.said)));
		});
		const began = Date.now();
		await choose(() => tab.locator("#pick").click());
		await tab.waitForURL(/\?here=/, { timeout: 120000 });
		const safe = Date.now() - began;
		await inEditor();
		const opened = Date.now() - began;
		const said = JSON.parse(await tab.evaluate(() => sessionStorage.getItem("said")));
		if (!said.some((text) => /^[\w.-]+: \d+%$/.test(text))) throw Error(`the page said ${said.join(" | ")}`);
		return `${speed(safe)}, the editor after ${(opened / 1000).toFixed(1)} s; it said ${said.filter((_, i) => i % Math.ceil(said.length / 4) === 0).join(" | ")}`;
	});
	await check("it plays, and does so after a reload", async () => {
		await plays();
		await tab.evaluate(() => editor.here.settled());
		await tab.reload();
		const began = Date.now();
		await inEditor();
		const opened = Date.now() - began;
		await plays();
		return `open again after ${opened} ms`;
	});
	await check("brought into the editor it can be used at once, and a card counts until it is safe", async () => {
		await tab.goto(`${site.address}?lang=en`);
		await page.until(() => window.editor?.here && editor.report(), "the editor", 20000);
		await tab.evaluate(() => {
			window.said = [];
			setInterval(() => window.said.push([...document.querySelectorAll(".coming:not(.kept)")].map((one) => one.textContent).join()), 100);
		});
		await choose(() => page.press("Import", "#bin"));
		const began = Date.now();
		await tab.locator("#bin .tile").first().waitFor({ timeout: 60000 });
		const there = Date.now() - began;
		await tab.locator("#bin .tile").first().dblclick();
		await tab.locator("#trimmer").waitFor({ timeout: 20000 });
		await page.press("Add all", "#trimmer");
		await inEditor();
		const used = Date.now() - began;
		await tab.evaluate(() => editor.here.settled());
		const safe = Date.now() - began;
		const said = [...new Set(await tab.evaluate(() => window.said))].filter(Boolean);
		return `in the bin after ${there} ms, on the timeline after ${used} ms, safe after ${safe} ms (${speed(safe)}); the card said ${said.filter((_, i) => i % Math.ceil(said.length / 4) === 0).join(" | ") || "nothing: it was faster than a second"}`;
	});
	await check("the browser dies before it is safe: the clip is there, the page names the file, and brings it back", async () => {
		await tab.goto(`${site.address}?lang=en`);
		await page.until(() => window.editor?.here && editor.report(), "the editor", 20000);
		await choose(() => page.press("Import", "#bin"));
		await tab.locator("#bin .tile").first().waitFor({ timeout: 60000 });
		await tab.evaluate(async () => {
			editor.host().run("Rename", [{ do: "setName", name: "Half", auto: false }], "forced");
			await editor.here.save();
		});
		const address = tab.url();
		await browser.kill();
		await browser.start();
		const next = await browser.tab(address);
		equal(await next.tab.title(), "Half", "the project");
		await next.until(() => document.querySelector('#bin .tile:not([aria-label*="Missing"]), .kept[data-key="gone"]'), "the files of the project", 20000);
		const said = await next.tab.evaluate(() => document.querySelector('.kept[data-key="gone"] .side')?.textContent ?? "");
		if (!said) return "it was whole before the browser died";
		equal(said, big.split("/").at(-1), "what it says");
		await next.look("gone");
		const chooser = next.tab.waitForEvent("filechooser");
		await next.press("Import", "#bin");
		await (await chooser).setFiles(big);
		await next.until(() => !document.querySelector('.kept[data-key="gone"]'), "the card to go", 60000);
		await next.tab.evaluate(() => editor.here.settled());
		await next.tab.reload();
		await next.until(() => window.editor?.here && document.querySelectorAll("#bin .tile").length === 1, "the file after a reload", 30000);
		equal(await next.tab.locator('.kept[data-key="gone"]').count(), 0, "cards of missing files");
		return "the file was missing, and came back";
	});
	await browser.end();
	site.close();
}
