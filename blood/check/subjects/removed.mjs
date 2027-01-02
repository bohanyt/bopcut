// What a person throws away lies aside: one line offers it back, Ctrl+Z takes it back, a clip that comes back has its file,
// and the list of what was deleted is in the window Storage and on the first page.
import fs from "node:fs";
import { equal } from "../lib/checks.mjs";
import { Hand } from "../lib/hand.mjs";
import { project, scene, track } from "../lib/project.mjs";
import { knocks, wav } from "../lib/sounds.mjs";

export const seconds = 180;

const S = 120_000;
const sound = (id, name, mediaId, startTime) => ({ id, name, type: "audio", mediaId, sourceType: "upload", startTime, duration: 2 * S, sourceDuration: 2 * S, trimStart: 0, trimEnd: 0, params: {} });
const TALK = project("Knocking", [scene("s", "Main", [], track("m", "", "video", []), [track("a", "", "audio", [sound("c1", "Knock", "knock", 0)])], { isMain: true })]);

export default async function (first, check, { steps }) {
	const id = `removed-${Date.now()}`;
	const file = (name) => ({ id: name, name: `${name}.wav`, kind: "audio", duration: 2, audio: 1, bytes: wav(2, knocks) });
	await steps.make(id, JSON.stringify(TALK));
	steps.fill(id, ["knock", "door", "bell"].map(file));
	const page = await first.another({ project: null });
	const { tab } = page;
	await page.openShared(id);
	await page.press("Media", "#tabs");
	const offer = tab.locator("#gone-line");
	const tile = (name, on = tab) => on.locator(`#bin .tile[data-key="${name}"]`);
	/** The files in the order they stand in: one that comes back is where it was. */
	const names = (wanted, what) => page.until((wanted) => [...document.querySelectorAll("#bin .tile[data-media], #bin .tile[data-many]")].map(({ dataset }) => dataset.key).filter((key) => /^(knock|door|bell)$/.test(key)).join() === wanted, what, 10000, wanted);
	const remove = async (name) => {
		await tile(name).click({ button: "right" });
		await tab.locator("#tile-menu button", { hasText: "Remove" }).click();
		await tile(name).waitFor({ state: "detached" });
	};
	const away = () => steps.outside().away(id);
	const storage = async (say = (english) => english) => {
		await page.press(say("Settings", "Pengaturan"), "#head");
		await page.press(say("Storage", "Penyimpanan"), "#menu");
		await tab.locator("#storage .removed li").first().waitFor();
	};

	await check("a file that is taken out is offered back, by its button and by Ctrl+Z", async () => {
		await names("knock,door,bell", "three files");
		await remove("door");
		equal(await offer.locator("span").textContent(), "door.wav removed. Kept for 30 days.", "the line");
		await page.look("offer");
		await offer.getByRole("button", { name: "Undo" }).click();
		await names("knock,door,bell", "the file again");
		await offer.waitFor({ state: "detached", timeout: 5000 });
		await remove("bell");
		await page.key("Control+z");
		await names("knock,door,bell", "the file again after Ctrl+Z");
		equal((await page.report()).clips, 1, "clips: Ctrl+Z was for the file");
	});

	await check("several files go and come back together", async () => {
		await tile("bell").locator(".face").click();
		await tile("door").locator(".face").click({ modifiers: ["Control"] });
		await page.key("Delete");
		await names("knock", "one file");
		equal(await offer.locator("span").textContent(), "2 files removed. Kept for 30 days.", "the line");
		await offer.getByRole("button", { name: "Undo" }).click();
		await names("knock,door,bell", "both files again");
	});

	await check("a clip that comes back by undo finds its file, also after the page was loaded again", async () => {
		const clip = await page.clip("Knock");
		await page.click(clip.x + 20, clip.y + clip.height / 2);
		await page.key("Delete");
		equal((await page.report()).clips, 0, "clips");
		await page.settled();
		await remove("knock");
		equal(away().join(), "knock", "what lies aside");
		// A step after it: Ctrl+Z is for the steps again.
		await tab.evaluate(() => editor.run?.("Rename", [{ do: "setName", name: "Other" }]));
		await tab.reload();
		await page.until(() => window.editor?.report(), "the page again", 20000);
		await page.openShared(id).catch(() => {});
		await page.press("Undo", "#head, #tools, body").catch(() => page.key("Control+z"));
		for (let i = 0; i < 4 && !(await page.report()).clips; i++) await page.key("Control+z");
		equal((await page.report()).clips, 1, "clips after undo");
		await page.press("Media", "#tabs").catch(() => {});
		await names("knock,door,bell", "the file of the clip");
		equal(away().length, 0, "nothing lies aside");
		equal(await tab.evaluate(() => document.querySelector('[data-key="gone"]')?.textContent ?? ""), "", "a card that a file is missing");
	});

	await check("the window Storage lists what was deleted, puts it back and clears it", async () => {
		await remove("door");
		await remove("bell");
		await page.pictures("removed", "#storage", storage);
		await storage();
		const rows = tab.locator("#storage .removed li");
		equal(await rows.locator(".name").allTextContents().then((all) => all.sort().join()), "bell.wav,door.wav", "the rows");
		if (!/^File · .*30 days left$/.test(await rows.first().locator(".facts").textContent())) throw Error(await rows.first().locator(".facts").textContent());
		await rows.filter({ hasText: "door.wav" }).getByRole("button").click();
		await rows.filter({ hasText: "door.wav" }).waitFor({ state: "detached" });
		const clear = tab.locator("#storage .removed header button");
		await clear.click();
		equal(await clear.textContent(), "Delete for good", "it asks once more");
		await page.look("removed-sure");
		await clear.click();
		await tab.locator("#storage .removed").waitFor({ state: "hidden" });
		equal(await offer.count(), 0, "lines that offer what is gone for good");
		await page.key("Escape");
		await names("knock,door", "what is left");
		equal(away().length, 0, "what lies aside");
	});

	await check("a project is deleted and comes back from the line in the window", async () => {
		await steps.make(`${id}-b`, JSON.stringify({ ...TALK, metadata: { id: "b", name: "Second try" } }));
		await page.press("Settings", "#head");
		await page.press("Storage", "#menu");
		const line = tab.locator("#storage li.project", { hasText: "Second try" });
		await line.locator(".signed").click();
		equal(await tab.locator("#storage li.project .label", { hasText: "Delete Second try?" }).count(), 1, "the question");
		await line.locator(".bad").click();
		await tab.locator("#storage #gone-line", { hasText: "Second try deleted" }).waitFor();
		equal(fs.existsSync(`${steps.root}/${id}-b`), false, "its folder");
		await page.look("offer-in-window");
		await tab.locator("#storage #gone-line button").click();
		await line.locator(".signed").waitFor();
		equal(fs.existsSync(`${steps.root}/${id}-b/project.json`), true, "its folder again");
		await page.key("Escape");
	});

	await check("on a phone the line stands free of the bar, in Indonesian", async () => {
		const phone = await first.another({ project: null, hand: [360, 740], lang: "id-ID", sharpness: 2 });
		const hand = new Hand(phone);
		await phone.openShared(id);
		await hand.press('#bar [data-key="open media"]');
		await tile("door", phone.tab).waitFor();
		await phone.wait(250);
		await tile("door", phone.tab).evaluate((one) => one.scrollIntoView({ block: "center" }));
		await phone.wait(200);
		const { x, y } = await tile("door", phone.tab).boundingBox();
		await hand.hold(x + 30, y + 24, 650);
		await phone.tab.locator("#tile-menu button", { hasText: "Keluarkan" }).waitFor({ timeout: 5000 });
		const out = await phone.tab.locator("#tile-menu button", { hasText: "Keluarkan" }).boundingBox();
		await hand.tap(out.x + 20, out.y + out.height / 2);
		const line = phone.tab.locator("#gone-line");
		await line.waitFor();
		equal(await line.locator("span").textContent(), "door.wav dikeluarkan. Disimpan 30 hari.", "the line");
		await phone.look("offer-phone");
		const box = await line.boundingBox();
		if (box.x < 0 || box.x + box.width > 360 || box.y + box.height > 740) throw Error(`the line is at ${JSON.stringify(box)}`);
		const back = await line.getByRole("button").boundingBox();
		if (back.height < 44) throw Error(`the button is ${back.height} high`);
		await hand.tap(back.x + back.width / 2, back.y + back.height / 2);
		await tile("door", phone.tab).waitFor();
		await phone.noErrors();
		await phone.close();
	});

	await check("the first page offers a project back too, and lists what was deleted", async () => {
		const start = await first.another({ project: null });
		const home = start.tab;
		const { origin } = new URL(home.url());
		await home.route(`${origin}/`, (route) => route.fulfill({ contentType: "text/html", headers: { "server-timing": "editor" }, body: fs.readFileSync(new URL("../../app/home.html", import.meta.url), "utf8") }));
		for (const lang of ["en", "id"]) {
			const say = (english, indonesian) => (lang === "id" ? indonesian : english);
			await home.evaluate((lang) => localStorage.setItem("editor.settings", JSON.stringify({ lang })), lang);
			await home.goto(`${origin}/`);
			const card = home.locator("#list li", { hasText: "Second try" });
			await card.waitFor();
			await card.locator(".of").click();
			await home.locator("#menu button", { hasText: say("Delete", "Hapus") }).click();
			await start.look(`home-ask-${lang}`);
			await home.locator("dialog .bad").click();
			await card.waitFor({ state: "detached" });
			await start.look(`home-offer-${lang}`);
			await home.locator("#gone-line button").click();
			await card.waitFor();
			await card.locator(".of").click();
			await home.locator("#menu button", { hasText: say("Delete", "Hapus") }).click();
			await home.locator("dialog .bad").click();
			await home.locator("#removed").click();
			await home.locator(".asks .removed li").first().waitFor();
			await start.look(`home-removed-${lang}`);
			await home.locator(".asks .removed li", { hasText: "Second try" }).getByRole("button").click();
			await card.waitFor();
		}
		await start.close();
	});
}
