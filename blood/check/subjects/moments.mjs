// The two places of finding moments: what waits for the person under the files, and the quick tools over the settings of a clip.
import { equal } from "../lib/checks.mjs";
import { FILM } from "../lib/page.mjs";
import { SAMPLE } from "../lib/project.mjs";

const moment = (from, to, title, more) => ({ media: "m2", kind: "video", length: 120, from, to, title, state: "waiting", ...more });

/** The project with two moments, and footage for the place at 12 s. */
const WAITING = {
	...SAMPLE,
	packageData: {
		"moments.kept.m1": moment(57.8, 66, "no way, he fell", { why: "somebody laughs, 12 dB louder than before", score: 82 }),
		"moments.kept.m2": moment(90, 101.5, "the plan", { why: "\"gila\"", score: 48 }),
		"moments.footage.A03": {
			label: "The harbour",
			scene: "s",
			start: 12,
			duration: 3,
			cards: [
				{ id: "f1", media: "m1", kind: "video", length: 7, from: 1, to: 6, title: "Boats at dawn", why: "the light fits the line" },
				{ id: "f2", media: "m3", kind: "video", length: 7, title: "The pier", rejected: true },
			],
		},
	},
};

export default async function (page, check) {
	const { tab } = page;
	const texts = (place) => tab.locator(`${place} .panel`).innerText();

	await check("the bin shows the footage and the moments that wait", async () => {
		await page.openProject(WAITING);
		await page.press("Media", "#tabs");
		await page.wait(300);
		const said = await texts("#bin");
		for (const name of ["The harbour", "Boats at dawn", "Turned down", "no way, he fell", "the plan"]) if (!said.includes(name)) throw Error(`no "${name}" in: ${said}`);
		await page.look("bin");
		await tab.locator("#bin .more", { hasText: "Boats at dawn" }).click();
		await tab.locator("#bin .more", { hasText: "no way, he fell" }).click();
		await page.wait(200);
		await page.look("bin-open");
	});

	await check("a card goes on the timeline, and one undo takes it back", async () => {
		const clips = async () => (await page.report()).clips;
		const before = await clips();
		await tab.locator("#bin button", { hasText: "Put on the timeline" }).first().click();
		await page.wait(300);
		equal(await clips(), before + 1, "clips after the pick");
		await page.look("picked");
		await page.key("Control+z");
		equal(await clips(), before, "clips after undo");
	});

	await check("the quick tools of a clip", async () => {
		const box = await page.clip("Reaction");
		await page.click(box.x + 20, FILM);
		await tab.locator('#settings [data-key="moments"]').click();
		await page.wait(300);
		if (!(await tab.locator('#settings [data-key^="moments "] button, #settings button[data-key^="moments "]').count())) throw Error("no tool fits a video");
		await page.look("tools");
	});
}
