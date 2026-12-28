import { equal, sameColor } from "../lib/checks.mjs";
import { FILM, FLOOR, MENU } from "../lib/page.mjs";

export default async function (page, check) {
	const { tab } = page;
	const clips = async () => (await page.report()).clips;
	const names = () =>
		tab.evaluate(() =>
			[...document.querySelectorAll("#access-overlay button")]
				.map((button) => button.ariaLabel)
				.join(),
		);

	await check(
		"a right click opens our own menu, and Escape closes it",
		async () => {
			await tab.evaluate(() =>
				addEventListener("contextmenu", (event) => {
					window.heldBack = event.defaultPrevented;
				}),
			);
			// Split works only where the playhead is.
			await page.seek(4000);
			await page.openMenu(230);
			equal(await tab.evaluate(() => heldBack), true, "browser menu held back");
			equal(await names(), "Split,Rename,Delete", "menu");
			sameColor(
				await (
					await page.look("open")
				)(320, FILM + 2),
				MENU,
				"menu",
				20,
			);
			await page.key("Escape");
			equal(await names(), "", "menu after Escape");
		},
	);
	await check("it splits and deletes; Ctrl+Z and Delete work", async () => {
		await page.chooseInMenu(240, "Split");
		equal(await clips(), 11, "clips after Split");
		await page.key("Control+z");
		equal(await clips(), 10, "clips after Ctrl+Z");
		await page.key("Control+Shift+z");
		equal(await clips(), 11, "clips after Ctrl+Shift+Z");
		await page.chooseInMenu(240, "Delete");
		equal(await clips(), 10, "clips after Delete");
		await page.key("Control+z");
		await page.click(260, FILM);
		await page.key("Delete");
		equal(await clips(), 10, "clips after the Delete key");
		await page.key("Control+z");
		await page.key("Control+z");
		equal(await clips(), 10, "clips after two times undo");
	});
	await check(
		"Rename goes to the name field, which takes any letters",
		async () => {
			await page.chooseInMenu(240, "Rename");
			equal(
				await tab.evaluate(() => document.activeElement?.tagName),
				"INPUT",
				"focus",
			);
			await tab.keyboard.press("Control+a");
			await tab.keyboard.type("New name é 你好");
			await page.wait(250);
			await page.button("New name é 你好, 0:03.0 to 0:07.2");
			await page.key("Escape");
		},
	);
	await check(
		"it is gone completely when a project changes the height",
		async () => {
			const open = (letters) =>
				page.openProject(
					[...letters].map((name, i) => ({
						name,
						clips: i
							? []
							: [{ name: "Clip", type: "title", start: 0, length: 3000 }],
					})),
				);
			// Shrinking and growing: only shrinking ever left a menu behind.
			for (const [from, to] of [
				["ABC", "AB"],
				["AB", "ABCD"],
				["ABCD", "A"],
			]) {
				await open(from);
				await page.openMenu(100);
				sameColor(
					await (
						await page.look("before")
					)(250, FILM + 2),
					MENU,
					"menu",
					20,
				);
				await open(to);
				const pixel = await page.look("after");
				sameColor(await pixel(250, FILM + 2), FLOOR, `after ${from} to ${to}`);
			}
		},
	);
}
