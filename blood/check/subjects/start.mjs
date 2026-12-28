import { equal } from "../lib/checks.mjs";

/** Whether the browser has a real graphics card for the page, and not one made of software. */
const hasCard = (page) =>
	page.tab.evaluate(async () => {
		const adapter = await navigator.gpu?.requestAdapter();
		return !!adapter && !(adapter.info?.isFallbackAdapter ?? false);
	});

export default async function (page, check) {
	await check("the page starts", async () => {
		equal((await page.report()).clips, 10, "clips");
		const { kind } = await page.stats();
		equal(kind, (await hasCard(page)) ? "WebGPU" : "Canvas 2D", "drawing with");
		await page.look("window");
		return kind;
	});
	await check("the window is as high as the interface wants", async () => {
		const height = await page.tab.evaluate(
			() => document.getElementById("surface").clientHeight,
		);
		equal(height, (await page.report()).height, "height");
	});
	await check("every control has a name", async () => {
		const names = await page.tab.evaluate(() =>
			[...document.querySelectorAll("#access :is(button, input)")].map(
				(control) => control.ariaLabel,
			),
		);
		const without = names.filter((name) => !name).length;
		if (without) throw Error(`${without} of ${names.length} have none`);
		return `${names.length} controls`;
	});
}
