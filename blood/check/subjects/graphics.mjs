import { equal, sameColor } from "../lib/checks.mjs";
import { FILM, MENU } from "../lib/page.mjs";

/** Pictures of the window with and without a graphics card may differ this much, in percent. */
const MOST_AVERAGE = 0.5;
const MOST_OFF = 1;

/** Loses the graphics card until the page draws without it, and compares the two. */
async function looksTheSame(page) {
	await page.look("with-card");
	const { losses } = await page.stats();
	for (let i = losses + 1; i <= 3; i++) await page.loseGraphics(i);
	equal((await page.stats()).kind, "Canvas 2D", "drawing with");
	await page.look("without-card");
	const { average, off } = await page.difference("with-card", "without-card");
	const text = `average ${average.toFixed(2)}%, ${off.toFixed(2)}% clearly off`;
	if (average > MOST_AVERAGE || off > MOST_OFF) throw Error(text);
	return text;
}

export default async function (page, check) {
	const { tab } = page;
	const drawn = async () => (await page.stats()).drawn;

	await check("a frame that looks like the last one is not drawn", async () => {
		await tab.mouse.move(600, 100);
		await page.wait();
		const before = await page.stats();
		await tab.mouse.move(640, 120, { steps: 10 });
		await page.wait();
		const after = await page.stats();
		equal(after.drawn, before.drawn, "frames drawn");
		if (after.skipped === before.skipped) throw Error("no frame was asked for");
		await page.seek(5000);
		if ((await drawn()) === after.drawn) throw Error("a change was not drawn");
	});
	await check("a move to a finer screen keeps it sharp", async () => {
		const width = () =>
			tab.evaluate(() => document.getElementById("back").width);
		await page.setSharpness(2);
		await tab.mouse.move(500, 200);
		await page.wait();
		equal(await width(), 2200, "pixels across");
		await page.setSharpness(1);
		await tab.mouse.move(600, 200);
		await page.wait();
		equal(await width(), 1100, "pixels across");
	});
	if ((await page.stats()).kind !== "WebGPU") return;

	await check(
		"losing the graphics card keeps the edit, and it draws again",
		async () => {
			await page.chooseInMenu(330, "Split");
			await page.look("card");
			await page.loseGraphics(1);
			equal((await page.stats()).kind, "WebGPU", "drawing with");
			equal((await page.report()).clips, 11, "clips");
			await page.look("card-again");
			const { off } = await page.difference("card", "card-again");
			if (off) throw Error(`${off.toFixed(2)}% of the pixels changed`);
			await page.key("Control+z");
			equal((await page.report()).clips, 10, "clips after undo");
			await page.openMenu(330);
			sameColor(
				await (
					await page.look("menu")
				)(430, FILM + 2),
				MENU,
				"menu",
				20,
			);
			await page.key("Escape");
		},
	);
	await check(
		"losing it again and again ends in Canvas 2D, which looks the same",
		async () => {
			const note = await looksTheSame(page);
			await page.seek(7000);
			await page.openMenu(330);
			sameColor(
				await (
					await page.look("menu-2d")
				)(430, FILM + 2),
				MENU,
				"menu",
				20,
			);
			return note;
		},
	);
	await check(
		"also on a screen with one and a half pixels per point",
		async () => {
			const fine = await page.another({ sharpness: 1.5 });
			const note = await looksTheSame(fine);
			await fine.close();
			return note;
		},
	);
}
