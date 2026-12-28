import { equal, sameColor } from "../lib/checks.mjs";
import { FILM, HIGH, MENUS, SOUND } from "../lib/page.mjs";

/** The colour of a sound, from editor/theme.blood. */
const GREEN = [0x2b, 0x84, 0x62];
/** On the second and third clip of the main track. */
const SECOND = 330;

export default async function (page, check) {
	const { tab } = page;
	const report = () => page.report();
	const boss = () => page.x(9000);

	await check("Ctrl+G joins clips and Ctrl+Shift+G parts them", async () => {
		await page.click(SECOND, FILM);
		await tab.keyboard.down("Control");
		await page.click(boss(), FILM);
		await tab.keyboard.up("Control");
		await page.key("Control+g");
		await page.key("Escape");
		await page.click(boss(), FILM);
		equal((await report()).selected, 2, "selected of the group");
		await page.key("Control+Shift+g");
		await page.key("Escape");
		await page.click(boss(), FILM);
		equal((await report()).selected, 1, "selected after parting");
	});
	await check("the sound of a video becomes a green clip", async () => {
		await page.chooseInMenu(SECOND, "Detach sound");
		equal((await report()).clips, 11, "clips");
		equal((await report()).rows, 4, "tracks");
		const { x, y, width, height } = await tab.evaluate(() => {
			const all = [...document.querySelectorAll("#access button")].filter(
				(button) => button.ariaLabel.startsWith("Stream start, "),
			);
			return all.at(-1).getBoundingClientRect().toJSON();
		});
		if (height > HIGH / 2) throw Error(`it is ${height} points high`);
		const pixel = await page.look("sound");
		sameColor(await pixel(x + width - 20, y + height / 2), GREEN, "its clip");
		await page.chooseInMenu(SECOND, "Put sound back");
		equal((await report()).clips, 10, "clips after putting it back");
	});
	await check("Speed has a page of its own in the menu", async () => {
		await page.chooseInMenu(boss(), "Speed");
		await page.look("speeds");
		await page.press("2x", MENUS);
		equal(
			(await page.clip("Boss fight")).says,
			"Boss fight, 0:08.0 to 0:09.2",
			"clip",
		);
		if (!(await page.texts()).some((text) => text.endsWith(", 2x")))
			throw Error("the row at the bottom doesn't say the speed");
		await page.key("Control+z");
	});
	await check("a sound and a video play backwards", async () => {
		const back = (id) => tab.evaluate((id) => JSON.parse(editor.projectText()).scenes[0].tracks, id).then(({ main, audio, overlay }) => [main, ...audio, ...overlay].flatMap(({ elements }) => elements).find((one) => one.id === id).params["place.back"] > 0);
		await page.chooseInMenu(page.x(8000), "Reverse", SOUND);
		equal(await back("c9"), true, "the sound");
		await page.key("Control+z");
		equal(await back("c9"), false, "the sound after undo");
	});
}
