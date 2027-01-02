// The projects a browser keeps, as a person sees them (web/alone): the list with what each takes, another name, a delete
// that asks first, a project as one file and back, and the words about where all of it is. FILM is a video of 6 seconds (run.mjs).
import fs from "node:fs";
import { equal, sameColor } from "../lib/checks.mjs";
import { lastingBrowser, website } from "../lib/lasting.mjs";

export const seconds = 240;

export default async function (_, check, { steps }) {
	const site = await website();
	const browser = await lastingBrowser("kept-list");
	const page = await browser.tab(site.address);
	const { tab } = page;
	// Its list is a window over the editor. With cards it is the first page.
	await page.setStyle("plain", "en");
	const settled = () => tab.evaluate(() => editor.here.settled());
	const note = () => page.texts().then((texts) => texts.at(-1));
	const said = (words, what = words) => page.until((words) => editor.texts().some(({ text }) => text.includes(words)), `"${what}"`, 15000, words);
	const names = () => tab.locator("#projects li.project .label").allTextContents();
	const line = (name) => tab.locator("#projects li.project").filter({ has: tab.getByRole("link", { name, exact: true }) });
	const list = async (say = (english) => english) => {
		await page.press(say("Project", "Proyek"), "#head");
		await page.press(say("Projects", "Proyek"), "#menu");
		await tab.locator("#projects li.project").first().waitFor();
		await page.wait(200);
	};
	const rename = async (from, to) => {
		await line(from).hover();
		await line(from).getByRole("button", { name: `Rename: ${from}` }).click();
		await tab.locator("#projects form.name input").fill(to);
		await tab.keyboard.press("Enter");
		await line(to).waitFor({ timeout: 10000 });
	};
	const card = (key) => tab.locator(`.kept[data-key="${key}"]`);
	let file = null;

	await check("the first file that comes in tells where the work is, once", async () => {
		await page.press("Media", "#tabs");
		const chooser = tab.waitForEvent("filechooser");
		await page.press("Import", "#bin");
		await (await chooser).setFiles(process.env.FILM);
		await card("where").waitFor();
		equal(await card("where").locator(".side").textContent(), "It is on this device and nowhere else. Clearing the browser's data, or closing a private window, deletes it.", "what it says");
		await tab.locator("#bin .tile", { hasText: "colors.mp4" }).first().dblclick();
		await tab.locator("#trimmer").waitFor({ timeout: 20000 });
		await page.press("Add all", "#trimmer");
		await page.until(() => editor.report().clips === 1, "the clip", 10000);
		await settled();
		await page.look("where");
	});
	await check("its button saves the project as a file with the video in it", async () => {
		const download = tab.waitForEvent("download");
		await card("where").getByRole("button", { name: "Save as a file" }).click();
		const got = await download;
		equal(got.suggestedFilename(), "Untitled.bopcut", "its name");
		file = `${await got.path()}.bopcut`;
		fs.copyFileSync(await got.path(), file);
		const [size, film] = [file, process.env.FILM].map((path) => fs.statSync(path).size);
		if (!(size > film)) throw Error(`${size} bytes, and the video has ${film}`);
		await card("where").getByRole("button", { name: /^Close/ }).click();
		return `${size} bytes`;
	});
	await check("the list has each project with its length, its shape and its size, and gives it another name", async () => {
		await list();
		equal(await names().then((all) => all.join()), "Untitled", "the list");
		await rename("Untitled", "Colors");
		equal(await tab.title(), "Colors", "the name of the open project");
		const facts = await line("Colors").locator(".facts > *").allTextContents();
		equal(facts.slice(0, 2).join(), "0:06,16:9", "what is known of it");
		equal(await line("Colors").locator(".facts").evaluate((one) => one.scrollWidth <= one.clientWidth), true, "all of it is shown");
		equal(/^\d+(\.\d)? (KB|MB)$/.test(facts[2]), true, `its size "${facts[2]}"`);
		const words = await tab.locator("#projects > p:last-child").textContent();
		if (!words.startsWith("Your projects are only in this browser, on this device. Clearing the browser's data deletes them.")) throw Error(words);
	});
	await check("the file opens as a second project, and its video plays from there", async () => {
		const chooser = tab.waitForEvent("filechooser");
		await page.press("Open a project file", "#projects");
		await (await chooser).setFiles(file);
		await page.until(() => editor.report().opened === 1 && editor.report().clips === 1, "the project of the file", 20000);
		await settled();
		await tab.reload();
		await page.until(() => window.editor?.here && editor.report()?.clips === 1, "it after a reload", 20000);
		await list();
		equal(await names().then((all) => all.sort().join()), "Colors,Untitled", "the list");
		await rename("Untitled", "From a file");
		await page.key("Escape");
		sameColor(await (await page.stillAt(3, "file"))(16, 160), [0, 255, 0], "the picture at 3 s", 24);
	});
	await check("a project that is not open gets another name, and one opens in the page", async () => {
		await list();
		await rename("Colors", "Three colors");
		await line("Three colors").getByRole("link").click();
		await page.until(() => document.title === "Three colors", "the other project", 15000);
		equal(await tab.locator("#projects").evaluate((one) => one.open), false, "whether the list is still open");
		equal((await page.report()).clips, 1, "clips");
	});
	await check("a delete asks first, can be taken back, and the space is free once that is cleared", async () => {
		await list();
		const before = await tab.evaluate(async () => (await navigator.storage.estimate()).usage);
		await line("From a file").hover();
		await line("From a file").getByRole("button", { name: "Delete: From a file" }).click();
		equal(await tab.locator("#projects li .label", { hasText: "Delete From a file?" }).textContent(), "Delete From a file?", "the question");
		await page.look("question");
		await tab.locator("#projects li").getByRole("button", { name: "Cancel", exact: true }).click();
		equal((await names()).length, 2, "projects after Keep");
		await line("From a file").hover();
		await line("From a file").getByRole("button", { name: "Delete: From a file" }).click();
		await tab.locator("#projects li").getByRole("button", { name: "Delete", exact: true }).click();
		await page.until(() => document.querySelectorAll("#projects li.project").length === 1, "one project", 10000);
		equal((await names()).join(), "Three colors", "what is left");
		await tab.locator("#gone-line button").click();
		await page.until(() => document.querySelectorAll("#projects li.project").length === 2, "the project again", 10000);
		await line("From a file").hover();
		await line("From a file").getByRole("button", { name: "Delete: From a file" }).click();
		await tab.locator("#projects li").getByRole("button", { name: "Delete", exact: true }).click();
		await page.until(() => document.querySelectorAll("#projects li.project").length === 1, "one project", 10000);
		await page.key("Escape");
		await page.press("Settings", "#head");
		await page.press("Storage", "#menu");
		await tab.locator("#storage .removed li", { hasText: "From a file" }).waitFor();
		await tab.locator("#storage .removed header button").click();
		await tab.locator("#storage .removed header button").click();
		await page.until((before) => navigator.storage.estimate().then(({ usage }) => usage < before), "less in use", 10000, before);
		await page.key("Escape");
	});
	await check("a file that is cut off or is none changes nothing, and says why", async () => {
		const bytes = fs.readFileSync(file);
		for (const [name, buffer, why] of [
			["cut.bopcut", bytes.subarray(0, bytes.length >> 1), "it ends too early"],
			["none.bopcut", Buffer.alloc(5000, 7), "it is no project file"],
		]) {
			const chooser = tab.waitForEvent("filechooser");
			await page.press("Media", "#tabs");
			await page.press("Import", "#bin");
			await (await chooser).setFiles({ name, mimeType: "application/octet-stream", buffer });
			await said(`Can't open ${name}: ${why}`);
			await page.noTextTooWide();
		}
		equal(await tab.title(), "Three colors", "the open project");
	});
	await check("a link says in one sentence where links work", async () => {
		await tab.evaluate(() => {
			const dataTransfer = new DataTransfer();
			dataTransfer.setData("text/uri-list", "https://example.com/watch?v=1");
			const bin = document.getElementById("bin").getBoundingClientRect();
			const where = { clientX: bin.x + 40, clientY: bin.y + 90, bubbles: true, cancelable: true };
			document.elementFromPoint(where.clientX, where.clientY).dispatchEvent(new DragEvent("drop", { ...where, dataTransfer }));
		});
		await said("Links work in the installed version.");
		equal(await note(), "Links work in the installed version.", "the sentence");
	});
	await check("the storage window lists the same", async () => {
		await page.press("Settings", "#head");
		await page.press("Storage", "#menu");
		await tab.locator("#storage li.project").first().waitFor();
		equal(await tab.locator("#storage li.project").first().getByRole("button").evaluateAll((all) => all.map((one) => one.ariaLabel.split(":")[0]).join()), "Delete", "its buttons");
		await page.look("storage");
		await page.key("Escape");
	});
	if (steps)
		await check("the installed version opens the file", async () => {
			const answer = await fetch(`${site.address.replace(/:\d+\/web\/$/, `:${process.env.PORT ?? 3118}`)}/projects/file`, { method: "PUT", body: fs.readFileSync(file) }).then((response) => response.json());
			equal([answer.ok, answer.name, answer.media, answer.missing?.length].join(), "true,Untitled,1,0", `its answer ${JSON.stringify(answer)}`);
		});
	await check("it looks right in both languages, wide and narrow", async () => {
		await page.pictures("list", "#projects", list, "plain");
		try {
			for (const lang of ["en", "id"]) {
				await page.setStyle("plain", lang);
				await tab.setViewportSize({ width: 400, height: 720 });
				await page.wait(300);
				await list((english, indonesian) => (lang === "id" ? indonesian : english));
				await page.look(`list-${lang}-400`);
				equal(await tab.locator("#projects .facts").evaluateAll((all) => all.filter((one) => one.scrollWidth > one.clientWidth).length), 0, "lines that are cut off");
				await page.key("Escape");
				await tab.evaluate(() => localStorage.removeItem("editor.told-where"));
				await tab.evaluate(async (name) => editor.here.took({ id: crypto.randomUUID(), name, what: "sound", seconds: 1 }, new File(["sound"], name)), `take ${lang}.wav`);
				await card("where").waitFor({ timeout: 5000 });
				await page.look(`where-${lang}-400`);
				await tab.setViewportSize({ width: 1100, height: 720 });
				await page.wait(300);
				await page.look(`where-${lang}-1100`);
				await card("where").getByRole("button").first().click();
			}
		} finally {
			await tab.setViewportSize({ width: 1100, height: 720 });
			await page.setStyle("plain", "en");
		}
	});
	await check("the open project is deleted too, and an empty page is left", async () => {
		await list();
		await line("Three colors").hover();
		await line("Three colors").getByRole("button", { name: "Delete: Three colors" }).click();
		await tab.locator("#projects li").getByRole("button", { name: "Delete", exact: true }).click();
		await tab.waitForURL(/\?lang=en$/);
		await page.until(() => window.editor?.here, "the empty page", 20000);
		equal((await tab.evaluate(() => editor.here.list())).length, 0, "projects");
		equal((await page.report()).clips, 0, "clips");
	});
	await check("no errors in the tab", () => page.noErrors());
	await browser.end();
	site.close();
}
