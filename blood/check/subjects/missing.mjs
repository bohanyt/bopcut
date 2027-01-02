// Files of a project that are not where they were: the card that says so as it opens, the clips and the bin that show it,
// and giving them back, one file or a folder, on a computer and on a phone. All of the files are really there, on the
// disk of the server of the steps or in the hand of the person.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { equal } from "../lib/checks.mjs";
import { Hand } from "../lib/hand.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { tone, wav } from "../lib/sounds.mjs";

export const seconds = 150;

const S = 120_000;
/** A part of a sound of `whole` seconds, from `into` on. */
const part = (id, media, at, into, long, whole) => ({ id, name: media, type: "audio", sourceType: "upload", mediaId: media.replace(".wav", ""), startTime: at * S, duration: long * S, sourceDuration: whole * S, trimStart: into * S, trimEnd: (whole - into - long) * S, params: {} });
/** As an old project comes: of `streets` only its clip knows. */
const CLIPS = [part("a", "humming.wav", 0, 1, 2.5, 4), part("b", "beeping.wav", 2.5, 0, 3, 3), part("c", "humming.wav", 5.5, 0, 2, 4), part("d", "streets.wav", 7.5, 1, 3, 5)];
const old = (clips) => JSON.stringify(project("Old", [scene("s", "Main scene", [], track("t1", "Video", "video", []), [track("t2", "Sound", "audio", clips)], { isMain: true, bookmarks: [{ time: 3 * S, note: "Here" }] })]));
/** At a rate of its own: a sound of another subject that is as large would be taken for one that got another name. So are their names. */
const sound = (long, hertz = 440) => wav(long, tone(0.3, hertz), 11050);
const HUM = { id: "humming", name: "humming.wav", kind: "audio", duration: 4, words: [{ text: "Hello", start: 1.5, end: 2 }] };

export default async function (first, check, { steps }) {
	if (!steps) {
		await check("the server of the steps runs", () => {
			throw Error("CORE_WASM is not set: see check/run.mjs");
		});
		return;
	}
	const page = await first.another({ project: null });
	const { tab } = page;
	const id = `missing-${Date.now().toString(36)}`;
	const card = tab.locator('.coming[data-key="gone"]');
	const window = tab.locator("#again");
	const says = async (shown = card) => `${await shown.locator(".label").textContent()}: ${await shown.locator("p").textContent()}`;
	const bin = () => tab.locator("#bin .tile[data-key]").evaluateAll((all) => all.filter((one) => !/^(at|into):/.test(one.dataset.key)).map((one) => one.ariaLabel).join("; "));
	const rows = () => window.locator("li").evaluateAll((all) => all.map((one) => [".name", ".side", ".differs"].map((part) => one.querySelector(part)?.textContent).filter(Boolean).join(", ")).join("; "));
	const text = () => tab.evaluate(() => editor.projectText());
	const news = (text) => page.until((text) => document.querySelector("#note")?.textContent.includes(text), `"${text}"`, 10000, text);
	/** The browser writes down each time the server says no. */
	const expected = (page) => (page.errors = page.errors.filter((text) => !text.includes("422")));
	/** Presses a button that opens the browser's window for files, and chooses this one there. */
	const choose = async (tab, press, name, bytes) => {
		const chooser = tab.waitForEvent("filechooser");
		await press();
		await (await chooser).setFiles({ name, mimeType: "audio/wav", buffer: Buffer.from(bytes) });
	};
	let before = "";

	await check("an old project says which of its files are missing as it opens, and its clips and the bin show it", async () => {
		await steps.make(id, old(CLIPS));
		steps.fill(id, [
			{ ...HUM, kept: { path: "humming.wav", bytes: sound(4).length } },
			{ id: "beeping", name: "beeping.wav", kind: "audio", duration: 3, kept: { path: "beeping.wav" } },
		]);
		equal(await tab.evaluate((id) => editor.openShared(id), id), true, "opened");
		await page.settle();
		await card.waitFor();
		equal(await says(), "3 files are missing: humming.wav, beeping.wav, streets.wav", "the card");
		equal(await bin(), "humming.wav, Missing; beeping.wav, Missing; streets.wav, Missing", "the bin");
		const hums = await page.clips("humming.wav");
		if (hums.length !== 2 || !hums.every((one) => one.includes(", missing"))) throw Error(`the clips say ${hums.join("; ")}`);
		const { x, y, width, height } = await page.clip("streets.wav");
		const color = await page.look("marked");
		const [red, green, blue] = await color(x + width - 6, y + height - 5);
		if (red < 90 || red < green + 40 || red < blue + 40) throw Error(`the clip is ${[red, green, blue]}`);
		if (!(await page.texts()).some((one) => one.startsWith("Missing: "))) throw Error("no clip has it in its name");
		// Nothing of the page is a code or half a sentence of the player.
		const note = await tab.evaluate(() => document.querySelector("#note")?.textContent ?? "");
		if (/address|humming:/.test(note)) throw Error(`the news is "${note}"`);
	});

	await check("the same in the other language and in the style with cards", async () => {
		await page.setStyle("capcut", "id");
		equal(await says(), "3 file hilang: humming.wav, beeping.wav, streets.wav", "the card");
		if (!(await page.texts()).some((one) => one.startsWith("Hilang: "))) throw Error("no clip has it in its name");
		await page.look("marked-id");
		await page.setStyle("capcut", "en");
		await page.look("marked-cards");
		await page.setStyle("plain", "en");
		await card.locator("button.signed").click();
		equal(await card.count(), 0, "cards after it was closed");
	});

	await check("one file by hand: what differs is asked first, and the clips have their trims, the words and the undo", async () => {
		const voice = await page.clip("beeping.wav");
		await page.click(voice.x + voice.width / 2, voice.y + voice.height / 2);
		await page.key("Delete");
		equal((await page.report()).clips, 3, "clips");
		before = await text();
		const ask = async () => {
			const { x, y, width, height } = await page.clip("humming.wav");
			await page.openMenu(x + width / 2, y + height / 2);
			await page.press("Relink…", "#menu");
			await window.waitFor();
			equal(await window.locator("h2").textContent(), "Where is humming.wav?", "the window");
		};
		await ask();
		await page.look("one");
		const button = window.locator("button", { hasText: "Choose file" });
		await choose(tab, () => button.click(), "take 2.wav", sound(9));
		await window.locator("li").waitFor();
		equal(`${await window.locator("h2").textContent()} ${await rows()}`, "Is this humming.wav? take 2.wav, 9 s, 5 s longer", "what differs");
		await page.look("differs");
		await page.key("Escape");
		equal(await bin(), "humming.wav, Missing; beeping.wav, Missing; streets.wav, Missing", "the bin after Escape");
		await ask();
		await choose(tab, () => button.click(), "renamed.wav", sound(4));
		await news("humming.wav is back");
		// The others wait for theirs.
		await window.waitFor();
		equal(`${await window.locator("h2").textContent()}: ${await rows()}`, "2 files are missing: beeping.wav, In no clip; streets.wav, 1 clip", "the window for the rest");
		await page.key("Escape");
		equal(await bin(), "beeping.wav, Missing; streets.wav, Missing; humming.wav, 0:04", "the bin");
		equal(await text(), before, "the project");
		const words = await tab.evaluate(async (id) => (await (await fetch(`../media/${id}`)).json()).files.find((one) => one.id === "humming").words, id);
		equal(words, 1, "its words");
	});

	await check("where the computer has no window for folders, missing files are not looked for by bringing in others, and the button of the bin opens the browser's", async () => {
		steps.noWindow();
		let windows = 0;
		const count = () => windows++;
		tab.on("filechooser", count);
		await tab.evaluate(() => document.querySelector('#bin [data-key="relink"]').click());
		await window.locator("button", { hasText: "Open folder" }).click();
		await news("This computer has no window to choose a folder");
		equal(windows, 0, "windows of the browser");
		await tab.keyboard.press("Escape");
		await window.waitFor({ state: "detached" });
		tab.off("filechooser", count);
		const given = fs.mkdtempSync(path.join(os.tmpdir(), "given-"));
		try {
			fs.mkdirSync(`${given}/Trip/.hidden`, { recursive: true });
			for (const name of ["Trip/notes.txt", "Trip/.hidden/a.wav"]) fs.writeFileSync(`${given}/${name}`, "x");
			const was = await bin();
			const chooser = tab.waitForEvent("filechooser");
			await tab.evaluate(() => document.querySelector('#bin [data-key="folder"]').click());
			await (await chooser).setFiles(`${given}/Trip`);
			await news("No video, picture or sound in Trip");
			equal(await bin(), was, "the bin");
		} finally {
			fs.rmSync(given, { recursive: true });
		}
		// The browser writes down each time the server says no.
		page.errors = page.errors.filter((text) => !text.includes("501"));
	});

	await check("a folder gives back all that are in it", async () => {
		const ask = async () => {
			await tab.evaluate(() => document.querySelector('#bin [data-key="relink"]').click());
			await window.waitFor();
		};
		await page.pictures("rest", "#again", ask);
		await ask();
		steps.away("Back", { "beeping.wav": sound(3, 300), "day 2/streets.wav": sound(5, 200) });
		await window.locator("button", { hasText: "Open folder" }).click();
		await news("2 files are back");
		await window.waitFor({ state: "detached" });
		equal((await bin()).split("; ").sort().join("; "), "beeping.wav, 0:03; humming.wav, 0:04; streets.wav, 0:05", "the bin");
		equal(await card.count(), 0, "cards");
		const still = (await Promise.all(["humming.wav", "streets.wav"].map((name) => page.clips(name)))).flat().filter((one) => one.includes("missing"));
		equal(still.join("; "), "", "clips that still say it");
		equal(await text(), before, "the project");
		await tab.evaluate(() => document.getElementById("surface").focus());
		await page.key("Control+z");
		equal((await page.report()).clips, 4, "clips after undo");
		const { bookmarks, tracks } = JSON.parse(await text()).scenes[0];
		equal(JSON.stringify([bookmarks.map(({ note }) => note), tracks.audio[0].elements.map(({ trimStart, duration }) => [trimStart / S, duration / S])]), JSON.stringify([["Here"], CLIPS.map(({ trimStart, duration }) => [trimStart / S, duration / S])]), "notes and trims");
		await page.look("back");
		expected(page);
	});

	await check("on a phone: the card, the window and one file by a finger", async () => {
		const one = `${id}-phone`;
		await steps.make(one, old(CLIPS.slice(0, 1)));
		steps.fill(one, [{ ...HUM, name: "dengung.wav", kept: { path: "dengung.wav", bytes: 7 } }]);
		const phone = await first.another({ project: null, hand: [390, 844], lang: "id-ID", sharpness: 2 });
		const hand = new Hand(phone);
		equal(await phone.tab.evaluate((id) => editor.openShared(id), one), true, "opened");
		await phone.settle();
		const shown = phone.tab.locator('.coming[data-key="gone"]');
		await shown.waitFor();
		equal(await says(shown), "1 file hilang: dengung.wav", "the card");
		await phone.look("phone-card");
		await hand.press('.coming[data-key="gone"] .buttons button');
		const asked = phone.tab.locator("#again");
		await asked.waitFor();
		equal(await asked.locator("h2").textContent(), "dengung.wav di mana?", "the window");
		await phone.look("phone-window");
		const out = await asked.evaluate((window) => [window, ...window.querySelectorAll("button")].map((one) => one.getBoundingClientRect()).filter(({ left, right, top, bottom }) => left < -1 || top < -1 || right > innerWidth + 1 || bottom > innerHeight + 1).length);
		equal(out, 0, "parts of the window that are off the screen");
		await choose(phone.tab, () => hand.press("#again .buttons button:nth-child(2)"), "dengung.wav", sound(4));
		// It is as long, and not the same file.
		await asked.locator("li").waitFor();
		equal(`${await asked.locator("h2").textContent()} ${await asked.locator(".differs").textContent()}`, "Apa ini dengung.wav? Sama panjang, tapi bukan file yang persis sama", "what it asks");
		await phone.look("phone-other");
		await hand.press("#again li .use");
		await shown.waitFor({ state: "detached" });
		await asked.waitFor({ state: "detached" });
		equal((await phone.clips("humming.wav")).filter((one) => one.includes("missing")).length, 0, "clips that still say it");
		await phone.look("phone-back");
		expected(phone);
		phone.noErrors();
		await phone.close();
	});

	await check("files that are where they were again are seen by Relink, and it goes on with the others", async () => {
		const two = `${id}-there`;
		const all = [
			{ id: "wind", name: "wind.wav", kind: "audio", duration: 4 },
			{ id: "rain", name: "rain.wav", kind: "audio", duration: 3 },
		];
		await steps.make(two, old([part("a", "wind.wav", 0, 1, 2.5, 4), part("b", "rain.wav", 2.5, 0, 3, 3)]));
		steps.fill(two, all);
		equal(await tab.evaluate((id) => editor.openShared(id), two), true, "opened");
		await page.settle();
		await card.waitFor();
		equal(await says(), "2 files are missing: wind.wav, rain.wav", "the card");
		steps.fill(two, [{ ...all[0], bytes: sound(4, 220) }, all[1]]);
		const again = () => tab.evaluate(() => document.querySelector('#bin [data-key="relink"]').click());
		await again();
		await window.waitFor();
		equal(await window.locator("h2").textContent(), "1 file is missing", "the window for the rest");
		await news("wind.wav is back");
		await page.key("Escape");
		steps.fill(two, [all[0], { ...all[1], bytes: sound(3, 330) }]);
		await again();
		await news("rain.wav is back");
		equal(await window.count(), 0, "windows");
		await card.waitFor({ state: "detached" });
		expected(page);
	});

	page.noErrors();
	await page.close();
}
