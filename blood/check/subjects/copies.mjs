import { equal } from "../lib/checks.mjs";
import { FILM, TITLES } from "../lib/page.mjs";
import { NESTED } from "../lib/project.mjs";

export default async function (page, check) {
	const { tab } = page;
	const count = async () => (await page.report()).clips;

	await check("Ctrl+C and Ctrl+V put a copy at the playhead", async () => {
		await page.click(page.x(1900), TITLES);
		await page.key("Control+c");
		await page.seek(9000);
		await page.key("Control+v");
		equal(await count(), 11, "clips");
		equal(
			(await page.clips("Title")).join("; "),
			"Title, 0:01.0 to 0:02.8; Title, 0:09.0 to 0:10.8",
			"clips",
		);
		equal((await page.report()).selected, 1, "selected");
	});
	await check("Ctrl+X takes a clip away until it is pasted", async () => {
		await page.click(page.x(6000), TITLES);
		await page.key("Control+x");
		equal((await page.clips("Meme")).length, 0, "clips after Ctrl+X");
		await page.chooseInMenu(page.x(14000), "Paste", TITLES);
		equal((await page.clips("Meme")).length, 1, "clips after Paste");
	});
	await check("Ctrl+D copies onto a track of its own", async () => {
		await page.press("Undo");
		await page.press("Undo");
		await page.press("Undo");
		equal(await count(), 10, "clips after three times undo");
		await page.click(page.x(12000), FILM);
		await page.key("Control+d");
		equal((await page.report()).rows, 4, "tracks");
		await page.clip("Reaction (copy)");
	});
	await check("in the name field these keys are for the text", async () => {
		const before = await count();
		await tab.locator('input[aria-label="Clip name"]').focus();
		await page.key("Control+a");
		await page.key("Control+c");
		await page.key("End");
		await page.key("Control+v");
		await page.wait(250);
		equal(await count(), before, "clips");
		await page.clip("Reaction (copy)Reaction (copy)");
		await page.key("Escape");
	});
	await check("a copied compound clip can be changed on its own", async () => {
		await page.openProject(NESTED);
		const inCompound = page.x(5000);
		await page.click(inCompound, FILM - 32);
		await page.key("Control+c");
		await page.key("Control+v");
		const { scenes } = JSON.parse(
			await tab.evaluate(() => editor.projectText()),
		);
		const shown = scenes
			.filter((scene) => scene.id === "s")
			.flatMap((scene) => [...scene.tracks.overlay, scene.tracks.main])
			.flatMap((track) => track.elements)
			.filter((clip) => clip.type === "compound")
			.map((clip) => clip.sceneId);
		equal(new Set(shown).size, 2, "scenes that show");
	});
}
