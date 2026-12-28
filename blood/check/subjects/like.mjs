// "Paste settings": a small window asks which settings of the copied clip the selected ones get.
import { equal } from "../lib/checks.mjs";
import { FILM, TITLES } from "../lib/page.mjs";
import { clip, scene, project, TEXT, track, video } from "../lib/project.mjs";

export const seconds = 90;

const SET = { params: { opacity: 0.5, "transform.scaleX": 1.5, "transform.scaleY": 1.5, volume: -6 }, retime: { rate: 2 } };
const TWO = project("Settings", [
	scene(
		"s",
		"Main scene",
		[track("t", "Titles", "text", [clip("c3", "Title", TEXT, 0, 6000)])],
		track("m", "Video", "video", [clip("c1", "One", video("m1"), 0, 3000, SET), clip("c2", "Two", video("m2"), 3000, 4000)]),
		[],
		{ isMain: true },
	),
]);

export default async function (page, check) {
	const { tab } = page;
	const [ONE, OTHER] = [1500, 3600];
	const one = (id) => tab.evaluate((id) => JSON.parse(editor.projectText()).scenes[0].tracks.main.elements.find((clip) => clip.id === id), id);
	const window = tab.locator("#like");
	/** The groups with a tick, and those that can have none. */
	const groups = () => tab.evaluate(() => [...document.querySelectorAll("#like label")].map((label) => `${label.textContent}${label.firstChild.disabled ? " off" : label.firstChild.checked ? "" : " no"}`).join());
	const settings = async () => {
		const { params, duration } = await one("c2");
		return [params.opacity, params["transform.scaleX"], params.volume, duration / 120].map((n) => n ?? "-").join(" ");
	};

	await check("Ctrl+Shift+V asks which settings, and pastes them as one step", async () => {
		await page.openProject(TWO);
		await page.click(page.x(ONE), FILM);
		await page.key("Control+c");
		await page.click(page.x(OTHER), FILM);
		await page.key("Control+Shift+v");
		await window.waitFor();
		equal(await groups(), "Look,Position,Animation off,Speed,Sound", "the groups");
		await page.look("ask");
		await tab.keyboard.press("Enter");
		await window.waitFor({ state: "hidden" });
		await page.wait();
		equal(await settings(), "0.5 1.5 -6 2000", "opacity, scale, volume and length");
		await page.look("pasted");
		await page.key("Control+z");
		equal(await settings(), "- - - 4000", "the clip after one undo");
	});

	await check("a group that is taken out stays out the next time, from the clip's menu too", async () => {
		await page.key("Control+Shift+v");
		await window.locator("label", { hasText: "Position" }).click();
		await window.locator("label", { hasText: "Speed" }).click();
		await page.press("Paste", "#like");
		await page.wait();
		equal(await settings(), "0.5 - -6 4000", "opacity, scale, volume and length");
		await page.key("Control+z");
		await page.chooseInMenu(page.x(OTHER), "Paste settings");
		await window.waitFor();
		equal(await groups(), "Look,Position no,Animation off,Speed no,Sound", "the groups the next time");
		await page.press("Cancel", "#like");
		equal(await window.isVisible(), false, "the window after Cancel");
		equal(await settings(), "- - - 4000", "the clip after Cancel");
	});

	await check("a text gets no sound and no speed", async () => {
		await page.click(page.x(4000), TITLES);
		await page.key("Control+Shift+v");
		await window.waitFor();
		equal(await groups(), "Look,Position no,Animation off,Speed off,Sound off", "the groups");
		await page.key("Escape");
		await page.click(page.x(OTHER), FILM);
	});

	await check("the window in CapCut's style, in both languages", () =>
		page.pictures("paste", "#like", async (say) => {
			await page.key("Control+Shift+v");
			await window.waitFor();
			equal(await tab.textContent("#like h2"), say("Paste attributes", "Tempel atribut"), "its name");
			if (!(await groups()).startsWith(say("Look,", "Tampilan,"))) throw Error(await groups());
		}),
	);

	await check("Ctrl+Alt+V does it in Premiere's style", async () => {
		await page.setStyle("premiere-pro", "en");
		await page.key("Control+Alt+v");
		await window.waitFor();
		equal(await tab.textContent("#like h2"), "Paste Attributes", "its name");
		await page.key("Escape");
		await page.setStyle("bopcut", "en");
	});
}
