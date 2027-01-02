import { equal } from "../lib/checks.mjs";
import { MENUS, TRACKS } from "../lib/page.mjs";
import { NESTED, SAMPLE } from "../lib/project.mjs";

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
			await page.press("Open", MENUS);
			equal(await depth(), 2, "scenes on the way");
		},
	);
	await check("Escape lets go of what is selected, and only then leaves it", async () => {
		await page.click(...(await center("Hello")));
		await page.key("Escape");
		equal(`${(await page.report()).selected} selected, ${await depth()} deep`, "0 selected, 2 deep", "after the first Escape");
		// A field is left, and the scene stays.
		await tab.locator('#head input[aria-label="Project name"]').focus();
		await page.key("Escape");
		equal(await depth(), 2, "scenes on the way after Escape in a field");
		const [x, y] = await center("Hello");
		await page.openMenu(x, y);
		await page.key("Escape");
		await page.key("Escape");
		equal(await depth(), 2, "scenes on the way after a menu and a selection");
		await page.key("Escape");
		equal(`${(await page.report()).selected} selected, ${await depth()} deep`, "1 selected, 1 deep", "after the last Escape");
		await page.look("escaped");
		await twice("Intro card");
	});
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
	await check("a picture and a text share a 3D scene from the menu, in both languages, and its camera opens with its own settings", async () => {
		for (const [lang, name, back] of [["en", "Put in a 3D scene", "3D"], ["id", "Gabungkan ke adegan 3D", "3D"]]) {
			await page.openProject(SAMPLE);
			await page.setStyle("capcut", lang);
			await page.readZoom();
			await page.click(...(await center("Title")));
			await tab.keyboard.down("Control");
			await page.click(...(await center("Opening")));
			await tab.keyboard.up("Control");
			const [x, y] = await center("Opening");
			await page.openMenu(x, y);
			await page.press(name, MENUS);
			await page.wait(300);
			equal((await page.report()).clips, 9, `clips, in ${lang}`);
			const room = await tab.evaluate(() => JSON.parse(editor.projectText()).scenes.find(({ space }) => space === "3d")?.name);
			await twice(room);
			equal(await depth(), 2, "scenes on the way");
			await page.click(...(await center(lang === "id" ? "Kamera" : "Camera").catch(() => center("Camera"))));
			await page.wait(200);
			equal(await tab.locator('#title [aria-selected="true"]').getAttribute("aria-label"), back, "the open tab of the camera");
			await page.look(`camera-${lang}`);
			await page.key("Escape");
			await page.key("Escape");
			await page.key("Control+z");
			equal((await page.report()).clips, 10, "clips after one undo");
		}
		await page.setStyle("plain", "en");
	});
	await check("a copy of the cut opens at once, and its size is its own", async () => {
		await page.openProject(SAMPLE);
		await page.seek(3500);
		const { playhead } = await page.report();
		await page.press("Scenes", "#tabs");
		await page.wait(200);
		const sizes = () =>
			tab.evaluate(() => {
				const { scenes, settings } = JSON.parse(editor.projectText());
				return scenes.map(({ canvasSize: own }) => own ?? settings.canvasSize).map(({ width, height }) => `${width}x${height}`).join(" ");
			});
		const open = () => tab.evaluate(() => [...document.querySelectorAll('#bin [data-key^="open:"]')].findIndex((one) => /now|true/.test(`${one.className} ${one.ariaCurrent} ${one.ariaPressed}`)));
		const go = async (which) => {
			await tab.locator('#bin [data-key^="open:"]').nth(which).click();
			await page.wait(300);
		};
		await page.press("Duplicate as a new scene", "#bin");
		await page.wait(300);
		equal(await sizes(), "1920x1080 1920x1080", "the cuts after the copy");
		equal(await open(), 1, "the cut that is open");
		equal((await page.report()).playhead, playhead, "the playhead");
		await page.press("9:16", "#bin");
		await page.wait(300);
		equal(await sizes(), "1920x1080 1080x1920", "the cuts after 9:16 in the copy");
		await page.look("cut-tall");
		await go(0);
		equal(await open(), 0, "the cut that is open");
		await page.press("1:1", "#bin");
		await page.wait(300);
		equal(await sizes(), "1080x1080 1080x1920", "the cuts after 1:1 in the first");
		await go(1);
		await page.press("16:9", "#bin");
		await page.wait(300);
		equal(await sizes(), "1080x1080 1920x1080", "the cuts after 16:9 in the copy");
		// Undo takes the way back too: the size, the opening, and the size of the first.
		for (let i = 0; i < 2; i++) await page.key("Control+z");
		await page.wait(300);
		equal(await open(), 0, "the cut that is open after two undos");
		await page.key("Control+z");
		equal(await sizes(), "1920x1080 1080x1920", "the cuts after three");
	});
}
