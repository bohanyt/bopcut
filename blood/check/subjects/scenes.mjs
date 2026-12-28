import { equal } from "../lib/checks.mjs";
import { TRACKS } from "../lib/page.mjs";
import { NESTED } from "../lib/project.mjs";

/** Above the first track of a scene, as text and compound clips have no film strips. */
const FIRST = TRACKS + 28;

export default async function (page, check) {
	const { tab } = page;
	const depth = async () => (await page.report()).path;
	const center = async (name) => {
		const { x, y, width, height } = await page.clip(name);
		return [x + width / 2, y + height / 2];
	};
	const twice = async (name) => {
		await tab.mouse.dblclick(...(await center(name)));
		await page.settle();
	};

	await check("a double click opens a compound clip", async () => {
		await page.openProject(NESTED);
		await page.seek(4000);
		equal(await depth(), 1, "scenes on the way");
		await twice("Intro card");
		equal(await depth(), 2, "scenes on the way");
		// One second into the clip, which starts two seconds into its scene.
		equal((await page.report()).playhead, 3 * 120_000, "playhead");
		equal(Math.round((await page.clip("Hello")).y), FIRST + 2, "its text");
		await twice("Deeper");
		equal(await depth(), 3, "scenes on the way");
		await page.look("inside");
		await page.noTextTooWide();
	});
	await check("the names above the tracks lead back", async () => {
		await page.press("Back to Intro card");
		equal(await depth(), 2, "scenes on the way");
		await page.press("Back to Main scene");
		equal(await depth(), 1, "scenes on the way");
		equal((await page.report()).playhead, 4 * 120_000, "playhead");
		equal((await page.report()).selected, 1, "selected clips");
		await page.clip("Start");
	});
	await check(
		"the menu and the button beside the name open it too",
		async () => {
			await page.press("Open");
			equal(await depth(), 2, "scenes on the way");
			await page.press("Back to Main scene");
			const [x, y] = await center("Intro card");
			await page.click(x, y, { button: "right" });
			await page.press("Open", "#access-overlay");
			equal(await depth(), 2, "scenes on the way");
		},
	);
	await check("the preview shows what is in it", async () => {
		await page.press("Back to Main scene");
		// 1 s into the clip, 3 s into its scene, 5 s into the next, 7 s into the file.
		const picture = await tab.evaluate(() => editor.picture());
		equal(
			`${picture?.media} ${picture?.seconds.toFixed(2)}`,
			"m2 7.00",
			"file",
		);
	});
}
