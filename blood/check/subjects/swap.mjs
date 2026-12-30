// "Replace…" in the menu of a clip: a small window with the files that fit, and a file of the bin let go over a clip with Alt.
import { equal } from "../lib/checks.mjs";
import { FILM, MENUS, SOUND } from "../lib/page.mjs";
import { SAMPLE } from "../lib/project.mjs";

export const seconds = 60;

export default async function (page, check) {
	const { tab } = page;
	const BOSS = 9000;
	const window = tab.locator("#swap");
	const one = (id) => tab.evaluate((id) => {
		const { main, audio } = JSON.parse(editor.projectText()).scenes[0].tracks;
		return [main, ...audio].flatMap(({ elements }) => elements).find((clip) => clip.id === id);
	}, id);
	/** The file of a clip, and when it plays, in milliseconds. */
	const says = async (id) => {
		const { mediaId, startTime, duration, trimStart } = await one(id);
		return [mediaId, startTime / 120, duration / 120, trimStart / 120].join(" ");
	};
	const names = () => tab.evaluate(() => [...document.querySelectorAll("#swap .files .name")].map((name) => name.textContent).join());

	await check("Replace… puts another file into a clip where it is, and one undo takes it back", async () => {
		await page.openProject(SAMPLE);
		await page.chooseInMenu(page.x(BOSS), "Replace…");
		await window.waitFor();
		equal(await names(), "opening.webm,stream.webm,boss.webm,reaction.webm", "the files for a picture");
		await page.look("ask");
		await window.locator("button", { hasText: "reaction.webm" }).click();
		await window.waitFor({ state: "hidden" });
		await page.wait();
		equal(await says("c3"), "m4 8000 2500 0", "file, start, length and part");
		await page.look("replaced");
		await page.key("Control+z");
		equal(await says("c3"), "m3 8000 2500 2000", "the clip after one undo");
	});

	await check("a sound gets the files that are heard, and Cancel leaves it", async () => {
		await page.chooseInMenu(page.x(8000), "Replace…", SOUND);
		await window.waitFor();
		equal((await names()).includes("boom.wav"), true, "a sound among the files");
		await page.press("Cancel", "#swap");
		equal(await window.isVisible(), false, "the window after Cancel");
		equal(await says("c9"), "s2 7500 1000 2000", "the sound");
	});

	await check("a file of the bin let go over a clip with Alt takes the place of its own", async () => {
		await tab.evaluate(([x, y]) => {
			const dataTransfer = new DataTransfer();
			dataTransfer.setData("application/x-editor-tile", JSON.stringify({ feature: "media", key: "m4" }));
			document.querySelector("#surface").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, clientX: x, clientY: y, altKey: true, dataTransfer }));
		}, [page.x(BOSS), FILM]);
		await page.wait();
		equal(await says("c3"), "m4 8000 2500 0", "file, start, length and part");
		equal((await page.report()).clips, 10, "clips");
		await page.key("Control+z");
		equal(await says("c3"), "m3 8000 2500 2000", "the clip after one undo");
	});

	await check("the window in both languages", () =>
		page.pictures("swap", "#swap", async (say) => {
			const { x, y, width, height } = await page.clip("Boss fight");
			await page.openMenu(x + width / 2, y + height / 2);
			await page.press(say("Replace…", "Ganti file…"), MENUS);
			await window.waitFor();
			equal(await tab.textContent("#swap h2"), say("Replace with", "Ganti dengan"), "its name");
		}),
	);
}
