// A text in a font that is not here: the line at the text and before an export, and the press that gets it, after which
// the film is drawn in the letters that came, but not in the middle of an export. And an old project from a file, whose
// fonts come by themselves. A small server stands in for Google Fonts. The preview draws the film: this needs WebGPU.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { savedBefore } from "../../server/tests/old-file.mjs";
import { antonAs } from "../lib/anton.mjs";
import { equal } from "../lib/checks.mjs";
import { clip, project, scene, TEXT, track } from "../lib/project.mjs";

export const seconds = 240;

const words = (id, name, start, fontFamily) => clip(id, name, TEXT, start, 2000, { trimStart: 0, trimEnd: 0, params: { content: "Rain on Monday", fontSize: 20, color: "#ffffff", fontFamily } });
const FILM = project("Fonts", [scene("s", "Main scene", [track("t", "Texts", "text", [words("c1", "First", 0, "Lemon"), words("c2", "Second", 2000, "Nobody Has"), words("c3", "Third", 4000, "Anton")])], track("m", "Video", "video", []), [], { isMain: true })]);

export default async function (first, check, { steps }) {
	const id = "fonts";
	await steps.make(id, JSON.stringify(FILM));
	// Anton's letters under a name that nothing here has.
	steps.google.families.Lemon = { files: { "Lemon-Regular.ttf": antonAs("Lemon") } };
	const page = await first.another({ film: true, project: null });
	const { tab } = page;
	await page.openShared(id);
	const part = (key) => tab.locator(`#settings [data-key="${key}"]`).first();
	const select = async (name) => {
		const { x, y, width, height } = await page.clip(name);
		await page.click(x + width / 2, y + height / 2);
		await part("font").waitFor({ timeout: 10000 });
	};
	const says = (text) => page.until((text) => (document.querySelector("#note")?.textContent ?? "").includes(text), `"${text}" over the timeline`, 15000, text);
	/** The film at a second, as the preview draws it, and how much of it is white. */
	const drawn = async (at, name) => {
		await page.stillAt(at, name);
		return tab.evaluate(async () => {
			const canvas = Object.assign(document.createElement("canvas"), { width: 640, height: 360 });
			const ink = canvas.getContext("2d");
			ink.drawImage(await editor.still({ width: 640, height: 360 }), 0, 0);
			const { data } = ink.getImageData(0, 0, 640, 360);
			let white = 0;
			for (let i = 0; i < data.length; i += 4) if (data[i] > 200) white++;
			return { white, picture: canvas.toDataURL() };
		});
	};
	const findings = async (name) => {
		await page.press("Export", "#head");
		// After an export the window has the file that was made.
		const again = tab.locator("#export .ready button", { hasText: "Export again" });
		if (await again.isVisible()) await again.click();
		await page.until(() => document.querySelector("#export .looks")?.textContent, "what is worth a look", 20000);
		await page.look(name);
		const rows = await tab.locator("#export .looks button").allTextContents();
		await page.key("Escape");
		return rows.map((one) => one.replace(/^[\d:.]+/, "")).filter((one) => /font/i.test(one)).join(" / ");
	};
	let before;

	await check("a font that is not here is named at its text and before an export, and nobody is asked for it", async () => {
		await select("First");
		equal(await part("fontGone").textContent(), "Lemon is not here. This text is shown in Arial.", "the line at the text");
		before = await drawn(1, "before");
		if (before.white < 300) throw Error(`the text is not drawn: ${before.white} white points`);
		await select("First");
		await page.look("line");
		equal(await findings("export"), "The font Lemon is not here: shown in Arial / The font Nobody Has is not here: shown in Arial", "before an export");
		equal(steps.google.asked.join(), "", "what the service was asked");
	});

	await check("a font that is fetched during an export waits for its end, and the export names it as missing", async () => {
		await tab.evaluate(() => {
			window.showSaveFilePicker = undefined;
			// A line is there for some seconds, which a page that looks through a film can take for one picture.
			window.said = [];
			const note = document.querySelector("#note");
			new MutationObserver(() => window.said.push(note.textContent)).observe(note, { childList: true, characterData: true, subtree: true });
		});
		await page.press("Export", "#head");
		const line = (start) => page.until((start) => new RegExp(start).test(document.querySelector("#export footer .line")?.textContent), `"${start}" in the window`, 40000, start);
		await line("^About");
		// It has to go on until the font was asked for: with the computer left usable it takes longer.
		await tab.locator('#export [data-key="gently"]').click();
		const download = tab.waitForEvent("download", { timeout: 150000 });
		download.catch(() => {});
		await tab.locator("#export .go").click();
		await line("^\\d+%");
		await page.key("Escape");
		await select("First");
		equal(await part("fontGet").textContent(), "Get it from Google Fonts", "the button");
		await part("fontGet").click();
		await says("Lemon comes when the export is done");
		await page.look("get");
		equal(await part("fontGone").count(), 1, "lines about the font meanwhile");
		await download;
		await page.until(() => window.said.some((one) => /^Done: /.test(one)), "the line after the export", 30000).catch(() => {});
		const end = await tab.evaluate(() => window.said);
		if (!end.some((one) => /^Done: .*The font Lemon is not here: shown in Arial/.test(one))) throw Error(`after the export it said: ${JSON.stringify(end)}`);
	});

	await check("after it the film is drawn in the letters that came", async () => {
		await part("fontGone").waitFor({ state: "detached", timeout: 60000 });
		equal(steps.google.asked.join(), "/download/list?family=Lemon,/s/Lemon/Lemon-Regular.ttf", "what the service was asked");
		const after = await drawn(1, "after");
		const anton = await drawn(5, "anton");
		equal(`${after.picture === before.picture} ${after.picture === anton.picture}`, "false true", "the same letters as before, and the same as Anton's");
		if (after.white < 300) throw Error("nothing is drawn");
		equal(await findings("export-after"), "The font Nobody Has is not here: shown in Arial", "before an export");
	});

	await check("one that the service does not have says so, and another one can be chosen", async () => {
		await select("Second");
		await part("fontGet").click();
		await says('Google Fonts has no "Nobody Has".');
		await part("fontGet").waitFor({ state: "detached", timeout: 10000 });
		// The browser writes down each answer that refuses.
		page.errors = page.errors.filter((one) => !/status of 422/.test(one));
		await part("fontOther").click();
		await page.until(() => document.activeElement === document.querySelector('#settings [data-key="font"] select'), "the list of fonts in hand", 5000);
		await page.key("Escape");
		const list = tab.locator('#settings [data-key="font"] select');
		equal(await list.locator('option[value="Lemon"]').count(), 1, "the fetched font in the list");
		await list.selectOption("Lemon");
		await part("fontGone").waitFor({ state: "detached", timeout: 10000 });
	});

	await check("in Indonesian too", async () => {
		await page.key("Control+z");
		// Before the style: there a text is called what it says.
		await select("Second");
		await page.setStyle("capcut", "id");
		equal(await part("fontGone").textContent(), "Nobody Has tidak ada di sini. Teks ini tampil dengan Arial.", "the line at the text");
		equal(await part("fontOther").textContent(), "Pilih yang lain", "the button");
		await page.look("indonesian");
		await page.setStyle("plain", "en");
	});

	await check("an old project that is opened from a file gets its fonts by itself, and a line says which", async () => {
		const folder = fs.mkdtempSync(path.join(os.tmpdir(), "old-"));
		try {
			const old = project("Old", [scene("s", "Main scene", [track("t", "Texts", "text", [words("c1", "First", 0, "Melon")])], track("m", "Video", "video", []), [], { isMain: true })]);
			fs.writeFileSync(path.join(folder, "project.json"), JSON.stringify({ ...old, metadata: { id: "old", name: "Old" } }));
			steps.google.families.Melon = { files: { "Melon-Regular.ttf": antonAs("Melon") } };
			const bytes = (await savedBefore(folder.replaceAll("\\", "/"), "old")).toString("base64");
			await tab.evaluate((bytes) => {
				const dataTransfer = new DataTransfer();
				dataTransfer.items.add(new File([Uint8Array.from(atob(bytes), (one) => one.charCodeAt(0))], "old.bopcut"));
				document.body.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
			}, bytes);
			await tab.waitForURL(/shared=old/, { timeout: 20000 });
			await page.until(() => window.editor?.report?.()?.clips === 1, "the old project", 30000);
			await says("Fonts fetched from Google: Melon");
			await page.until(() => !/fonts=/.test(location.search), "the address without it", 5000);
			await page.look("old");
		} finally {
			fs.rmSync(folder, { recursive: true, force: true });
		}
	});
}
