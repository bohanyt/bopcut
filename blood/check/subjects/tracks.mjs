import { equal, sameColor } from "../lib/checks.mjs";
import {
	FILM,
	FLOOR,
	MAIN_FLOOR,
	SOUND,
	TITLES,
	TRACKS,
} from "../lib/page.mjs";
import { manyTracks } from "../lib/project.mjs";

/** The colours of clips, from editor/theme.blood. */
const WORDS = [0x8a, 0x5c, 0xc2];
const GREEN = [0x2b, 0x84, 0x62];

export default async function (page, check) {
	const { tab } = page;
	/** A name of a track, and where it is. */
	const name = (text) =>
		tab.evaluate(
			(text) => editor.texts().find((run) => run.x < 172 && run.text === text),
			text,
		);

	await check(
		"every track shows with its name, from top to bottom",
		async () => {
			for (const [text, y] of [
				["Titles", TITLES],
				["Video", TRACKS + 32 + 28],
				["Audio", SOUND],
			]) {
				const run = await name(text);
				if (!run) throw Error(`no name ${text}`);
				equal(Math.round(run.y + run.h / 2), y, `middle of ${text}`);
			}
		},
	);
	await check("each kind of clip has its colour", async () => {
		const pixel = await page.look("kinds");
		// Away from the names of the clips and from the playhead.
		sameColor(await pixel(270, TITLES), WORDS, "text");
		sameColor(await pixel(420, SOUND), GREEN, "sound");
		sameColor(await pixel(500, TITLES), FLOOR, "track of the texts");
		sameColor(await pixel(466, FILM), MAIN_FLOOR, "main track");
	});
	await check("the menu of a name adds, moves and deletes tracks", async () => {
		const names = () =>
			tab.evaluate(() =>
				editor
					.texts()
					.filter((run) => run.x < 172 && run.y > 370 && run.y < 600)
					.sort((a, b) => a.y - b.y)
					.map((run) => run.text)
					.join(),
			);
		await page.chooseInMenu(60, "Add text track", TITLES);
		equal((await page.report()).rows, 4, "tracks");
		const added = (await names()).split(",")[0];
		await page.chooseInMenu(60, "Move track down", TITLES);
		equal(await names(), `Titles,${added},Video,Audio`, "after moving");
		await page.chooseInMenu(60, "Delete track", TITLES + 32);
		equal(await names(), "Titles,Video,Audio", "after deleting");
	});
	await check("the menu of a gap closes it", async () => {
		await page.chooseInMenu(page.x(7600), "Close this gap");
		equal(
			(await page.clip("Boss fight")).says,
			"Boss fight, 0:07.2 to 0:09.7",
			"clip",
		);
		await page.key("Control+z");
		await page.clip("Boss fight");
	});
	await check("a track can be hidden, muted and locked", async () => {
		await page.press("Hide Titles");
		await page.press("Mute Audio");
		await page.press("Lock Video");
		equal(
			(await page.clip("Title")).says,
			"Title, 0:01.0 to 0:02.8, hidden",
			"clip",
		);
		const pixel = await page.look("states");
		const faded = await pixel(270, TITLES);
		if (faded[2] > WORDS[2] - 40)
			throw Error(`the text is not faded: ${faded}`);
		await page.click(700, FILM);
		await page.key("Delete");
		equal((await page.report()).clips, 10, "clips of a locked track");
		if (!(await page.texts()).some((text) => text.includes("locked")))
			throw Error("nothing says that it is locked");
		await page.press("Unlock Video");
		await page.key("Delete");
		equal((await page.report()).clips, 9, "clips after unlocking");
		for (let i = 0; i < 5; i++) await page.press("Undo");
		await page.button("Hide Titles");
		await page.button("Mute Audio");
	});
	await check("a button with only a sign says its name in a tip", async () => {
		const tip = () =>
			tab.evaluate(() => {
				const tip = document.getElementById("tip");
				if (tip.hidden) return null;
				return { text: tip.textContent, ...tip.getBoundingClientRect().toJSON() };
			});
		const box = await page.button("Mute Audio");
		const middle = [box.x + box.width / 2, box.y + box.height / 2];
		await tab.mouse.move(...middle);
		equal(await tip(), null, "tip at once");
		await page.wait(800);
		const shown = await tip();
		equal(shown?.text, "Mute Audio", "tip");
		const under = shown.y - (box.y + box.height);
		if (shown.x < 0 || under < 0 || under > 12)
			throw Error(`the tip is at ${shown.x}, ${shown.y}`);
		await page.look("tip");
		// A clip that shows all of its name needs none.
		const clip = await page.clip("Music");
		await tab.mouse.move(clip.x + 60, clip.y + clip.height / 2);
		await page.wait(800);
		equal(await tip(), null, "tip of a clip that shows its name");
		// A press takes it away.
		await tab.mouse.move(...middle);
		await page.wait(800);
		equal((await tip())?.text, "Mute Audio", "tip again");
		await page.click(...middle);
		equal(await tip(), null, "tip after a press");
		// With the keyboard it comes with the focus.
		let at = "";
		for (let i = 0; i < 80 && !/^(Hide|Show|Lock|Unlock) /.test(at); i++) {
			await page.key("Tab");
			at = await tab.evaluate(() => document.activeElement.ariaLabel ?? "");
		}
		equal((await tip())?.text, at || "a button of a track", "tip at the keyboard");
		await page.key("Escape");
		equal(await tip(), null, "tip after a key");
		await page.press("Unmute Audio");
	});
	await check("dozens of tracks scroll up and down", async () => {
		await page.openProject(manyTracks(20));
		equal((await page.report()).rows, 41, "tracks");
		await page.noTextTooWide();
		await tab.mouse.move(600, FILM);
		await tab.mouse.wheel(0, 320);
		await page.settle();
		const { down, scroll } = await page.report();
		equal(`${down} ${scroll}`, "320 0", "scrolled down and sideways");
		equal(
			Math.round((await name("Text 11")).y + (await name("Text 11")).h / 2),
			TRACKS + 16,
			"middle of the first track",
		);
		const { y } = await page.clip("Text clip 11");
		equal(Math.round(y), TRACKS + 2, "top of its clip");
		await page.look("scrolled-down");
		await tab.mouse.wheel(0, 9000);
		await page.settle();
		if (!(await name("Sound 20"))) throw Error("the last track is not in view");
		await page.look("bottom");
		return page.noTextTooWide();
	});
	await check("the bar on the right scrolls too", async () => {
		await page.drag([1094, 640], [1094, 300]);
		equal((await page.report()).down, 0, "scrolled down");
		if (!(await name("Text 1"))) throw Error("the first track is not in view");
	});
}
